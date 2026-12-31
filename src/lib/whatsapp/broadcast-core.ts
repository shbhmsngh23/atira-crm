// ============================================================
// Public-API broadcast core.
//
// Splits a broadcast into two phases so the HTTP route can persist +
// acknowledge fast and fan out afterwards (in `after()`):
//
//   createBroadcast()  — validate, resolve contacts, insert the
//                        `broadcasts` row + `broadcast_recipients`
//                        rows (status 'pending'), return a plan.
//   deliverBroadcast() — send each recipient's template via Meta
//                        (an exact destination), stamp each recipient
//                        row + the aggregate counts, finalize status.
//
// Recipient rows carry `whatsapp_message_id`, so the inbound webhook's
// status handler (which matches on that column) updates delivered/read
// for API broadcasts exactly as it does for dashboard ones.
// ============================================================

import type { SupabaseClient } from '@/lib/backend/db-types';

import { nextRetry } from './broadcast-retry';
import { MetaApiError, sendTemplateMessage } from '@/lib/whatsapp/meta-api';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  parseInternationalPhone,
} from '@/lib/whatsapp/phone-utils';
import { resolveTemplateRow } from '@/lib/whatsapp/template-body';
import type { MessageTemplate } from '@/types';
import { findOrCreateContact } from '@/lib/api/v1/contacts';

/** Thrown by createBroadcast on a caller-visible failure; route maps it. */
export class BroadcastError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'BroadcastError';
    this.code = code;
    this.status = status;
  }
}

export interface BroadcastRecipientInput {
  /** E.164 phone. */
  to: string;
  /** Positional body params for the template ({{1}}, {{2}}…). */
  params?: string[];
}

export interface CreateBroadcastParams {
  name?: string | null;
  templateName: string;
  templateLanguage?: string | null;
  recipients: BroadcastRecipientInput[];
}

export interface PlannedRecipient {
  recipientRowId: string;
  attempts?: number;
  fromStatus?: 'pending' | 'failed';
  phone: string;
  params: string[];
}

export interface BroadcastPlan {
  accountId: string;
  broadcastId: string;
  templateName: string;
  templateLanguage: string;
  phoneNumberId: string;
  accessToken: string;
  templateRow: MessageTemplate | null;
  /** Same for every recipient, e.g. the media for an image header. */
  messageParams?: SendTimeParams;
  planned: PlannedRecipient[];
  /** Phones rejected up front (invalid E.164) — counted as failed. */
  rejected: number;
}

const MAX_RECIPIENTS = 1000;

/**
 * Validate + persist a broadcast, resolving each recipient to a
 * contact. Returns a plan for {@link deliverBroadcast}. Throws
 * {@link BroadcastError} on bad input / missing config / a malformed
 * template / a DB failure — nothing is sent in this phase.
 */
