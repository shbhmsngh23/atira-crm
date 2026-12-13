import type { SupabaseClient } from '@/lib/backend/db-types'
import { decrypt } from '@/lib/whatsapp/encryption'
import type { AiAgentTool, AiConfig, AiProvider } from './types'

interface AiConfigRow {
  provider: AiProvider
  model: string
  api_key: string
  system_prompt: string | null
  is_active: boolean
  auto_reply_enabled: boolean
  auto_reply_max_per_conversation: number
  handoff_agent_id: string | null
  embeddings_api_key: string | null
}

const CONFIG_COLUMNS =
  'provider, model, api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, embeddings_api_key'

/**
 * Load and decrypt the account's AI config for *use* (draft or
 * auto-reply). Returns `null` when there's no row or the master switch
 * (`is_active`) is off — both mean "AI is not available", which callers
 * treat identically. Throws only if the stored key can't be decrypted
 * (mismatched `ENCRYPTION_KEY`), so that distinct failure surfaces
 * rather than looking like "not configured".
 *
 * Works with any client: pass the RLS-scoped SSR client from a
 * dashboard route, or the service-role admin client from the webhook.
 */
export async function loadAiConfig(
  db: SupabaseClient,
  accountId: string,
  opts: { requireActive?: boolean } = {},
): Promise<AiConfig | null> {
  const { requireActive = true } = opts
  const { data, error } = await db
    .from('ai_configs')
    .select(CONFIG_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const row = data as AiConfigRow
  // The Playground passes requireActive:false so an admin can test the
  // agent before flipping the master switch on.
  if (requireActive && !row.is_active) return null
  // Defensive: the column is NOT NULL, but a partial write / manual DB
  // edit could leave it empty. Treat a missing key as "not configured"
  // rather than letting decrypt() throw on null.
  if (!row.api_key) return null

  // The embeddings key is optional and independent of the chat key —
  // a corrupt/undecryptable one should downgrade to lexical KB, not
  // take down draft/auto-reply, so decrypt failures are swallowed here.
  let embeddingsApiKey: string | null = null
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key)
    } catch {
      // Not silent — a rotated/mismatched ENCRYPTION_KEY here means
      // semantic search quietly stops working, so leave a breadcrumb.
      console.error(
        `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; semantic search is disabled until it is re-entered.`,
      )
      embeddingsApiKey = null
    }
  }

  return {
    provider: row.provider,
    model: row.model,
    apiKey: decrypt(row.api_key),
    systemPrompt: row.system_prompt,
    isActive: row.is_active,
    autoReplyEnabled: row.auto_reply_enabled,
    autoReplyMaxPerConversation: row.auto_reply_max_per_conversation,
    handoffAgentId: row.handoff_agent_id,
    embeddingsApiKey,
  }
}

/**
 * Pick exactly one enabled reply agent for an inbound channel. Higher
 * priority wins; ties use creation order. This makes multi-agent routing
 * deterministic and prevents two bots from answering the same inbound.
 * The legacy single-agent row is used only when the new table is not yet
 * available (for a rolling deployment before migration 051 completes).
 */
export async function loadAiAgentForChannel(
  db: SupabaseClient,
  accountId: string,
  channel: 'whatsapp' | 'instagram' | 'messenger',
): Promise<AiConfig | null> {
  const { data, error } = await db
    .from('ai_agents')
    .select(
      'id, name, provider, model, api_key, embeddings_api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, tools, key_source',
    )
    .eq('account_id', accountId)
    .eq('is_active', true)
    .eq('auto_reply_enabled', true)
    .contains('channels', [channel])
    .order('priority', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('[ai config] multi-agent lookup failed:', error)
    return loadAiConfig(db, accountId)
  }
  if (!data) return null

  let apiKey: string
  let inputCreditsPerMillion = 0
  let outputCreditsPerMillion = 0
  if (data.key_source === 'platform') {
    const { data: modelConfig, error: modelError } = await db
      .from('ai_platform_models')
      .select('api_key, is_enabled, input_credits_per_million, output_credits_per_million')
      .eq('provider', data.provider)
      .eq('model', data.model)
      .maybeSingle()
    if (modelError || !modelConfig?.is_enabled || !modelConfig.api_key) return null
    apiKey = decrypt(modelConfig.api_key)
    inputCreditsPerMillion = modelConfig.input_credits_per_million
    outputCreditsPerMillion = modelConfig.output_credits_per_million
  } else {
    if (!data.api_key) return null
    apiKey = decrypt(data.api_key)
  }

  let embeddingsApiKey: string | null = null
  if (data.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(data.embeddings_api_key)
    } catch {
      console.error(`[ai config] embeddings key for agent ${data.id} could not be decrypted — semantic search is disabled.`)
    }
  }

  return {
    provider: data.provider,
    model: data.model,
    apiKey,
    systemPrompt: data.system_prompt,
    isActive: data.is_active,
    autoReplyEnabled: data.auto_reply_enabled,
    autoReplyMaxPerConversation: data.auto_reply_max_per_conversation,
    handoffAgentId: data.handoff_agent_id,
    embeddingsApiKey,
    agentId: data.id,
    agentName: data.name,
    tools: Array.isArray(data.tools) ? data.tools as AiAgentTool[] : ['knowledge_search', 'human_handoff'],
    keySource: data.key_source === 'platform' ? 'platform' : 'byok',
    inputCreditsPerMillion,
    outputCreditsPerMillion,
  }
}

/**
 * Load + decrypt just the embeddings key, independent of `is_active`.
 * Used by the knowledge-base ingest routes so the KB gets embedded (and
 * semantic search works) whenever an embeddings key is present, even if
 * the assistant's master switch is currently off.
 *
 * Returns `{ key, corrupt }`: `key` is null when there's no key OR it
 * can't be decrypted; `corrupt` distinguishes those cases so callers can
 * warn ("a key is set but unusable") rather than silently indexing
 * lexical-only and reporting success.
 */
export async function loadEmbeddingsKey(
  db: SupabaseClient,
  accountId: string,
): Promise<{ key: string | null; corrupt: boolean }> {
  const { data, error } = await db
    .from('ai_configs')
    .select('embeddings_api_key')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error || !data?.embeddings_api_key) return { key: null, corrupt: false }
  try {
    return { key: decrypt(data.embeddings_api_key), corrupt: false }
  } catch {
    console.error(
      `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY.`,
    )
    return { key: null, corrupt: true }
  }
}
