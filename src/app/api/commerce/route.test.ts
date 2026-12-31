import { it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';
const h = vi.hoisted(() => ({
  send: vi.fn(),
  role: vi.fn(),
  db: vi.fn(),
  allowed: vi.fn(),
}));
vi.mock('@/lib/backend/server', () => ({ createAdminClient: h.db }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.role,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('@/lib/billing/server', () => ({
  requireUsableSubscription: async () => {},
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  RATE_LIMITS: {},
}));
vi.mock('@/lib/whatsapp/send-message', () => ({
  sendMessageToConversation: h.send,
}));
const item = { sku: 'a', variant: '123', name: 'Demo' };
const shop = 'fixture.myshopify.com';
let state: string;
const run = (action: string, extra: object = {}) =>
  POST(
    new NextRequest('https://example.test/api/commerce', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action,
        thread: 'chat',
        revision: 'rev',
        cart: 'cart',
        ...extra,
      }),
    })
  );
beforeEach(() => {
  state = 'new';
  h.allowed.mockResolvedValue({ data: true });
  const db = {
    rpc: h.allowed,
    from: (name: string) => {
      let patch: { state: string } | undefined;
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        neq: () => query,
        is: () => query,
        eq: (k: string, v: unknown) => {
          filters[k] = v;
          return query;
        },
        update: (v: { state: string }) => {
          patch = v;
          return query;
        },
        maybeSingle: async () => {
          if (name !== 'messages') expect(filters.account_id).toBe('workspace');
          switch (name) {
            case 'conversations':
              return { data: { id: 'chat', contact_id: 'contact' } };
            case 'commerce_stores':
              return { data: { shop, catalog: '42', products: [item] } };
            case 'messages':
              return {
                data: {
                  created_at: new Date(Date.now() - 10000).toISOString(),
                },
              };
            case 'contacts':
              return { data: { phone: '+15550001234' } };
            case 'commerce_carts':
              if (patch) {
                if (filters.state !== state) return { data: null };
                state = patch.state;
                return { data: { id: 'cart' } };
              }
              return {
                data: {
                  id: 'cart',
                  shop,
                  catalog: '42',
                  items: [{ ...item, quantity: 2 }],
                  state,
                  checkout_at: new Date(Date.now() - 7200000).toISOString(),
                },
              };
          }
        },
        then: (resolve: (value: object) => void) => {
          if (patch && filters.state === state) state = patch.state;
          resolve({});
        },
      };
      return query;
    },
  };
  h.role.mockResolvedValue({
    accountId: 'workspace',
    userId: 'agent',
    supabase: db,
  });
  h.db.mockReturnValue(db);
});
it('gates product import and store configuration on admin role', async () => {
  h.role.mockRejectedValue(new Error());
  for (const action of ['setup', 'import'])
    expect((await run(action)).status).toBe(403);
  expect(h.role).toHaveBeenCalledWith('admin');
  expect(h.db).not.toHaveBeenCalled();
});
it('uses the stored mapping and blocks duplicate dispatches and unconfirmed reminders', async () => {
  expect((await run('checkout', { shop: 'evil.example' })).status).toBe(200);
  expect(h.send).toHaveBeenCalledWith(
    expect.anything(),
    'workspace',
    expect.objectContaining({
      contentText: expect.stringContaining(
        'https://fixture.myshopify.com/cart/123:2?'
      ),
    })
  );
  expect((await run('checkout')).status).toBe(409);
  expect((await run('remind')).status).toBe(409);
  expect((await run('remind', { consent: true })).status).toBe(200);
  expect((await run('remind', { consent: true })).status).toBe(409);
  expect(h.send).toHaveBeenCalledTimes(2);
});
it('blocks a second checkout after ambiguous provider failure', async () => {
  h.send.mockRejectedValueOnce(new Error('timeout'));
  expect((await run('checkout')).status).toBe(502);
  expect(state).toBe('sending');
  expect((await run('checkout')).status).toBe(409);
  expect(h.send).toHaveBeenCalledOnce();
});
it('honors suppressed contacts and completed orders', async () => {
  h.allowed.mockResolvedValueOnce({ data: false });
  expect((await run('product', { index: 0 })).status).toBe(403);
  state = 'ordered';
  expect((await run('remind', { consent: true })).status).toBe(409);
  expect(h.send).not.toHaveBeenCalled();
});