export async function createBroadcast(
  db: SupabaseClient,
  accountId: string,
  auditUserId: string,
  params: CreateBroadcastParams
): Promise<BroadcastPlan> {
  const { name, templateName, recipients } = params;

  if (!templateName) {
    throw new BroadcastError('bad_request', "'template_name' is required", 400);
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw new BroadcastError(
      'bad_request',
      "'recipients' must be a non-empty array of { to, params? }",
      400
    );
  }
  if (recipients.length > MAX_RECIPIENTS) {
    throw new BroadcastError(
      'bad_request',
      `A broadcast is capped at ${MAX_RECIPIENTS} recipients per request; split larger sends`,
      400
    );
  }

  // Config (fail fast + provides the audit trail owner already resolved
  // by the caller). Meta send needs phone_number_id + decrypted token.
  const { data: config, error: configError } = await db
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .single();
  if (configError || !config) {
    throw new BroadcastError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }
  const accessToken = decrypt(config.access_token);

  // Template row (once) for header/button components; guard a
  // malformed local row rather than N identical opaque failures.
  const resolvedTemplate = await resolveTemplateRow(
    db,
    accountId,
    templateName,
    params.templateLanguage
  );
  if (resolvedTemplate.malformed) {
    throw new BroadcastError(
      'template_malformed',
      'Template row is malformed locally — run "Sync from Meta" in Settings to repair it before broadcasting.',
      500
    );
  }
  const templateRow = resolvedTemplate.row;

  // Resolve each recipient to a contact. Invalid phones are dropped
  // (counted as rejected) rather than aborting the whole broadcast.
  // `to` is raw integrator input, so the leading `+` is required — a
  // national-format number would otherwise be delivered to whichever
  // country its leading digits spell (issue #586).
  const resolved: { contactId: string; phone: string; params: string[] }[] = [];
  let rejected = 0;
  for (const r of recipients) {
    const to = typeof r.to === 'string' ? r.to : '';
    const sanitized = parseInternationalPhone(to);
    if (!sanitized) {
      rejected++;
      continue;
    }
    const { id } = await findOrCreateContact(db, accountId, auditUserId, {
      phone: to,
    });
    resolved.push({
      contactId: id,
      phone: sanitized,
      params: Array.isArray(r.params)
        ? r.params.filter((p): p is string => typeof p === 'string')
        : [],
    });
  }

  // Collapse recipients that resolved to the SAME contact (the caller
  // listed a phone twice, or two numbers fuzzy-matched to one contact).
  // Keep the first occurrence so the contact is messaged once and its
  // params aren't silently overwritten by a later duplicate — and so
  // the row↔params pairing below (keyed by contact_id) is unambiguous.
  const seenContact = new Set<string>();
  const deduped = resolved.filter((r) => {
    if (seenContact.has(r.contactId)) return false;
    seenContact.add(r.contactId);
    return true;
  });

  if (deduped.length === 0) {
    throw new BroadcastError(
      'bad_request',
      'No recipients had a valid international phone number (leading + and country code, e.g. +14155550123)',
      400
    );
  }

  // Persist the broadcast + its recipients. The count columns
  // (sent/delivered/read/replied/failed) are owned by the DB aggregate
  // trigger (migrations 003/005) and derived purely from
  // broadcast_recipients rows — we deliberately do NOT seed them here
  // (a manual value would be clobbered by the trigger on the first
  // recipient change). `rejected` phones have no recipient row, so they
  // are reported to the caller in the POST response, not in these
  // persisted counts.
  // Insert the parent broadcast and its recipient rows in ONE transaction
  // (migration 037's create_broadcast_with_recipients). Previously these
  // were two separate inserts: if the recipient insert failed, the parent
  // was already persisted with status 'sending' and no recipients, leaving
  // an orphaned campaign that looked like it was sending but had no
  // delivery plan (issue #370). The function body is atomic, so a recipient
  // failure now rolls the parent back and nothing orphaned survives.
  const { data: createdRows, error: createErr } = await db.rpc(
    'create_broadcast_with_recipients',
    {
      p_account_id: accountId,
      p_user_id: auditUserId,
      p_name: name || `API broadcast (${templateName})`,
      p_template_name: templateName,
      p_template_language: resolvedTemplate.language,
      p_total_recipients: deduped.length,
      p_contact_ids: deduped.map((r) => r.contactId),
      // Frozen per-recipient params (migration 038) — without them a
      // resume of this broadcast has no way to reconstruct {{1}}.
      p_template_params: deduped.map((r) => r.params),
    }
  );
  if (createErr || !createdRows || createdRows.length === 0) {
    console.error('[broadcast-core] create broadcast error:', createErr);
    throw new BroadcastError('internal', 'Failed to create broadcast', 500);
  }

  const broadcastId = createdRows[0].broadcast_id as string;

  // Pair each inserted recipient row back to its phone/params by
  // contact_id — unambiguous now that duplicates are collapsed.
  const byContact = new Map(deduped.map((r) => [r.contactId, r]));
  const planned: PlannedRecipient[] = createdRows.map(
    (row: { recipient_id: string; contact_id: string }) => {
      const r = byContact.get(row.contact_id)!;
      return { recipientRowId: row.recipient_id, phone: r.phone, params: r.params };
    }
  );

  return {
    accountId, broadcastId,
    templateName,
    templateLanguage: resolvedTemplate.language,
    phoneNumberId: config.phone_number_id,
    accessToken,
    templateRow,
    planned,
    rejected,
  };
}

