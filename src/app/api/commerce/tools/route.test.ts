import { NextRequest } from 'next/server';
import { it, expect, vi } from 'vitest';
import { POST } from './route';
const h = vi.hoisted(() => ({ role: vi.fn(), db: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.role,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('@/lib/billing/server', () => ({
  requireUsableSubscription: async () => {},
}));
vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: h.db }));
vi.mock('@/lib/commerce/admin', () => ({ fullRefund: h.send }));
vi.mock('@/lib/commerce/jobs', () => ({ eligibleTemplate: () => false }));
vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: {},
  checkRateLimit: async () => ({ success: true }),
}));
function run(action: string, origin?: string) {
  return POST(
    new NextRequest('https://example.invalid/api/commerce/tools', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(origin ? { origin } : {}),
      },
      body: JSON.stringify({ action }),
    })
  );
}
it.each(['refund', 'connect', 'disconnect'])(
  'restricts %s to owners before any provider or database calls',
  async (action) => {
    h.role.mockImplementationOnce(async (role) => {
      if (role === 'owner') throw Error('administrator is not owner');
      return {};
    });
    expect((await run(action)).status).toBe(403);
    expect(h.role).toHaveBeenCalledWith('owner');
    expect(h.db).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  }
);
it('rejects cross-origin refund attempts before processing', async () => {
  expect((await run('refund', 'https://other.invalid')).status).toBe(403);
  expect(h.role).not.toHaveBeenCalled();
});
it('rejects export without explicit confirmation', async () => {
  h.role.mockResolvedValueOnce({ accountId: 'a', userId: 'u', supabase: {} });
  expect((await run('export')).status).toBe(400);
  expect(h.role).toHaveBeenCalledWith('admin');
  expect(h.db).not.toHaveBeenCalled();
});
