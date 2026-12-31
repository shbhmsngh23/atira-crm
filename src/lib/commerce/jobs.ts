import type { SupabaseClient } from '@/lib/backend/db-types';
import { loadBillingState } from '@/lib/billing/server';
import { decrypt } from '@/lib/whatsapp/encryption';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { checkoutUrl, openWindow, type Cart, type Store } from './cart';
import { inStock, syncStock } from './admin';

export type Template = {
  id: string;
  name: string;
  language: string;
  body_text: string;
  category: string;
  status: string;
  header_type?: string;
  buttons?: unknown[];
};
export function eligibleTemplate(t: Template) {
  return (
    !!t &&
    t.status === 'APPROVED' &&
    t.category?.toLowerCase() === 'marketing' &&
    !!t.language &&
    !!t.name &&
    !t.header_type &&
    !t.buttons?.length &&
    typeof t.body_text === 'string' &&
    /\bSTOP\b/i.test(t.body_text) &&
    t.body_text.includes('{{1}}') &&
    !/[{}]/.test(t.body_text.replace('{{1}}', ''))
  );
}
type Job = Cart & {
  account_id: string;
  recovery_due: string;
  recovery_revision: string;
  recovery_phone: string;
  recovery_template: string;
  consent_by: string;
};
export async function recover(db: SupabaseClient, job: Job) {
  const account = job.account_id;
  const current = () =>
    db
      .from('commerce_carts')
      .update({
        recovery_due: null,
        recovery_phone: null,
        recovery_result: 'skipped',
      })
      .eq('account_id', account)
      .eq('id', job.id)
      .eq('state', 'waiting')
      .eq('recovery_due', job.recovery_due);
  const config = await db
    .from('commerce_stores')
    .select('shop,catalog,products,admin_token,revision')
    .eq('account_id', account)
    .eq('revision', job.recovery_revision)
    .maybeSingle();
  if (config.error) throw config.error;
  const store = config.data;
  if (!store?.admin_token || !(await loadBillingState(db, account)).usable) {
    await current();
    return;
  }
  const link = checkoutUrl(job, store as Store);
  if (!link) {
    await current();
    return;
  }
  const stock = await syncStock(
    { shop: store.shop, token: decrypt(store.admin_token) },
    job.items
  );
  if (!inStock(stock, job.items)) {
    await current();
    return;
  }
  const thread = await db
    .from('conversations')
    .select('contact_id')
    .eq('account_id', account)
    .eq('id', job.conversation_id)
    .eq('channel', 'whatsapp')
    .neq('status', 'closed')
    .maybeSingle();
  if (!thread.data) {
    await current();
    return;
  }
  const [manager, template, contact, last] = await Promise.all([
    db
      .from('profiles')
      .select('user_id')
      .eq('account_id', account)
      .eq('user_id', job.consent_by)
      .in('account_role', ['owner', 'admin'])
      .maybeSingle(),
    db
      .from('message_templates')
      .select('*')
      .eq('account_id', account)
      .eq('id', job.recovery_template)
      .maybeSingle(),
    db
      .from('contacts')
      .select('phone')
      .eq('account_id', account)
      .eq('id', thread.data.contact_id)
      .maybeSingle(),
    db
      .from('messages')
      .select('created_at')
      .eq('conversation_id', job.conversation_id)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const destination = contact.data?.phone?.replace(/\D/g, '');
  const t = template.data as Template;
  if (
    !manager.data ||
    !eligibleTemplate(t) ||
    !destination ||
    destination !== job.recovery_phone ||
    !last.data ||
    !openWindow(last.data.created_at, Date.now()) ||
    Date.parse(last.data.created_at) > Date.parse(job.checkout_at || '')
  ) {
    await current();
    return;
  }
  const consent = await db.rpc('broadcast_allowed', {
    workspace: account,
    destination,
  });
  if (consent.data !== true || consent.error) {
    await current();
    return;
  }
  const claim = await db
    .from('commerce_carts')
    .update({
      recovery_due: null,
      recovery_phone: null,
      recovery_result: 'dispatching',
      state: 'reminding',
      reminder_at: new Date().toISOString(),
    })
    .eq('id', job.id)
    .eq('account_id', account)
    .eq('state', 'waiting')
    .eq('recovery_due', job.recovery_due)
    .is('shopify_order', null)
    .select('id')
    .maybeSingle();
  if (!claim.data) return;
  try {
    await sendMessageToConversation(db, account, {
      conversationId: job.conversation_id,
      messageType: 'template',
      templateName: t.name,
      templateLanguage: t.language,
      templateParams: [link],
      automatedRecovery: true,
    });
    await db
      .from('commerce_carts')
      .update({ state: 'reminded', recovery_result: 'sent' })
      .eq('account_id', account)
      .eq('id', job.id)
      .eq('state', 'reminding');
  } catch {
    await db
      .from('commerce_carts')
      .update({ recovery_result: 'check delivery' })
      .eq('account_id', account)
      .eq('id', job.id)
      .eq('state', 'reminding');
  }
}
export async function commerceJobs(db: SupabaseClient) {
  const now = new Date().toISOString();
  const stores = await db
    .from('commerce_stores')
    .select('account_id,revision,products,shop,admin_token,sync_due')
    .lte('sync_due', now)
    .not('admin_token', 'is', null)
    .order('sync_due')
    .limit(3);
  if (stores.error) throw stores.error;
  await Promise.allSettled(
    stores.data.map(async (s) => {
      const update = () => db.from('commerce_stores');
      const lock = await update()
        .update({
          sync_due: new Date(Date.now() + 900000).toISOString(),
          sync_failed: true,
        })
        .eq('account_id', s.account_id)
        .eq('revision', s.revision)
        .eq('sync_due', s.sync_due)
        .select('account_id')
        .maybeSingle();
      if (!lock.data || !(await loadBillingState(db, s.account_id)).usable)
        return;
      const inventory = await syncStock(
        { shop: s.shop, token: decrypt(s.admin_token) },
        s.products
      );
      await update()
        .update({ inventory, synced_at: now, sync_failed: false })
        .eq('account_id', s.account_id)
        .eq('revision', s.revision);
    })
  );
  const due = await db
    .from('commerce_carts')
    .select('*')
    .eq('state', 'waiting')
    .is('shopify_order', null)
    .lte('recovery_due', now)
    .order('recovery_due')
    .limit(5);
  if (due.error) throw due.error;
  await Promise.allSettled(
    due.data.map(async (row) => {
      try {
        await recover(db, row as Job);
      } catch {
        await db
          .from('commerce_carts')
          .update({
            recovery_due: null,
            recovery_phone: null,
            recovery_result: 'verification failed',
          })
          .eq('account_id', row.account_id)
          .eq('id', row.id)
          .eq('state', 'waiting')
          .eq('recovery_due', row.recovery_due);
      }
    })
  );
}
