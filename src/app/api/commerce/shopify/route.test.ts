import { beforeEach, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { POST } from './route';
const h = vi.hoisted(() => ({ db: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/backend/server', () => ({ createAdminClient: h.db }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'fixture' }));
const account = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const shop = 'one.myshopify.com';
const marker = '11111111-2222-3333-4444-555555555555';
const send = (domain = shop, valid = true, quantity = 1) => {
  const body = JSON.stringify({
    id: 234,
    note_attributes: [{ name: 'atira_cart', value: marker }],
    line_items: [{ variant_id: 123, quantity }],
  });
  const signature = createHmac('sha256', valid ? 'fixture' : 'invalid')
    .update(body)
    .digest('base64');
  return POST(
    new Request(
      'https://example.test/api/commerce/shopify?workspace=' + account,
      {
        method: 'POST',
        headers: {
          'x-shopify-topic': 'orders/create',
          'x-shopify-shop-domain': domain,
          'x-shopify-hmac-sha256': signature,
        },
        body,
      }
    )
  );
};
beforeEach(() => {
  h.db.mockReturnValue({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (key: string, value: string) => {
          filters[key] = value;
          return q;
        },
        is: (key: string, v: unknown) => {
          filters[key] = v;
          return q;
        },
        maybeSingle: async () => {
          expect(filters.account_id).toBe(account);
          if (table === 'commerce_stores')
            return { data: { signing_secret: 'encrypted', shop } };
          expect(filters).toMatchObject({ shop, id: marker });
          return { data: { items: [{ variant: '123', quantity: 1 }] } };
        },
        update: (patch: object) => {
          h.update(patch);
          return q;
        },
        in:async()=>({error:null}),
        not: async () => {
          expect(filters).toMatchObject({
            account_id: account,
            shop,
            id: marker,
            shopify_order: null,
          });
          return { error: null };
        },
      };
      return q;
    },
  });
});
it('refuses mismatched shops and signatures, holds changed checkout quantities', async () => {
  expect((await send('two.myshopify.com')).status).toBe(401);
  expect((await send(shop, false)).status).toBe(401);
  expect(h.update).not.toHaveBeenCalled();
  expect((await send(shop, true, 2)).status).toBe(204);
  expect(h.update).toHaveBeenCalledWith(expect.objectContaining({state:'closed',recovery_due:null}));
});
it('records order creation only for the signed, attributed cart', async () => {
  expect((await send()).status).toBe(204);
  expect(h.update).toHaveBeenCalledWith({
    state: 'ordered',
    shopify_order:'234',recovery_due:null,recovery_phone:null,recovery_result:'order received',
  });
});
