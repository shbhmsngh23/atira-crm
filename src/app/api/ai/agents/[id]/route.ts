import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { requireFeature } from '@/lib/billing/server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import { AiError, type AiAgentTool, type AiProvider } from '@/lib/ai/types'

const ALLOWED_TOOLS = new Set<AiAgentTool>(['knowledge_search', 'contact_profile', 'human_handoff'])
function bad(message: string) { return NextResponse.json({ error: message }, { status: 400 }) }

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ai')
    const limit = await checkRateLimit(`ai-agents:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await context.params
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')
    const { data: existing, error: loadError } = await supabase.from('ai_agents')
      .select('id, name, description, provider, model, key_source, api_key, embeddings_api_key, system_prompt, channels, tools, priority, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id')
      .eq('id', id).eq('account_id', accountId).maybeSingle()
    if (loadError) throw loadError
    if (!existing) return NextResponse.json({ error: 'AI agent not found' }, { status: 404 })

    const updates: Record<string, unknown> = {}
    const stringField = (key: string, max: number, nullable = false) => {
      if (!(key in body)) return
      const value = typeof body[key] === 'string' ? body[key].trim() : ''
      if (!value && nullable) updates[key === 'system_prompt' ? key : key] = null
      else if (!value || value.length > max) throw new Error(`${key} is required and must be ${max} characters or fewer`)
      else updates[key] = value
    }
    try {
      stringField('name', 80)
      stringField('description', 300, true)
      stringField('system_prompt', 12000, true)
      if ('provider' in body && !['openai', 'anthropic', 'gemini'].includes(body.provider)) throw new Error('Choose OpenAI, Claude, or Gemini')
      if ('model' in body && (typeof body.model !== 'string' || !body.model.trim() || body.model.trim().length > 120)) throw new Error('Model is required and must be 120 characters or fewer')
      if ('model' in body) updates.model = body.model.trim()
      if ('provider' in body) updates.provider = body.provider
      if ('key_source' in body) {
        if (body.key_source !== 'byok' && body.key_source !== 'platform') throw new Error('Choose customer API key or Atira AI credits')
        updates.key_source = body.key_source
      }
      if ('channels' in body) {
        const channels = Array.isArray(body.channels) ? [...new Set(body.channels)] : []
        if (!channels.length || channels.some((v) => v !== 'whatsapp' && v !== 'instagram' && v !== 'messenger')) throw new Error('Choose at least one supported channel')
        updates.channels = channels
      }
      if ('tools' in body) {
        const tools = Array.isArray(body.tools) ? [...new Set(body.tools)] : []
        if (tools.some((v) => typeof v !== 'string' || !ALLOWED_TOOLS.has(v as AiAgentTool))) throw new Error('One or more selected tools are not supported')
        updates.tools = tools
      }
      if ('priority' in body) {
        const priority = Number(body.priority)
        if (!Number.isFinite(priority)) throw new Error('Priority must be a number')
        updates.priority = Math.min(1000, Math.max(0, Math.floor(priority)))
      }
      if ('auto_reply_max_per_conversation' in body) {
        const max = Number(body.auto_reply_max_per_conversation)
        if (!Number.isFinite(max)) throw new Error('Reply cap must be a number')
        updates.auto_reply_max_per_conversation = Math.min(20, Math.max(1, Math.floor(max)))
      }
      for (const key of ['is_active', 'auto_reply_enabled']) {
        if (key in body) updates[key] = body[key] === true
      }
      if ('handoff_agent_id' in body) {
        const target = typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
        if (target) {
          const { data: member } = await supabase.from('profiles').select('user_id')
            .eq('account_id', accountId).eq('user_id', target).maybeSingle()
          if (!member) throw new Error('Handoff target must be a member of this workspace')
        }
        updates.handoff_agent_id = target || null
      }
    } catch (error) {
      return bad(error instanceof Error ? error.message : 'Invalid agent settings')
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    const provider = (updates.provider ?? existing.provider) as AiProvider
    const model = (updates.model ?? existing.model) as string
    const prompt = (updates.system_prompt ?? existing.system_prompt) as string | null
    const keySource = (updates.key_source ?? existing.key_source) as 'byok' | 'platform'
    if (keySource === 'platform') {
      const { data: modelOption } = await supabase.from('ai_platform_models').select('provider, model')
        .eq('provider', provider).eq('model', model).eq('is_enabled', true).maybeSingle()
      if (!modelOption) return bad('That Atira AI model is not available. Choose an enabled model or use your own API key.')
      if (existing.key_source !== 'platform') updates.api_key = null
    } else if (rawKey || provider !== existing.provider || model !== existing.model || existing.key_source !== 'byok') {
      let key = rawKey
      if (!key) {
        if (!existing.api_key || provider !== existing.provider) return bad('Enter an API key when switching to your own provider key')
        try { key = decrypt(existing.api_key) }
        catch { return bad('Stored API key could not be decrypted; enter it again') }
      }
      try {
        await validateAiCredentials({
          provider, model, apiKey: key, systemPrompt: prompt,
          isActive: false, autoReplyEnabled: false,
          autoReplyMaxPerConversation: existing.auto_reply_max_per_conversation,
          handoffAgentId: existing.handoff_agent_id, embeddingsApiKey: null,
        })
      } catch (error) {
        if (error instanceof AiError) return bad(error.message)
        return bad('Could not validate the provider API key')
      }
      if (rawKey) updates.api_key = encrypt(rawKey)
    }

    const rawEmbeddingsKey = typeof body.embeddings_api_key === 'string' ? body.embeddings_api_key.trim() : ''
    if (body.embeddings_api_key === null) updates.embeddings_api_key = null
    else if (rawEmbeddingsKey) {
      try { await embedTexts(rawEmbeddingsKey, ['ping']) }
      catch (error) {
        if (error instanceof AiError) return bad(`Embeddings key: ${error.message}`)
        return bad('Could not validate the embeddings key')
      }
      updates.embeddings_api_key = encrypt(rawEmbeddingsKey)
    }

    if (!Object.keys(updates).length) return NextResponse.json({ success: true })
    const { data, error } = await supabase.from('ai_agents').update(updates)
      .eq('id', id).eq('account_id', accountId)
      .select('id, name, description, provider, model, key_source, channels, tools, priority, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, updated_at').single()
    if (error) throw error
    return NextResponse.json({ agent: data })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`ai-agents:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await context.params
    const { error } = await supabase.from('ai_agents').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
