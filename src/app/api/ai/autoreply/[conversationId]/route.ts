import { NextRequest } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireFeature } from '@/lib/billing/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { isAllowedAppOrigin } from '@/lib/backend/origin';
import { loadAiAgentForChannel } from '@/lib/ai/config';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { transition } from '@/lib/ai/reply-mode';

type Params = { params: Promise<{ conversationId: string }> };
const columns =
  'channel,status,assigned_agent_id,ai_revision,ai_resume_at,ai_autoreply_disabled,ai_handoff_summary';
async function handle(
  request: NextRequest,
  { params }: Params,
  write: boolean
) {
  try {
    if (write && !isAllowedAppOrigin(request))
      return Response.json({ error: 'Invalid origin' }, { status: 403 });
    const ctx = await requireRole('agent');
    const { supabase, accountId, userId } = ctx;
    const { conversationId: id } = await params;
    const { data: row, error } = await supabase
      .from('conversations')
      .select(columns)
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!row)
      return Response.json(
        { error: 'Conversation not found' },
        { status: 404 }
      );
    const agent = async () => {
      await requireFeature(ctx, 'ai');
      const config = await loadAiAgentForChannel(
        supabaseAdmin(),
        accountId,
        row.channel
      );
      return config?.autoReplyEnabled && config.isActive
        ? config.agentName || 'Assistant'
        : null;
    };
    if (!write) {
      const { data: history, error: err } = await supabase
        .from('reply_history')
        .select('mode,actor_id,assigned_to,created_at,resume_at')
        .eq('account_id', accountId)
        .eq('conversation_id', id)
        .order('id', { ascending: false })
        .limit(25);
      if (err) throw err;
      return Response.json(
        { row, history, agent: await agent().catch(() => null) },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    const limit = await checkRateLimit(
      'ai-takeover:' + userId,
      RATE_LIMITS.send
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => null);
    const action =
      body?.action ??
      (body?.paused === true
        ? body.assign_to_me
          ? 'human'
          : 'queue'
        : body?.paused === false
          ? 'ai'
          : '');
    const minutes = body?.minutes ?? 0;
    const patch = transition(action, minutes, userId, Date.now());
    if (!patch)
      return Response.json(
        { error: 'Invalid reply mode or duration' },
        { status: 400 }
      );
    const conflict = () =>
      Response.json(
        {
          error:
            'Another teammate changed the conversation. Check its latest state.',
        },
        { status: 409 }
      );
    if (body.action && body.revision !== row.ai_revision) return conflict();
    if ((action === 'ai' || minutes) && !(await agent()))
      return Response.json(
        { error: 'Enable an AI agent for this channel first.' },
        { status: 409 }
      );
    const { data: updated, error: failure } = await supabase
      .from('conversations')
      .update(patch)
      .eq('account_id', accountId)
      .eq('id', id)
      .eq('ai_revision', row.ai_revision)
      .select(columns)
      .maybeSingle();
    if (failure) throw failure;
    if (!updated) return conflict();
    return Response.json({
      success: true,
      row: updated,
      paused: updated.ai_autoreply_disabled,
    });
  } catch (e) {
    return toErrorResponse(e);
  }
}
export const GET = (r: NextRequest, p: Params) => handle(r, p, false);
export const POST = (r: NextRequest, p: Params) => handle(r, p, true);
