import { sandboxReply } from './sandbox'
import { supabaseAdmin } from './admin-client'
import { loadAiAgentForChannel } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { buildSystemPrompt } from './defaults'
import { buildHandoffSummary } from './handoff'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { sendInstagramText } from '@/lib/instagram/send'
import { sendMessengerText } from '@/lib/messenger/send'
import { calculateAiCredits, estimateAiCreditReserve, releaseAiCredits, reserveAiCredits, settleAiCredits } from './credits'

type ReplyChannel = 'whatsapp' | 'instagram' | 'messenger'

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
  /** Channel for routing the generated reply. Defaults to WhatsApp for existing callers. */
  channel?: ReplyChannel
  testCandidate?: { phone: string; text: string; sender?: string }
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - the per-conversation reply cap is reached
 *   - there's nothing to reply to
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
    channel = 'whatsapp',
  } = args
  let creditReservationId: string | null = null

  try {
    const db = supabaseAdmin()

    const active = await loadAiAgentForChannel(db, accountId, channel)
    const test = !active && args.testCandidate
      ? await sandboxReply(db, accountId, args.testCandidate.phone, args.testCandidate.text,
        channel === 'whatsapp' ? undefined : { channel, conversationId, sender: args.testCandidate.sender ?? '' }) : null
    const config = active ?? test?.config
    if (!config || !config.isActive || !config.autoReplyEnabled) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    if (channel === 'whatsapp') {
      const { data: autoResponders } = await db
        .from('automations')
        .select('id')
        .eq('account_id', accountId)
        .eq('is_active', true)
        .in('trigger_type', ['new_message_received', 'keyword_match'])
        .limit(1)
      if (autoResponders && autoResponders.length > 0) return
    }

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count, status, ai_revision, account_id')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv || conv.status === 'closed' || conv.account_id !== accountId) return
    if (conv.assigned_agent_id) return // a human owns this thread
    if (conv.ai_autoreply_disabled) return // handed off / turned off here
    // Cheap early-out; the authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound).
    if (conv.ai_reply_count >= config.autoReplyMaxPerConversation) return

    const messages = test ? [{ role: 'user' as const, content: 'What time do you open?' }]
      : await buildConversationContext(db, conversationId)
    if (messages.length === 0) return

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = await checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      return
    }

    // Every gate has passed — we're committed to attempting a reply, so
    // show the customer "typing…" (and mark their message read) while the
    // retrieval + LLM round trips run. Meta clears the indicator after
    // 25 s or when our reply lands, whichever is first, so there's
    // nothing to undo on the handoff / no-text path. Strictly
    // best-effort: a failed indicator must never cost us the reply.
    if (inboundMessageId && channel === 'whatsapp') {
      await showTypingIndicator(db, accountId, inboundMessageId)
    }

    // Ground the reply in the account's knowledge base (best-effort).
    const tools = config.tools ?? ['knowledge_search', 'human_handoff']
    const knowledge: string[] = tools.includes('knowledge_search')
      ? await retrieveKnowledge(db, accountId, config, latestUserMessage(messages))
      : []

    // The contact profile tool is deliberately read-only and returns only
    // business context fields. It never exposes internal IDs or credentials.
    if (tools.includes('contact_profile')) {
      const { data: profile } = await db
        .from('contacts')
        .select('name, company')
        .eq('account_id', accountId)
        .eq('id', contactId)
        .maybeSingle()
      const facts = [profile?.name && `Name: ${profile.name}`, profile?.company && `Company: ${profile.company}`]
        .filter(Boolean)
      if (facts.length) knowledge.unshift(`CRM contact profile\n${facts.join('\n')}`)
    }

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
      channel,
    })

    if (config.keySource === 'platform') {
      const reserve = estimateAiCreditReserve({
        systemPrompt,
        messages,
        inputCreditsPerMillion: config.inputCreditsPerMillion ?? 0,
        outputCreditsPerMillion: config.outputCreditsPerMillion ?? 0,
      })
      creditReservationId = await reserveAiCredits(db, accountId, reserve)
      if (!creditReservationId) {
        const summary = 'AI auto-reply paused because this workspace has run out of AI credits. Add credits in AI Agents to resume.'
        const update: Record<string, unknown> = {
          ai_autoreply_disabled: true,
          ai_handoff_summary: summary,
        }
        if (config.handoffAgentId && !conv.assigned_agent_id) {
          update.assigned_agent_id = config.handoffAgentId
        }
        await db.from('conversations').update(update).eq('id', conversationId).eq('ai_revision',conv.ai_revision)
        return
      }
    }

    const { text, handoff, usage } = await generateReply({
      config,
      systemPrompt,
      messages,
    })

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    const creditsCharged = creditReservationId
      ? calculateAiCredits({
          promptTokens: usage?.promptTokens ?? 0,
          completionTokens: usage?.completionTokens ?? 0,
          inputCreditsPerMillion: config.inputCreditsPerMillion ?? 0,
          outputCreditsPerMillion: config.outputCreditsPerMillion ?? 0,
        }) || estimateAiCreditReserve({
          systemPrompt,
          messages,
          inputCreditsPerMillion: config.inputCreditsPerMillion ?? 0,
          outputCreditsPerMillion: config.outputCreditsPerMillion ?? 0,
        })
      : 0
    if (creditReservationId) {
      const settled = await settleAiCredits(db, {
        reservationId: creditReservationId,
        accountId,
        credits: creditsCharged,
        reason: 'auto_reply',
      })
      if (!settled) {
        await releaseAiCredits(db, creditReservationId)
        creditReservationId = null
        const update: Record<string, unknown> = {
          ai_autoreply_disabled: true,
          ai_handoff_summary: 'AI auto-reply paused because the available credit balance could not cover this reply. Add credits or assign a human agent.',
        }
        if (config.handoffAgentId && !conv.assigned_agent_id) update.assigned_agent_id = config.handoffAgentId
        await db.from('conversations').update(update).eq('id', conversationId).eq('ai_revision',conv.ai_revision)
        return
      }
      creditReservationId = null
    }

    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
      keySource: config.keySource ?? 'byok',
      creditsCharged,
    })

    if (handoff || !text) {
      // The model can't (or shouldn't) answer — stop auto-replying on
      // this thread and hand it to a human. We (a) pause the bot here
      // (sticky until re-enabled), (b) route the conversation to the
      // configured handoff agent — null leaves it in the shared queue —
      // and (c) leave a short internal note so whoever picks it up has
      // context. Assigning fires the `on_conversation_assigned` trigger,
      // which notifies the agent.
      const summary = buildHandoffSummary({
        messages,
        replyCount: conv.ai_reply_count ?? 0,
      })
      const update: Record<string, unknown> = {
        ai_autoreply_disabled: true,
        ai_handoff_summary: summary,
      }
      // Only set the assignee when a target is configured AND the thread
      // isn't already owned — never stomp an existing human assignment.
      if (config.handoffAgentId && !conv.assigned_agent_id) {
        update.assigned_agent_id = config.handoffAgentId
      }
      await db.from('conversations').update(update).eq('id', conversationId).eq('ai_revision',conv.ai_revision)
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_routed_ai_reply',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
        expected_revision: conv.ai_revision,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_routed_ai_reply` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_routed_ai_reply failed:', claimErr)
      return
    }
    if (claimed !== true) return
    // A takeover, reassignment or resolution while the model ran invalidates this draft.
    const {data: latest,error: changed}=await db.from('conversations')
      .select('status,assigned_agent_id,ai_autoreply_disabled,ai_revision')
      .eq('id',conversationId).maybeSingle()
    if (changed || !latest || latest.status==='closed' || latest.assigned_agent_id ||
        latest.ai_autoreply_disabled || latest.ai_revision!==conv.ai_revision) return

    if (channel === 'instagram') {
      await sendInstagramText(
        accountId,
        conversationId,
        text,
        configOwnerUserId,
        { aiGenerated: true, ...(test ? { testTarget: { recipient: test.phone, sender: test.sender } } : {}) },
      )
    } else if (channel === 'messenger') {
      await sendMessengerText(accountId, conversationId, text, configOwnerUserId, { aiGenerated: true, ...(test ? { testTarget: { recipient: test.phone, sender: test.sender } } : {}) })
    } else {
      await engineSendText({
        accountId,
        userId: configOwnerUserId,
        conversationId,
        contactId,
        text,
        aiGenerated: true,
        ...(test ? { testTarget: { phone: test.phone, sender: test.sender } } : {}),
      })
    }
  } catch (err) {
    if (creditReservationId) await releaseAiCredits(supabaseAdmin(), creditReservationId)
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}
