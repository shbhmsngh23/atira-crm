export type Product = { sku: string; name: string; variant: string };
export type Line = Product & { quantity: number };
export type Cart = {
  recovery_due?: string | null;
  recovery_result?: string;
  finance?: import('./admin').Finance;
  refund_state?: string;
  id: string;
  conversation_id: string;
  shop: string;
  catalog: string;
  items: Line[];
  created_at: string;
  checkout_at: string | null;
  state:
    | 'new'
    | 'sending'
    | 'waiting'
    | 'reminding'
    | 'reminded'
    | 'ordered'
    | 'closed';
};
export type Store = { shop: string; catalog: string; products: Product[] };
export const recoveryDelay = 60 * 60 * 1000;
export function validStore(input: Store): boolean {
  if (
    !input ||
    typeof input.shop !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(input.shop) ||
    typeof input.catalog !== 'string' ||
    !/^\d{1,30}$/.test(input.catalog)
  )
    return false;
  const rows = input.products;
  return (
    Array.isArray(rows) &&
    rows.length > 0 &&
    rows.length <= 200 &&
    rows.every(
      (r) =>
        r &&
        typeof r.sku === 'string' &&
        /^[\w.:-]{1,100}$/.test(r.sku) &&
        typeof r.name === 'string' &&
        r.name.trim().length > 0 &&
        r.name.length <= 120 &&
        !/[\r\n]/.test(r.name) &&
        typeof r.variant === 'string' &&
        /^[1-9]\d{0,19}$/.test(r.variant)
    ) &&
    new Set(rows.map((r) => r.sku)).size === rows.length &&
    new Set(rows.map((r) => r.variant)).size === rows.length
  );
}
export type MetaOrder = {
  catalog_id?: string;
  product_items?: { product_retailer_id: string; quantity: number }[];
};
export function matchOrder(order: MetaOrder, store: Store): Line[] | null {
  const rows = order?.product_items;
  if (
    !validStore(store) ||
    order.catalog_id !== store.catalog ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 30
  )
    return null;
  const lines: Line[] = [];
  for (const row of rows) {
    const product = store.products.find(
      (p) => p.sku === row?.product_retailer_id
    );
    if (
      !product ||
      !Number.isInteger(row.quantity) ||
      row.quantity < 1 ||
      row.quantity > 99 ||
      lines.some((l) => l.sku === product.sku)
    )
      return null;
    lines.push({ ...product, quantity: row.quantity });
  }
  return lines;
}
export function checkoutUrl(cart: Cart, store: Store) {
  if (
    cart.shop !== store.shop ||
    cart.catalog !== store.catalog ||
    !validStore(store) ||
    !cart.items.length ||
    cart.items.some(
      (l) =>
        !store.products.some(
          (p) => p.sku === l.sku && p.variant === l.variant
        ) ||
        !Number.isInteger(l.quantity) ||
        l.quantity < 1 ||
        l.quantity > 99
    )
  )
    return null;
  const url = new URL(
    'https://' +
      store.shop +
      '/cart/' +
      cart.items.map((l) => l.variant + ':' + l.quantity).join(',')
  );
  url.searchParams.set('attributes[atira_cart]', cart.id);
  return url.href;
}
export function canRemind(cart: Cart, now: number) {
  return (
    cart.state === 'waiting' &&
    !cart.recovery_due &&
    !!cart.checkout_at &&
    Date.parse(cart.checkout_at) + recoveryDelay <= now
  );
}
export function openWindow(at: string | undefined, now: number) {
  const age = now - Date.parse(at || '');
  return age >= 0 && age < 86400000;
}
