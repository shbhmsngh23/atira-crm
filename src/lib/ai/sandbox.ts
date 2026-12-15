import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@/lib/backend/db-types'
import { decrypt } from '@/lib/whatsapp/encryption'
import type { AiConfig } from './types'

export const sandboxAction = 'whatsapp_ai_test'
export const sandboxDigest = (account: string, phone: string, code: string) =>
  createHash('sha256').update([account, phone, code].join('|')).digest('hex')

export async function sandboxReply(db: SupabaseClient, account: string, phone: string, text: string, social?: { channel: 'instagram' | 'messenger'; conversationId: string; sender: string }) {
  const match = /^Atira ([0-9a-f]{8}) What time do you open[?]$/i.exec(text.trim())
  if (!match || !(social ? /^[1-9]\d{6,29}$/ : /^[1-9]\d{6,14}$/).test(phone)) return null
  const { data } = await db.from('admin_audit_log').select('details')
    .eq('account_id', account).eq('action', social ? social.channel + '_ai_test' : sandboxAction)
    .gt('created_at', new Date(Date.now() - 15 * 60000).toISOString())
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  const grant = data?.details
  if (!grant?.sender || grant.digest !== sandboxDigest(account, phone, match[1].toLowerCase())) return null
  if (social && (grant.sender !== social.sender || grant.conversationId !== social.conversationId)) return null
  const { data: model } = await db.from('ai_platform_models')
    .select('api_key, input_credits_per_million, output_credits_per_million')
    .eq('is_enabled', true).eq('provider', grant.provider).eq('model', grant.model).maybeSingle()
  if (!model?.api_key) return null
  const config: AiConfig = {
    provider: grant.provider, model: grant.model, apiKey: decrypt(model.api_key),
    systemPrompt: 'This is a test store. We open daily at 10 AM. Answer in one brief sentence.',
    isActive: true, autoReplyEnabled: true, autoReplyMaxPerConversation: 1, handoffAgentId: null,
    embeddingsApiKey: null, keySource: 'platform', tools: [],
    inputCreditsPerMillion: Number(model.input_credits_per_million),
    outputCreditsPerMillion: Number(model.output_credits_per_million),
  }
  return { config, sender: String(grant.sender), phone }
}
