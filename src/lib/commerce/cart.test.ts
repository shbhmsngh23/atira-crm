import { it, expect, vi, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  validStore,
  matchOrder,
  checkoutUrl,
  canRemind,
  openWindow,
  type Cart,
} from './cart';
import { authentic, parseOrder } from './shopify';
import { sendProductCard } from '@/lib/whatsapp/meta-api';

const p = { sku: 'cup-blue', variant: '12345678901234', name: 'Cup' };
const store = { catalog: '6789', shop: 'demo.myshopify.com', products: [p] };
const item = { product_retailer_id: p.sku, quantity: 2, item_price: -1 };
const order = { catalog_id: store.catalog, product_items: [item] };
const cart: Cart = {
  catalog: store.catalog,
  shop: store.shop,
  items: [{ ...p, quantity: 2 }],
  id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  conversation_id: 't',
  state: 'waiting',
  created_at: new Date(0).toISOString(),
  checkout_at: new Date(0).toISOString(),
};
afterEach(() => vi.unstubAllGlobals());

it('uses only mapped variants and quantities for checkout, never webhook prices', () => {
  expect(matchOrder(order, store)).toEqual(cart.items);
  const url = new URL(checkoutUrl(cart, store)!);
  expect(url.host).toBe(store.shop);
  expect(url.pathname).toBe('/cart/12345678901234:2');
  expect(url.searchParams.get('attributes[atira_cart]')).toBe(cart.id);
  expect(
    checkoutUrl(cart, { ...store, products: [{ ...p, variant: '999' }] })
  ).toBeNull();
});
it('rejects foreign stores, invalid products and partial carts', () => {
  for (const shop of [
    'a.myshopify.com.example.org',
    'x@a.myshopify.com',
    'evil.com',
    'a.myshopify.com/path',
  ])
    expect(validStore({ ...store, shop })).toBe(false);
  expect(validStore({ ...store, products: [p, p] })).toBe(false);
  expect(matchOrder({ ...order, catalog_id: '123' }, store)).toBeNull();
  for (const extra of [
    { ...item, quantity: 0 },
    { ...item, quantity: 1.5 },
    { ...item, quantity: 100 },
    { ...item, product_retailer_id: 'missing' },
    item,
  ])
    expect(
      matchOrder({ ...order, product_items: [item, extra] }, store)
    ).toBeNull();
});
it('guards customer windows, delay and terminal states', () => {
  expect(canRemind(cart, 3599999)).toBe(false);
  expect(canRemind(cart, 3600000)).toBe(true);
  for (const state of [
    'new',
    'reminded',
    'reminding',
    'ordered',
    'closed',
    'sending',
  ] as const)
    expect(canRemind({ ...cart, state }, 3600000)).toBe(false);
  expect(openWindow(cart.created_at, 86400000)).toBe(false);
  expect(openWindow(cart.created_at, 86399999)).toBe(true);
  expect(openWindow(undefined, 0)).toBe(false);
});
it('checks the original signed bytes and exact order items', () => {
  const raw = Buffer.from(
    JSON.stringify({
      id: 43,
      note_attributes: [{ name: 'atira_cart', value: cart.id }],
      line_items: [{ variant_id: Number(p.variant), quantity: 2 }],
    })
  );
  const key = 'fixture';
  const sig = createHmac('sha256', key).update(raw).digest('base64');
  expect(authentic(raw, sig, key)).toBe(true);
  expect(authentic(Buffer.concat([raw, Buffer.from(' ')]), sig, key)).toBe(
    false
  );
  expect(authentic(raw, null, key)).toBe(false);
  const parsed = parseOrder(raw)!;
  expect(parsed.marker).toEqual(cart.id);
  expect(parsed.matches(cart.items)).toBe(true);
  expect(parsed.matches([{ ...p, quantity: 1 }])).toBe(false);
  expect(parseOrder(Buffer.from('{}'))).toBeNull();
});
it('sends a native Meta single-product message using the mapped retailer ID', async () => {
  const send = vi
    .fn()
    .mockResolvedValue(Response.json({ messages: [{ id: 'test' }] }));
  vi.stubGlobal('fetch', send);
  expect(
    await sendProductCard('number', 'fixture', '15550000000', {
      ...p,
      catalog: '6789',
    })
  ).toEqual({ messageId: 'test' });
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
    to: '15550000000',
    type: 'interactive',
    interactive: {
      type: 'product',
      action: { catalog_id: '6789', product_retailer_id: 'cup-blue' },
    },
  });
});
it('imports only available public variants and rejects URLs outside Shopify', async () => {
  const { importVariants } = await import('./shopify');
  const send = vi.fn().mockResolvedValue(
    Response.json({
      title: 'Cup',
      variants: [
        { id: 123, sku: 'blue', title: 'Blue', available: true },
        { id: 22, available: false },
      ],
    })
  );
  vi.stubGlobal('fetch', send);
  expect(await importVariants('a.myshopify.com.invalid', 'cup')).toEqual([]);
  expect(await importVariants(store.shop, '../bad')).toEqual([]);
  expect(await importVariants(store.shop, 'cup')).toEqual([
    { name: 'Cup · Blue', variant: '123', sku: 'blue' },
  ]);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    'https://demo.myshopify.com/products/cup.js',
    expect.objectContaining({ redirect: 'error' })
  );
});
