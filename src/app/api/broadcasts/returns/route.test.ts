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
