import { createAdminClient } from '@/lib/backend/server';
import { decrypt } from '@/lib/whatsapp/encryption';
import { authentic, parseOrder, readLimited } from '@/lib/commerce/shopify';
export async function POST(request: Request) {
  const account = new URL(request.url).searchParams.get('workspace');
  if (
    !account ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(account) ||
    request.headers.get('x-shopify-topic') !== 'orders/create'
  )
    return new Response(null, { status: 400 });
  if (Number(request.headers.get('content-length')) > 2000000)
    return new Response(null, { status: 413 });
  const raw = await readLimited(request);
  if (!raw) return new Response(null, { status: 413 });
  const db = createAdminClient();
  const { data: store, error } = await db
    .from('commerce_stores')
    .select('shop,signing_secret')
    .eq('account_id', account)
    .maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (
    !store ||
    store.shop !== request.headers.get('x-shopify-shop-domain') ||
    !authentic(
      raw,
      request.headers.get('x-shopify-hmac-sha256'),
      decrypt(store.signing_secret)
    )
  )
    return new Response(null, { status: 401 });
  const order = parseOrder(raw);
  if (!order) return new Response(null, { status: 204 });
  const cart = await db
    .from('commerce_carts')
    .select('items')
    .eq('account_id', account)
    .eq('shop', store.shop)
    .eq('id', order.marker)
    .maybeSingle();
  if (cart.error) return new Response(null, { status: 503 });
  if (!cart.data || !order.matches(cart.data.items))
    return new Response(null, { status: 204 });
  const result = await db
    .from('commerce_carts')
    .update({ state: 'ordered', shopify_order: order.id })
    .eq('account_id', account)
    .eq('shop', store.shop)
    .eq('id', order.marker)
    .is('shopify_order', null)
    .not('checkout_at', 'is', null);
  return new Response(null, { status: result.error ? 503 : 204 });
}
