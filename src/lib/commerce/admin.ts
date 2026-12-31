import type { Store, Line } from './cart';
export type Stock = Record<
  string,
  { available: boolean; quantity: number | null }
>;
export type Finance = {
  status: string;
  total: string;
  currency: string;
  refunded: string;
  checked: string;
  refundable: boolean;
};
export type ShopAccess = { shop: string; token: string };
type Money = { amount: string; currencyCode: string };
type Tx = {
  id: string;
  gateway: string;
  kind: string;
  status: string;
  maximumRefundableV2?: Money;
};
type Purchase = {
  id: string;
  test: boolean;
  cancelledAt: string | null;
  displayFinancialStatus: string;
  customAttributes: { key: string; value: string }[];
  totalPriceSet: { shopMoney: Money };
  totalRefundedSet: { shopMoney: Money };
  transactions: Tx[];
  lineItems: {
    nodes: { quantity: number; variant: { id: string } | null }[];
    pageInfo: { hasNextPage: boolean };
  };
};
async function graphql<T>(
  { shop, token }: ShopAccess,
  query: string,
  variables: object
): Promise<T> {
  if (!/^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(shop))
    throw Error('Invalid shop');
  const res = await fetch(
    'https://' + shop + '/admin/api/2026-07/graphql.json',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
      },
      body: JSON.stringify({ query, variables }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!res.ok) throw Error('Shopify unavailable');
  const body = await res.json();
  if (!body.data || body.errors?.length) throw Error('Shopify error');
  return body.data;
}
export async function syncStock(
  access: ShopAccess,
  products: Store['products']
) {
  const ids = products.map((p) => 'gid://shopify/ProductVariant/' + p.variant);
  const result = await graphql<{
    nodes: ({
      id: string;
      inventoryQuantity: number | null;
      availableForSale: boolean;
    } | null)[];
  }>(
    access,
    'query Stock($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant {id inventoryQuantity availableForSale}}}',
    { ids }
  );
  if (!result.nodes || result.nodes.length !== ids.length)
    throw Error('Incomplete inventory');
  const inventory: Stock = {};
  products.forEach(({ variant }, i) => {
    const n = result.nodes[i];
    inventory[variant] = {
      available: n?.id === ids[i] && n.availableForSale === true,
      quantity: n?.inventoryQuantity ?? null,
    };
  });
  return inventory;
}
export function inStock(
  stock: Stock,
  items: Pick<Line, 'variant' | 'quantity'>[]
) {
  return items.every((l) => {
    const s = stock[l.variant];
    return s?.available && (s.quantity === null || s.quantity >= l.quantity);
  });
}
export function reconcile(order: Purchase, cart: string, items: Line[]) {
  if (
    !order ||
    order.test ||
    !order.customAttributes.some(
      (a) => a.key === 'atira_cart' && a.value === cart
    ) ||
    order.lineItems.pageInfo.hasNextPage ||
    order.lineItems.nodes.length !== items.length ||
    !items.every((i) =>
      order.lineItems.nodes.some(
        (l) =>
          l.variant?.id === 'gid://shopify/ProductVariant/' + i.variant &&
          l.quantity === i.quantity
      )
    )
  )
    throw Error('Order mismatch');
  const total = order.totalPriceSet.shopMoney;
  const refunded = order.totalRefundedSet.shopMoney;
  const payments = order.transactions.filter(
    (t) => ['SALE', 'CAPTURE'].includes(t.kind) && t.status === 'SUCCESS'
  );
  const tx = payments[0];
  const limit = tx?.maximumRefundableV2;
  const refundable = !!(
    order.displayFinancialStatus === 'PAID' &&
    !order.cancelledAt &&
    payments.length === 1 &&
    tx.gateway &&
    limit &&
    limit.currencyCode === total.currencyCode &&
    limit.amount === total.amount &&
    Number(total.amount) > 0 &&
    Number(refunded.amount) === 0 &&
    !order.transactions.some((t) => t.kind === 'REFUND')
  );
  const finance: Finance = {
    status: order.displayFinancialStatus,
    total: total.amount,
    refunded: refunded.amount,
    currency: total.currencyCode,
    checked: new Date().toISOString(),
    refundable,
  };
  return { finance, tx: refundable ? tx : null };
}
export async function readPayment(
  access: ShopAccess,
  cart: { id: string; shopify_order: string; items: Line[] }
) {
  const id = 'gid://shopify/Order/' + cart.shopify_order;
  const { order } = await graphql<{ order: Purchase }>(
    access,
    `
      query Payment($id: ID!) {
        order(id: $id) {
          id
          test
          cancelledAt
          displayFinancialStatus
          customAttributes {
            key
            value
          }
          totalPriceSet {
            shopMoney {
              amount
              currencyCode
            }
          }
          totalRefundedSet {
            shopMoney {
              amount
              currencyCode
            }
          }
          transactions(first: 100) {
            id
            gateway
            kind
            status
            maximumRefundableV2 {
              amount
              currencyCode
            }
          }
          lineItems(first: 100) {
            pageInfo {
              hasNextPage
            }
            nodes {
              quantity
              variant {
                id
              }
            }
          }
        }
      }
    `,
    { id }
  );
  if (order?.id !== id) throw Error('Order unavailable');
  return reconcile(order, cart.id, cart.items);
}
export async function fullRefund(
  access: ShopAccess,
  order: string,
  key: string,
  payment: ReturnType<typeof reconcile>
) {
  const { finance, tx } = payment;
  if (!tx || !finance.refundable) throw Error('Not refundable');
  const orderId = 'gid://shopify/Order/' + order;
  const input = {
    orderId,
    notify: false,
    currency: finance.currency,
    transactions: [
      {
        orderId,
        parentId: tx.id,
        gateway: tx.gateway,
        kind: 'REFUND',
        amount: finance.total,
      },
    ],
  };
  const result = await graphql<{
    refundCreate: { userErrors: unknown[]; refund: { id: string } | null };
  }>(
    access,
    'mutation Refund($input:RefundInput!,$key:String!){refundCreate(input:$input) @idempotent(key:$key){refund{id} userErrors{message}}}',
    { input, key }
  );
  if (!result.refundCreate.refund?.id || result.refundCreate.userErrors.length)
    throw Error('Refund not confirmed');
}
