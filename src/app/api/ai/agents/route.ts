import { privateResponse } from '@/lib/backend/response-privacy'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { requireFeature } from '@/lib/billing/server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import { AiError, type AiAgentTool, type AiProvider } from '@/lib/ai/types'

const ALLOWED_TOOLS = new Set<AiAgentTool>([
  'knowledge_search',
  'contact_profile',
  'human_handoff',
])

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

function parseChannels(value: unknown): ('whatsapp' | 'instagram' | 'messenger')[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const channels = [...new Set(value)]
  return channels.every((channel) => channel === 'whatsapp' || channel === 'instagram' || channel === 'messenger')
    ? channels
    : null
}

function parseTools(value: unknown): AiAgentTool[] | null {
  if (!Array.isArray(value)) return null
  const tools = [...new Set(value)]
  return tools.every((tool) => typeof tool === 'string' && ALLOWED_TOOLS.has(tool as AiAgentTool))
    ? tools as AiAgentTool[]
    : null
}

/** List agents without ever returning their encrypted provider credentials. */
async function handleGET() {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const [{ data, error }, { data: models, error: modelsError }, { data: wallet }] = await Promise.all([
      supabase
      .from('ai_agents')
      .select('id, name, description, provider, model, key_source, embeddings_api_key, system_prompt, channels, tools, priority, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, created_at, updated_at, api_key')
      .eq('account_id', accountId)
      .order('priority', { ascending: false })
      .order('created_at', { ascending: true }),
      supabase.from('ai_platform_models').select('provider, model, input_credits_per_million, output_credits_per_million').eq('is_enabled', true),
      supabase.from('ai_credit_balances').select('balance_credits, reserved_credits').eq('account_id', accountId).maybeSingle(),
    ])
    if (error) throw error
    if (modelsError) throw modelsError
    return NextResponse.json({
      agents: (data ?? []).map(({ api_key, embeddings_api_key, ...agent }) => ({
        ...agent,
        has_key: Boolean(api_key),
        has_embeddings_key: Boolean(embeddings_api_key),
      })),
      models: models ?? [],
      credits: wallet ?? { balance_credits: 0, reserved_credits: 0 },
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}

/** Create an agent with a validated provider key and explicit channel/tool scope. */
async function handlePOST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ai')
    const limit = await checkRateLimit(`ai-agents:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 80) return bad('Agent name is required and must be 80 characters or fewer')
    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'gemini') return bad('Choose OpenAI, Claude, or Gemini')
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) return bad('Model is required')
    const apiKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    const keySource = body.key_source === 'platform' ? 'platform' : 'byok'
    if (keySource === 'byok' && !apiKey) return bad('Provider API key is required')
    if (keySource === 'platform') {
      const { data: modelOption } = await supabase.from('ai_platform_models')
        .select('provider, model').eq('provider', provider).eq('model', model).eq('is_enabled', true).maybeSingle()
      if (!modelOption) return bad('That Atira AI model is not available. Choose an enabled model or use your own API key.')
    }
    const channels = parseChannels(body.channels)
    if (!channels) return bad('Choose at least one supported reply channel')
    const tools = parseTools(body.tools)
    if (!tools) return bad('One or more selected agent tools are not supported')

    const maxRepliesRaw = Number(body.auto_reply_max_per_conversation)
    const maxReplies = Number.isFinite(maxRepliesRaw)
      ? Math.min(20, Math.max(1, Math.floor(maxRepliesRaw)))
      : 3
    const priorityRaw = Number(body.priority)
    const priority = Number.isFinite(priorityRaw)
      ? Math.min(1000, Math.max(0, Math.floor(priorityRaw)))
      : 100
    const systemPrompt = typeof body.system_prompt === 'string' ? body.system_prompt.trim().slice(0, 12000) || null : null
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 300) || null : null
    const handoffAgentId = typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
    if (handoffAgentId) {
      const { data: member } = await supabase.from('profiles').select('user_id')
        .eq('account_id', accountId).eq('user_id', handoffAgentId).maybeSingle()
      if (!member) return bad('Handoff target must be a member of this workspace')
    }

    try {
      if (keySource === 'byok') await validateAiCredentials({
        provider, model, apiKey, systemPrompt,
        isActive: false, autoReplyEnabled: false,
        autoReplyMaxPerConversation: maxReplies,
        handoffAgentId: handoffAgentId || null,
        embeddingsApiKey: null,
      })
    } catch (error) {
      if (error instanceof AiError) return bad(error.message)
      return bad('Could not validate the provider API key')
    }

    const rawEmbeddingsKey = typeof body.embeddings_api_key === 'string' ? body.embeddings_api_key.trim() : ''
    if (rawEmbeddingsKey) {
      try { await embedTexts(rawEmbeddingsKey, ['ping']) }
      catch (error) {
        if (error instanceof AiError) return bad(`Embeddings key: ${error.message}`)
        return bad('Could not validate the embeddings key')
      }
    }

    const { count, error: countError } = await supabase.from('ai_agents')
      .select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if (countError) throw countError
    if ((count ?? 0) >= 20) return bad('A workspace can have up to 20 AI agents')

    const { data, error } = await supabase.from('ai_agents').insert({
      account_id: accountId,
      created_by: userId,
      name,
      description,
      provider,
      model,
      key_source: keySource,
      api_key: keySource === 'byok' ? encrypt(apiKey) : null,
      embeddings_api_key: rawEmbeddingsKey ? encrypt(rawEmbeddingsKey) : null,
      system_prompt: systemPrompt,
      channels,
      tools,
      priority,
      is_active: body.is_active === true,
      auto_reply_enabled: body.auto_reply_enabled === true,
      auto_reply_max_per_conversation: maxReplies,
      handoff_agent_id: handoffAgentId || null,
    }).select('id, name, description, provider, model, channels, tools, priority, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, created_at').single()
    if (error) throw error
    return NextResponse.json({ agent: data }, { status: 201 })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export const GET = privateResponse(handleGET)

export const POST = privateResponse(handlePOST)