/**
 * Meta error codes that mean "slow down" rather than "this recipient
 * can't be messaged": throughput (130429), WABA / app rate limits
 * (80007, 4, 613) and the spam rate limit (131048). A recipient that
 * hits one is left `pending` so a later pass sends it, instead of
 * being written off as failed. Spam restrictions are excluded from automatic retries.
 */
const THROTTLE_CODES = new Set([4, 613, 80007, 130429, 131048]);

export function isThrottleError(err: unknown): boolean {
  if (err instanceof MetaApiError) {
    return (err.code !== null && THROTTLE_CODES.has(err.code)) || err.httpStatus === 429;
  }
  return false;
}

/** Everything a send needs that is the same for every recipient. */
export type BroadcastSendContext = Pick<
  BroadcastPlan,
  | 'accountId'
  | 'phoneNumberId'
  | 'accessToken'
  | 'templateName'
  | 'templateLanguage'
  | 'templateRow'
  | 'messageParams'
>;

export type RecipientOutcome = 'sent' | 'failed' | 'throttled' | 'skipped';

/**
 * Send one recipient's template (with an exact destination) and stamp
 * its row. A throttled send is deferred until its persisted retry time.
 */
export async function sendBroadcastRecipient(
  db: SupabaseClient,
  ctx: BroadcastSendContext,
  recipient: PlannedRecipient
): Promise<RecipientOutcome> {
  // Claim before the external side effect. An ambiguous dispatch stays held
  // for reconciliation, even after the campaign lock expires.
  const consent = await db.rpc('broadcast_allowed', { workspace: ctx.accountId, destination: recipient.phone });
  if (consent.error || typeof consent.data !== 'boolean') throw new Error('Cannot verify broadcast suppression');
  const started = new Date().toISOString();
  const { data: claimed, error: claimError } = await db.from('broadcast_recipients')
    .update({ dispatch_started_at: started })
    .eq('id', recipient.recipientRowId).eq('status', recipient.fromStatus ?? 'pending')
    .is('dispatch_started_at', null).is('whatsapp_message_id', null).is('sent_at', null)
    .lte('retry_after', started).select('id').maybeSingle();
  if (claimError) throw new Error('Broadcast dispatch claim failed');
  if (!claimed) return 'skipped';
  let confirmedRejection = false;
  if (!consent.data) {
    const { error } = await db.from('broadcast_recipients')
      .update({status:'failed',dispatch_started_at:null,error_message:'Broadcast opt-out'})
      .eq('id',recipient.recipientRowId).eq('dispatch_started_at',started);
    if (error) throw new Error('Could not record opt-out');
    return 'failed';
  }
  let sentMessageId: string | null = null;
  let lastError: string | null = null;

  try {
    const result = await sendTemplateMessage({
      phoneNumberId: ctx.phoneNumberId,
      accessToken: ctx.accessToken,
      to: recipient.phone,
      templateName: ctx.templateName,
      language: ctx.templateLanguage,
      template: ctx.templateRow ?? undefined,
      messageParams: ctx.messageParams,
      params: recipient.params,
    });
    sentMessageId = result.messageId;
    lastError = null;
  } catch (error) {
    confirmedRejection = error instanceof MetaApiError && error.httpStatus >= 400 && error.httpStatus < 500;
    const limited = isThrottleError(error) && error instanceof MetaApiError && error.code !== 131048;
    if (limited && confirmedRejection) {
      const retry = nextRetry(recipient.attempts ?? 0);
      if (retry) {
        const { error: deferred } = await db.from('broadcast_recipients')
          .update({ ...retry, status: 'pending', dispatch_started_at: null, error_message: 'Rate limited by Meta' })
          .eq('id', recipient.recipientRowId).eq('dispatch_started_at', started);
        if (deferred) throw new Error('Could not persist retry schedule');
        return 'throttled';
      }
      lastError = 'Automatic retry limit reached';
    } else {
      lastError = error instanceof MetaApiError && error.code === 131048
        ? 'Spam restriction' : error instanceof Error ? error.message : 'Unknown error';
    }
  }

  if (sentMessageId) {
    const { error: receiptError } = await db
      .from('broadcast_recipients')
      .update({
        status: 'sent',
        dispatch_started_at: null,
        sent_at: new Date().toISOString(),
        whatsapp_message_id: sentMessageId,
        error_message: null,
      })
      .eq('id', recipient.recipientRowId).eq('dispatch_started_at', started);
    if (receiptError) throw new Error('Reconcile delivery receipt before resending');
    return 'sent';
  }

  const {error: failedWrite} = await db
    .from('broadcast_recipients')
    .update({
      status: 'failed',
      dispatch_started_at: confirmedRejection ? null : started,
      error_message: confirmedRejection ? lastError || 'Provider rejection' : 'Delivery uncertain. Verify in WhatsApp before sending again.',
    })
    .eq('id', recipient.recipientRowId).eq('dispatch_started_at', started);
  if (failedWrite) throw new Error('Failed to record broadcast outcome');
  return 'failed';
}

