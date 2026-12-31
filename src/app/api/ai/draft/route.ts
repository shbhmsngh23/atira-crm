import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireFeature } from '@/lib/billing/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  calculateAiCredits,
  estimateAiCreditReserve,
  releaseAiCredits,
  reserveAiCredits,
  settleAiCredits,
} from '@/lib/ai/credits';
import { loadAiConfig, loadAiAgentForChannel } from '@/lib/ai/config';
import { buildConversationContext } from '@/lib/ai/context';
import { retrieveKnowledge } from '@/lib/ai/knowledge';
import { generateReply } from '@/lib/ai/generate';
import { buildSystemPrompt } from '@/lib/ai/defaults';
import { latestUserMessage } from '@/lib/ai/query';
import { logAiUsage } from '@/lib/ai/usage';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { privateResponse } from '@/lib/backend/response-privacy';
import { editorInput, summaryPrompt } from '@/lib/ai/editor';
import { translationInput } from '@/lib/ai/translation';
import { AiError } from '@/lib/ai/types';

/**
 * POST /api/ai/draft  (agent+)
 *
 * Body: { conversation_id }
 * Returns: { draft } — a suggested reply for the agent to edit + send.
 *
 * Returns editable text only. Platform-key drafts consume workspace AI credits.
 */
async function handleDraft(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    await requireFeature({ supabase, accountId }, 'ai');

    const userLimit = await checkRateLimit(
      `ai-draft:${userId}`,
      RATE_LIMITS.aiDraft
    );
    if (!userLimit.success) return rateLimitResponse(userLimit);
    // Also cap the whole team's draws on the shared BYO provider key.
    const accountLimit = await checkRateLimit(
      `ai-draft-acct:${accountId}`,
      RATE_LIMITS.aiDraftAccount
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    const body = await request.json().catch(() => null);
    const conversationId =
      body && typeof body.conversation_id === 'string'
        ? body.conversation_id
        : '';
    if (!conversationId) {
      return NextResponse.json(
        { error: 'conversation_id is required' },
        { status: 400 }
      );
    }

    // RLS scopes the SSR client to the caller's account, so a missing
    // row means "not yours / not found" either way.
    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id,channel,status')
      .eq('account_id', accountId)
      .eq('id', conversationId)
      .maybeSingle();
    if (convErr) {
      console.error('[ai/draft] conversation lookup error:', convErr);
      return NextResponse.json(
        { error: 'Failed to load conversation' },
        { status: 500 }
      );
    }
    if (!conversation) {
      return NextResponse.json(
        { error: 'Conversation not found' },
        { status: 404 }
      );
    }

    if (conversation.status === 'closed')
      return NextResponse.json(
        { error: 'Reopen this conversation first.' },
        { status: 409 }
      );
    const summary = body.action === 'summary';
    const edit = editorInput(body.action,body.text);
    if (body.action !== undefined && (body.language !== undefined || (!summary && !edit)))
      return NextResponse.json({error:'Choose a valid action and enter up to 1,500 characters.'},{status:400});
    const translation = edit ?? translationInput(body.language, body.text);
    if (body.language !== undefined && !translation)
      return NextResponse.json(
        {
          error:
            'Choose a supported language and enter up to 1,500 characters.',
        },
        { status: 400 }
      );
    const { data: lastInbound, error: lookupError } = await supabase
      .from('messages')
      .select('created_at')
      .eq('conversation_id', conversationId)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lookupError) throw lookupError;
    const age = Date.now() - Date.parse(lastInbound?.created_at || '');
    if (!(age >= 0 && age < 86400000))
      return NextResponse.json(
        { error: 'AI assistance requires a customer message within 24 hours.' },
        { status: 409 }
      );
    const admin = supabaseAdmin();
    const config = await loadAiAgentForChannel(
      admin,
      accountId,
      conversation.channel
    )
      .then((agent) => agent ?? loadAiConfig(supabase, accountId))
      .catch((err) => {
        // Decrypt failure — surface distinctly from "not configured".
        console.error('[ai/draft] loadAiConfig error:', err);
        throw new AiError('Stored API key could not be decrypted.', {
          code: 'key_decrypt_failed',
          status: 400,
        });
      });
    if (!config) {
      return NextResponse.json(
        {
          error:
            'AI assistant is not set up. Enable it in Settings → AI Assistant.',
          code: 'ai_not_configured',
        },
        { status: 400 }
      );
    }

    const messages =
      translation?.messages ??
      (await buildConversationContext(supabase, conversationId));
    // Nothing to draft from — a brand-new thread with no customer text
    // would otherwise produce a nonsensical reply-to-nothing.
    if (messages.length === 0) {
      return NextResponse.json(
        {
          error: 'No messages to draft from yet.',
          code: 'no_messages',
        },
        { status: 400 }
      );
    }

    // Ground the draft in the account's knowledge base (best-effort —
    // returns [] when there's no KB or retrieval fails).
    const knowledge =
      summary || translation ||
      (config.tools && !config.tools.includes('knowledge_search'))
        ? []
        : await retrieveKnowledge(
            supabase,
            accountId,
            config,
            latestUserMessage(messages)
          );

    const systemPrompt =
      summary ? summaryPrompt : translation?.systemPrompt ??
      buildSystemPrompt({
        userPrompt: config.systemPrompt,
        mode: 'draft',
        channel: conversation.channel,
        knowledge,
      });

    const rates = {
      inputCreditsPerMillion: config.inputCreditsPerMillion ?? 0,
      outputCreditsPerMillion: config.outputCreditsPerMillion ?? 0,
    };
    const estimate = estimateAiCreditReserve({
      systemPrompt,
      messages,
      ...rates,
    });
    const shared = config.keySource === 'platform';
    let reservation = shared
      ? await reserveAiCredits(admin, accountId, estimate)
      : null;
    if (shared && !reservation)
      return NextResponse.json(
        { error: 'Insufficient AI credits.' },
        { status: 402 }
      );
    try {
      const { text, usage } = await generateReply({
        config,
        systemPrompt,
        messages,
      });
      const creditsCharged = shared
        ? calculateAiCredits({
            promptTokens: usage?.promptTokens ?? 0,
            completionTokens: usage?.completionTokens ?? 0,
            ...rates,
          }) || estimate
        : 0;
      if (reservation) {
        if (
          !(await settleAiCredits(admin, {
            reservationId: reservation,
            accountId,
            credits: creditsCharged,
            reason: 'draft',
          }))
        )
          return NextResponse.json(
            { error: 'Insufficient AI credits.' },
            { status: 402 }
          );
        reservation = null;
      }
      await logAiUsage(admin, {
        accountId,
        conversationId,
        mode: 'draft',
        provider: config.provider,
        model: config.model,
        usage,
        keySource: config.keySource ?? 'byok',
        creditsCharged,
      });
      if (!text)
        return NextResponse.json(
          { error: 'A human response is needed.' },
          { status: 422 }
        );
      return NextResponse.json({ draft: text });
    } finally {
      if (reservation) await releaseAiCredits(admin, reservation);
    }
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return toErrorResponse(err);
  }
}

export const POST = privateResponse(handleDraft);
