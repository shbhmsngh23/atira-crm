import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Line } from './cart';
export function authentic(body: Buffer, signature: string | null, key: string) {
  if (!signature || !key) return false;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(
    createHmac('sha256', key).update(body).digest('base64')
  );
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function parseOrder(body: Buffer) {
  let order;
  try {
    order = JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
  if (
    !order ||
    !Array.isArray(order.note_attributes) ||
    !Array.isArray(order.line_items) ||
    order.cancelled_at ||
    order.test
  )
    return null;
  const marker = order.note_attributes.find(
    (a: { name?: string }) => a?.name === 'atira_cart'
  )?.value;
  if (
    typeof marker !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(marker) ||
    !Number.isSafeInteger(order.id) ||
    order.id <= 0
  )
    return null;
  const variants = new Map<string, number>();
  for (const line of order.line_items) {
    if (
      !Number.isSafeInteger(line?.variant_id) ||
      !Number.isSafeInteger(line?.quantity) ||
      line.quantity < 1
    )
      return null;
    const key = String(line.variant_id);
    variants.set(key, (variants.get(key) ?? 0) + line.quantity);
  }
  return {
    marker,
    id: String(order.id),
    matches: (items: Line[]) =>
      items.length === variants.size &&
      items.every((l) => variants.get(l.variant) === l.quantity),
  };
}

// Only public, available variants. Never forward cookies or Shopify credentials.
export async function importVariants(shop: unknown, handle: unknown) {
  if (
    typeof shop !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(shop) ||
    typeof handle !== 'string' ||
    !/^[-a-z0-9_]{1,180}$/.test(handle)
  )
    return [];
  const response = await fetch(
    'https://' + shop + '/products/' + handle + '.js',
    {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: { accept: 'application/json' },
    }
  );
  if (!response.ok || !response.body) return [];
  const bytes = await readLimited(response);
  if (!bytes) return [];
  const product = JSON.parse(bytes.toString('utf8'));
  if (typeof product?.title !== 'string' || !Array.isArray(product.variants))
    return [];
  const result = [];
  for (const v of product.variants) {
    if (v?.available !== true || !Number.isSafeInteger(v.id) || v.id <= 0)
      continue;
    result.push({
      name: (
        product.title +
        (v.title && v.title !== 'Default Title' ? ' · ' + v.title : '')
      ).slice(0, 120),
      variant: String(v.id),
      sku: typeof v.sku === 'string' ? v.sku : '',
    });
  }
  return result;
}
export async function readLimited(message: Request | Response) {
  const stream = message.body?.getReader();
  if (!stream) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await stream.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > 2000000) {
      await stream.cancel();
      return null;
    }
    chunks.push(value);
  }
}
