import type { NextRequest } from 'next/server';
import { isAllowedAppOrigin } from '@/lib/backend/origin';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireUsableSubscription } from '@/lib/billing/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { exportContact, targets } from '@/lib/commerce/connectors';
import { eligibleTemplate, type Template } from '@/lib/commerce/jobs';
import { syncStock, readPayment, fullRefund } from '@/lib/commerce/admin';
import { openWindow, recoveryDelay } from '@/lib/commerce/cart';

const bad = (error: string, status = 400) =>
  Response.json({ error }, { status });
const done = (message: string) => Response.json({ message });
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    await requireUsableSubscription({ supabase, accountId });
    const [contacts, templates] = await Promise.all([
      supabase
        .from('contacts')
        .select('id,name,email')
        .eq('account_id', accountId)
        .not('email', 'is', null)
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('message_templates')
        .select('*')
        .eq('account_id', accountId)
        .eq('status', 'APPROVED')
        .limit(500),
    ]);
    if (contacts.error || templates.error)
      return bad('Could not load contact or template options.', 503);
    return Response.json(
      {
        contacts: contacts.data,
        templates: templates.data
          .filter((t) => eligibleTemplate(t as Template))
          .map((t) => ({
            id: t.id,
            name: t.name,
            language: t.language,
            body: t.body_text,
          })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return toErrorResponse(e);
  }
}
export async function POST(req: NextRequest) {
  if (
    !isAllowedAppOrigin(req) ||
    !req.headers.get('content-type')?.includes('application/json')
  )
    return bad('Invalid request', 403);
  const input = await req.json().catch(() => null);
  if (
    !input ||
    ![
      'export',
      'connect',
      'sync',
      'disconnect',
      'schedule',
      'cancel',
      'reconcile',
      'refund',
    ].includes(input.action)
  )
    return bad('Unknown action');
  const action = input.action;
  try {
    const { supabase, accountId, userId } = await requireRole(
      ['connect', 'disconnect', 'refund'].includes(action) ? 'owner' : 'admin'
    );
    await requireUsableSubscription({ supabase, accountId });
    const limit = await checkRateLimit(
      'commerce-tools:' + userId,
      RATE_LIMITS.send
    );
    if (!limit.success) return rateLimitResponse(limit);
    const key = typeof input.token === 'string' ? input.token.trim() : '';
    if (
      ['connect', 'export'].includes(action) &&
      (!/^[!-~]{12,4096}$/.test(key) || input.confirm !== true)
    )
      return bad('Token and confirmation required.');
    if (action === 'export') {
      if (
        !targets.includes(input.target) ||
        typeof input.destination !== 'string' ||
        typeof input.contact !== 'string'
      )
        return bad('Invalid destination.');
      const contact = await supabase
        .from('contacts')
        .select('id,name,email,phone')
        .eq('account_id', accountId)
        .eq('id', input.contact)
        .maybeSingle();
      if (!contact.data) return bad('Contact unavailable.', 404);
      const sent = await exportContact(
        input.target,
        input.destination,
        contact.data,
        key
      ).catch(() => false);
      return sent
        ? done('Contact exported.')
        : bad(
            'Export unconfirmed. Check the destination before trying again.',
            502
          );
    }
    const db = supabaseAdmin();
    const result = await db
      .from('commerce_stores')
      .select('shop,products,revision,admin_token')
      .eq('account_id', accountId)
      .maybeSingle();
    const store = result.data;
    if (!store || store.revision !== input.revision)
      return bad('Refresh the catalogue.', 409);
    if (action === 'disconnect') {
      const disconnected = await db
        .from('commerce_stores')
        .update({
          admin_token: null,
          inventory: null,
          synced_at: null,
          sync_due: null,
          sync_failed: false,
          revision: crypto.randomUUID(),
        })
        .eq('account_id', accountId)
        .eq('revision', store.revision)
        .select('account_id')
        .maybeSingle();
      return disconnected.data
        ? done('Shopify API disconnected.')
        : bad('Refresh and retry.', 409);
    }
    if (action !== 'connect' && !store.admin_token && action !== 'cancel')
      return bad('Connect the Shopify Admin API first.');
    const access = {
      shop: store.shop,
      token:
        action === 'connect'
          ? key
          : store.admin_token
            ? decrypt(store.admin_token)
            : '',
    };
    if (action === 'connect' || action === 'sync') {
      const inventory = await syncStock(access, store.products).catch(
        () => null
      );
      if (!inventory)
        return bad(
          'Inventory unavailable. Verify the Shopify domain and permissions.',
          502
        );
      const saved = await db
        .from('commerce_stores')
        .update({
          inventory,
          synced_at: new Date().toISOString(),
          sync_due: new Date(Date.now() + 900000).toISOString(),
          sync_failed: false,
          ...(action === 'connect' ? { admin_token: encrypt(key) } : {}),
        })
        .eq('account_id', accountId)
        .eq('revision', store.revision)
        .select('account_id')
        .maybeSingle();
      return saved.data
        ? done('Inventory refreshed.')
        : bad('Catalogue changed. Reload.', 409);
    }
    if (typeof input.cart !== 'string') return bad('Cart required.');
    const cart = (
      await db
        .from('commerce_carts')
        .select('*')
        .eq('account_id', accountId)
        .eq('id', input.cart)
        .eq('shop', store.shop)
        .maybeSingle()
    ).data;
    if (!cart) return bad('Cart unavailable.', 404);
    const thread = (
      await supabase
        .from('conversations')
        .select('id,contact_id,status')
        .eq('account_id', accountId)
        .eq('id', cart.conversation_id)
        .eq('channel', 'whatsapp')
        .maybeSingle()
    ).data;
    if (!thread) return bad('Chat unavailable.', 404);
    if (action === 'cancel') {
      const cancelled = await db
        .from('commerce_carts')
        .update({
          recovery_due: null,
          recovery_phone: null,
          recovery_result: 'cancelled',
        })
        .eq('id', cart.id)
        .eq('account_id', accountId)
        .eq('state', 'waiting')
        .not('recovery_due', 'is', null)
        .select('id')
        .maybeSingle();
      return cancelled.data
        ? done('Reminder cancelled.')
        : bad('Cart changed. Check delivery.', 409);
    }
    if (action === 'schedule') {
      if (
        input.consent !== true ||
        cart.state !== 'waiting' ||
        !cart.checkout_at ||
        thread.status === 'closed' ||
        cart.shopify_order ||
        typeof input.template !== 'string'
      )
        return bad('Confirm consent for a waiting cart.', 409);
      const template = (
        await supabase
          .from('message_templates')
          .select('*')
          .eq('account_id', accountId)
          .eq('id', input.template)
          .maybeSingle()
      ).data;
      if (!eligibleTemplate(template as Template))
        return bad('Choose an eligible marketing template.');
      const contact = await supabase
        .from('contacts')
        .select('phone')
        .eq('account_id', accountId)
        .eq('id', thread.contact_id)
        .maybeSingle();
      const destination = contact.data?.phone?.replace(/\D/g, '');
      const last = await supabase
        .from('messages')
        .select('created_at')
        .eq('conversation_id', thread.id)
        .eq('sender_type', 'customer')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const due = Math.max(
        Date.now() + 60000,
        Date.parse(cart.checkout_at) + recoveryDelay
      );
      if (
        !destination ||
        !last.data ||
        !openWindow(last.data.created_at, due) ||
        Date.parse(last.data.created_at) > Date.parse(cart.checkout_at) ||
        (
          await supabase.rpc('broadcast_allowed', {
            workspace: accountId,
            destination,
          })
        ).data !== true
      )
        return bad('Recent reply, opt-out or expired messaging window.', 409);
      const saved = await db
        .from('commerce_carts')
        .update({
          recovery_due: new Date(due).toISOString(),
          recovery_phone: destination,
          recovery_template: template.id,
          recovery_revision: store.revision,
          recovery_result: 'scheduled',
          consent_by: userId,
        })
        .eq('account_id', accountId)
        .eq('id', cart.id)
        .eq('state', 'waiting')
        .is('shopify_order', null)
        .is('recovery_due', null)
        .select('id')
        .maybeSingle();
      return saved.data
        ? done('Reminder scheduled.')
        : bad('Refresh this cart.', 409);
    }
    if (!cart.shopify_order || cart.state !== 'ordered')
      return bad('No matching order.');
    const payment = await readPayment(access, cart).catch(() => null);
    if (!payment)
      return bad(
        'Cannot verify this Shopify order. Check access and line items.',
        409
      );
    const { finance } = payment;
    if (action === 'reconcile') {
      const saved = await db
        .from('commerce_carts')
        .update({
          finance,
          ...(finance.status === 'REFUNDED'
            ? { refund_state: 'confirmed' }
            : {}),
        })
        .eq('account_id', accountId)
        .eq('id', cart.id);
      return saved.error
        ? bad('Could not record payment.', 503)
        : done('Payment checked.');
    }
    if (
      !finance.refundable ||
      cart.refund_state ||
      !cart.finance?.refundable ||
      input.confirm !== true ||
      input.amount !== finance.total ||
      input.currency !== finance.currency ||
      cart.finance.total !== finance.total ||
      cart.finance.currency !== finance.currency
    )
      return bad('Refund unavailable. Reconcile this payment first.', 409);
    const claim = await db
      .from('commerce_carts')
      .update({
        refund_state: 'verifying',
        refund_at: new Date().toISOString(),
        refund_by: userId,
      })
      .eq('account_id', accountId)
      .eq('id', cart.id)
      .is('refund_state', null)
      .select('id')
      .maybeSingle();
    if (!claim.data) return bad('Refund already requested.', 409);
    try {
      await fullRefund(access, cart.shopify_order, cart.id, payment);
    } catch {
      return bad(
        'Refund uncertain. Verify in Shopify. Repeated submissions blocked.',
        502
      );
    }
    await db
      .from('commerce_carts')
      .update({ refund_state: 'submitted' })
      .eq('account_id', accountId)
      .eq('id', cart.id)
      .eq('refund_state', 'verifying');
    return done('Refund submitted. Reconcile to confirm settlement.');
  } catch (e) {
    return toErrorResponse(e);
  }
}
