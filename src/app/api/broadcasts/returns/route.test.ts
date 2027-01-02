import { it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST, GET } from './route';
const h = vi.hoisted(() => ({ role: vi.fn(), db: vi.fn(), billing: vi.fn() }));
vi.mock('@/lib/backend/server', () => ({ createAdminClient: h.db }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.role,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('@/lib/billing/server', () => ({
  requireUsableSubscription: h.billing,
}));
const id = '11111111-1111-1111-1111-111111111111';
const url =
  'https://example.test/api/broadcasts/returns?campaign=' + id + '&days=7';
const post = (revision: string | null = null, amount = '10') =>
  POST(
    new NextRequest(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, currency: 'INR', revision }),
    })
  );
function table(data: unknown) {
  return {
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data }),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  h.role.mockResolvedValue({ accountId: 'a', userId: 'actor' });
});
it('requires a manager and subscription before touching reporting data', async () => {
  h.role.mockRejectedValueOnce(Error());
  expect((await post()).status).toBe(403);
  expect(h.role).toHaveBeenCalledWith('admin');
  h.billing.mockRejectedValueOnce(Error());
  expect((await GET(new NextRequest(url))).status).toBe(403);
  expect(h.db).not.toHaveBeenCalled();
});
it('refuses campaigns outside the current workspace', async () => {
  const source = table(null);
  h.db.mockReturnValue({ from: () => source });
  expect((await post()).status).toBe(404);
  expect(source.eq).toHaveBeenCalledWith('account_id', 'a');
  expect(source.insert).not.toHaveBeenCalled();
});
it('prevents concurrent edits from overwriting spend', async () => {
  const cost = table(null);
  h.db.mockReturnValue({
    from: (n: string) => (n === 'broadcasts' ? table({ id }) : cost),
  });
  expect((await post(id)).status).toBe(409);
  expect(cost.eq).toHaveBeenCalledWith('revision', id);
  expect(cost.eq).toHaveBeenCalledWith('workspace', 'a');
  expect(cost.update).toHaveBeenCalledWith(
    expect.objectContaining({ recorded_by: 'actor' })
  );
});
it('rejects invalid spend and records the workspace on first insert', async () => {
  const cost = table({ revision: id });
  h.db.mockReturnValue({
    from: (n: string) => (n === 'broadcasts' ? table({ id }) : cost),
  });
  expect((await post(null, '-5')).status).toBe(400);
  expect((await post()).status).toBe(200);
  expect(cost.insert).toHaveBeenCalledTimes(1);
  expect(cost.insert).toHaveBeenCalledWith(
    expect.objectContaining({ workspace: 'a', campaign: id })
  );
});
it('scopes the analytics RPC and keeps unmatched button data off the wire', async () => {
  const metrics = {
    sent: 10,
    delivered: 9,
    currency: 'INR',
    amount: 100,
    clicks: [{ type: 'url_button', count: 3, label: 'Shop' }],
  };
  const daily = {
    day: '2026-10-01',
    sent: 10,
    delivered: 9,
    metrics,
    checked: '2026-10-02T12:00:00Z',
    shared: true,
  };
  const rpc = vi.fn(async (name: string) => ({
    data: name === 'campaign_metric_days' ? [daily] : [],
  }));
  h.db.mockReturnValue({
    from: (name: string) =>
      table(
        name === 'broadcasts' ? { sent_count: 10, delivered_count: 9 } : null
      ),
    rpc,
  });
  const get = async () => await (await GET(new NextRequest(url))).json();
  const first = await get();
  expect(rpc).toHaveBeenCalledWith('campaign_metric_days', {
    tenant: 'a',
    source_id: id,
  });
  expect(first.meta.spend).toBeNull();
  expect(first.meta.buttons).toEqual([]);
  daily.shared = false;
  const next = await get();
  expect(next.meta.spend).toEqual({ currency: 'INR', amount: 100 });
  expect(next.meta.url).toBe(3);
  expect(next.spend).toBeNull();
});
