import type { NextRequest } from 'next/server';
import { isAllowedAppOrigin } from '@/lib/backend/origin';
import { createAdminClient } from '@/lib/backend/server';
import { privateResponse } from '@/lib/backend/response-privacy';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireUsableSubscription } from '@/lib/billing/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { inStock } from '@/lib/commerce/admin';
import { importVariants } from '@/lib/commerce/shopify';
import { encrypt } from '@/lib/whatsapp/encryption';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import {
  canRemind,
  checkoutUrl,
  openWindow,
  validStore,
  type Store,
  type Cart,
  type Product,
} from '@/lib/commerce/cart';

const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });
const ok = (value: unknown) =>
  Response.json(value, { headers: { 'cache-control': 'no-store' } });
const fields =
  'catalog,shop,products,revision,inventory,synced_at,sync_due,sync_failed';
async function read() {
  try {
    const { supabase, accountId, role } = await requireRole('agent');
    await requireUsableSubscription({ supabase, accountId });
    const db = createAdminClient();
    const store = await db
      .from('commerce_stores')
      .select(fields)
      .eq('account_id', accountId)
      .maybeSingle();
    if (store.error) throw store.error;
    if (!store.data) return ok({ store: null });
    const manager = role === 'admin' || role === 'owner';
    const config = store.data;
    const recent = await supabase
      .from('conversations')
      .select('id,contact:contacts(name),last_message_at')
      .eq('account_id', accountId)
      .eq('channel', 'whatsapp')
      .neq('status', 'closed')
      .order('last_message_at', { ascending: false })
      .limit(100);
    if (recent.error) throw recent.error;
    const ids = recent.data.map((r) => r.id);
    const carts = ids.length
      ? await db
          .from('commerce_carts')
          .select(
            'id,conversation_id,state,items,created_at,checkout_at,recovery_due,recovery_result,finance,refund_state'
          )
          .eq('account_id', accountId)
          .in('conversation_id', ids)
          .order('created_at', { ascending: false })
          .limit(200)
      : { data: [], error: null };
    if (carts.error) throw carts.error;
    return ok({
      store: manager
        ? config
        : {
            revision: config.revision,
            products: config.products.map((p: Product) => ({ name: p.name })),
          },
      threads: recent.data,
      carts: carts.data?.map((c) => ({
        ...c,
        ...(!manager ? { finance: undefined, refund_state: undefined } : {}),
        items: c.items.map((p: Product & { quantity: number }) => ({
          name: p.name,
          quantity: p.quantity,
        })),
      })),
    });
  } catch (e) {
    return toErrorResponse(e);
  }
}
async function write(request: NextRequest) {
  if (
    !isAllowedAppOrigin(request) ||
    !request.headers.get('content-type')?.includes('application/json')
  )
    return fail('Invalid origin or content type', 403);
  try {
    const input = await request.json().catch(() => null);
    if (
      !input ||
      !['import', 'setup', 'product', 'checkout', 'remind', 'close'].includes(
        input.action
      )
    )
      return fail('Invalid action');
    const { accountId, userId, supabase } = await requireRole(
      ['import', 'setup'].includes(input.action) ? 'admin' : 'agent'
    );
    await requireUsableSubscription({ supabase, accountId });
    const db = createAdminClient();
    if (input.action === 'import') {
      const limit = await checkRateLimit(
        'commerce-import:' + userId,
        RATE_LIMITS.send
      );
      if (!limit.success) return rateLimitResponse(limit);
      const products = await importVariants(input.shop, input.handle).catch(
        () => []
      );
      return products.length
        ? ok({ products })
        : fail(
            'No available public variants found. Check the handle or enter the mapping manually.'
          );
    }
    if (input.action === 'setup') {
      if (!validStore(input))
        return fail(
          'Use a myshopify.com domain, numeric catalog ID and 1–200 unique SKU and variant pairs.'
        );
      const secret =
        typeof input.secret === 'string' ? input.secret.trim() : '';
      if (
        (!input.revision || secret) &&
        (secret.length < 16 || secret.length > 256)
      )
        return fail('Enter the Shopify webhook signing secret.');
      const record = {
        shop: input.shop,
        catalog: input.catalog,
        products: input.products.map(({ name, sku, variant }: Product) => ({
          name,
          sku,
          variant,
        })),
        revision: crypto.randomUUID(),
        inventory: null,
        synced_at: null,
        ...(secret ? { signing_secret: encrypt(secret) } : {}),
      };
      const saved = input.revision
        ? await db
            .from('commerce_stores')
            .update(record)
            .eq('account_id', accountId)
            .eq('shop', input.shop)
            .eq('revision', input.revision)
            .select('revision')
            .maybeSingle()
        : await db
            .from('commerce_stores')
            .insert({ ...record, account_id: accountId })
            .select('revision')
            .single();
      if (saved.error || !saved.data)
        return fail(
          'Unable to save. Reload the latest settings. The connected shop cannot be changed here.',
          409
        );
      return ok({ saved: true });
    }
    if (typeof input.thread !== 'string' || typeof input.revision !== 'string')
      return fail('Select a conversation and reload settings.');
    const { data: thread, error } = await supabase
      .from('conversations')
      .select('id,contact_id')
      .eq('account_id', accountId)
      .eq('id', input.thread)
      .eq('channel', 'whatsapp')
      .neq('status', 'closed')
      .maybeSingle();
    if (error || !thread)
      return fail('WhatsApp conversation unavailable.', 404);
    const { data: config } = await db
      .from('commerce_stores')
      .select(fields)
      .eq('account_id', accountId)
      .eq('revision', input.revision)
      .maybeSingle();
    if (!config) return fail('Reload the store configuration.', 409);
    const store = config as unknown as Store;
    const available = (lines: { variant: string; quantity: number }[]) =>
      !config.sync_due ||
      (!config.sync_failed &&
        !!config.inventory &&
        Date.parse(config.synced_at) > Date.now() - 1800000 &&
        inStock(config.inventory, lines));
    if (input.action === 'close') {
      const result = await db
        .from('commerce_carts')
        .update({
          state: 'closed',
          recovery_due: null,
          recovery_phone: null,
          recovery_result: 'closed',
        })
        .eq('account_id', accountId)
        .eq('conversation_id', thread.id)
        .eq('id', input.cart)
        .in('state', ['new', 'waiting', 'reminded', 'sending', 'reminding'])
        .select('id')
        .maybeSingle();
      return result.data
        ? ok({ closed: true })
        : fail('Cart changed. Refresh.', 409);
    }
    const limit = await checkRateLimit('send:' + userId, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const last = await supabase
      .from('messages')
      .select('created_at')
      .eq('conversation_id', thread.id)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (last.error || !openWindow(last.data?.created_at, Date.now()))
      return fail(
        'A customer message within the last 24 hours is required.',
        409
      );
    const contact = await supabase
      .from('contacts')
      .select('phone')
      .eq('account_id', accountId)
      .eq('id', thread.contact_id)
      .maybeSingle();
    const destination = contact.data?.phone?.replace(/\D/g, '');
    if (!destination)
      return fail('A verified WhatsApp destination is required.', 409);
    const consent = await supabase.rpc('broadcast_allowed', {
      workspace: accountId,
      destination,
    });
    if (consent.error || consent.data !== true)
      return fail('Contact opted out or consent check unavailable.', 403);
    const base = {
      conversationId: thread.id,
      agentUserId: userId,
      messageType: 'text',
    };
    if (input.action === 'product') {
      const p = Number.isInteger(input.index) && store.products[input.index];
      if (!p) return fail('Invalid product');
      if (!available([{ variant: p.variant, quantity: 1 }]))
        return fail('Stock unavailable or outdated. Refresh inventory.', 409);
      await sendMessageToConversation(supabase, accountId, {
        ...base,
        contentText: 'Product · ' + p.name,
        productCard: { name: p.name, catalog: store.catalog, sku: p.sku },
      });
      return ok({ sent: true });
    }
    if (typeof input.cart !== 'string') return fail('Select a cart');
    const reminder = input.action === 'remind';
    const row = await db
      .from('commerce_carts')
      .select('*')
      .eq('id', input.cart)
      .eq('account_id', accountId)
      .eq('conversation_id', thread.id)
      .maybeSingle();
    const cart = row.data as Cart | null;
    if (
      !cart ||
      (reminder
        ? !canRemind(cart, Date.now()) || input.consent !== true
        : cart.state !== 'new')
    )
      return fail('Cart is not eligible for this action.', 409);
    if (!available(cart.items))
      return fail('Stock unavailable or outdated. Refresh inventory.', 409);
    const link = checkoutUrl(cart, store);
    if (!link) return fail('Product mapping changed. Review the cart.', 409);
    const now = new Date().toISOString();
    const pending = reminder ? 'reminding' : 'sending';
    const lock = await db
      .from('commerce_carts')
      .update(
        reminder
          ? { state: pending, consent_by: userId, reminder_at: now }
          : { state: pending, checkout_at: now }
      )
      .eq('account_id', accountId)
      .eq('id', cart.id)
      .eq('state', cart.state)
      .is('shopify_order', null)
      .is('recovery_due', null)
      .select('id')
      .maybeSingle();
    if (!lock.data) return fail('Cart already processed. Refresh.', 409);
    try {
      await sendMessageToConversation(supabase, accountId, {
        ...base,
        contentText: reminder
          ? 'Still interested? Resume your checkout here: ' +
            link +
            '\nReply STOP to opt out.'
          : 'Review your items and complete checkout securely at ' + link,
      });
    } catch {
      return fail(
        'Delivery uncertain. Check the conversation before taking further action. Automatic retry is blocked.',
        502
      );
    }
    const updated = await db
      .from('commerce_carts')
      .update({ state: reminder ? 'reminded' : 'waiting' })
      .eq('account_id', accountId)
      .eq('id', cart.id)
      .eq('state', pending);
    if (updated.error)
      return fail('Sent. Refresh and verify cart status.', 502);
    return ok({ sent: true });
  } catch (e) {
    return toErrorResponse(e);
  }
}
export const GET = privateResponse(read);
export const POST = privateResponse(write);