/**
 * Deliver every planned recipient, then finalize the broadcast.
 *
 * Aggregate counts (`sent_count`, `failed_count`, …) are owned by the
 * aggregate trigger (migrations 003/005): each recipient-row update
 * advances them automatically, and later Meta delivery/read webhooks
 * keep advancing them. We therefore never write those columns here —
 * only the terminal `status` — otherwise a manual value would race and
 * clobber the trigger-maintained counts.
 *
 * Stops at the first throttled send: the rest stay `pending`, the
 * broadcast stays `sending`, and the broadcast worker
 * (src/lib/whatsapp/broadcast-queue.ts) picks them up on its next run.
 */
export async function deliverBroadcast(
  db: SupabaseClient,
  plan: BroadcastPlan
): Promise<void> {
  for (const recipient of plan.planned) {
    const outcome = await sendBroadcastRecipient(db, plan, recipient);
    if (outcome === 'throttled') break;
  }
  await db
    .from('broadcasts')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', plan.broadcastId);
  await finalizeBroadcastStatus(db, plan.broadcastId);
}

/**
 * Flip a broadcast out of `sending` once no recipient is left pending.
 *
 * Derived from the recipient rows rather than from a counter local to
 * one delivery pass: a resume (issue #472) delivers only the leftovers,
 * so "nothing sent *this* pass" must not mark a campaign failed when
 * 800 of its 1 000 recipients went out earlier. `failed` means every
 * single recipient failed; anything else that reached Meta is `sent`,
 * with the per-recipient failures visible in `failed_count`.
 *
 * Per-status counts stay trigger-owned (migrations 003/005) — only the
 * terminal `status` is written here.
 */
export async function finalizeBroadcastStatus(
  db: SupabaseClient,
  broadcastId: string
): Promise<void> {
  const countWhere = async (status: string): Promise<number> => {
    const { count } = await db
      .from('broadcast_recipients')
      .select('id', { count: 'exact', head: true })
      .eq('broadcast_id', broadcastId)
      .eq('status', status);
    return count ?? 0;
  };

  // Still work outstanding (a capped resume pass) — leave it 'sending'
  // so the UI keeps offering Resume.
  if ((await countWhere('pending')) > 0) return;

  const failed = await countWhere('failed');
  const { count: total } = await db
    .from('broadcast_recipients')
    .select('id', { count: 'exact', head: true })
    .eq('broadcast_id', broadcastId);

  await db
    .from('broadcasts')
    .update({
      status: failed > 0 && failed === (total ?? 0) ? 'failed' : 'sent',
      updated_at: new Date().toISOString(),
    })
    .eq('id', broadcastId);
}
