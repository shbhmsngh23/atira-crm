import type { SupabaseClient } from '@/lib/backend/db-types'

const CREDITS_PER_MILLION = 1_000_000
const MAX_OUTPUT_TOKENS = 1024

export function estimateAiCreditReserve(input: {
  systemPrompt: string
  messages: { content: string }[]
  inputCreditsPerMillion: number
  outputCreditsPerMillion: number
}): number {
  // Character count is intentionally used as a conservative token estimate
  // (many common tokens use multiple characters) and doubled to account for
  // scripts/Unicode with higher token density. Actual provider usage settles
  // the reservation after the response.
  const chars = input.systemPrompt.length + input.messages.reduce((sum, message) => sum + message.content.length, 0)
  const estimatedInputTokens = Math.max(1, chars * 2)
  const raw = (estimatedInputTokens * input.inputCreditsPerMillion + MAX_OUTPUT_TOKENS * input.outputCreditsPerMillion) / CREDITS_PER_MILLION
  return Math.max(1, Math.ceil(raw))
}

export function calculateAiCredits(input: {
  promptTokens: number
  completionTokens: number
  inputCreditsPerMillion: number
  outputCreditsPerMillion: number
}): number {
  const raw = (input.promptTokens * input.inputCreditsPerMillion + input.completionTokens * input.outputCreditsPerMillion) / CREDITS_PER_MILLION
  return raw <= 0 ? 0 : Math.ceil(raw)
}

export async function reserveAiCredits(db: SupabaseClient, accountId: string, credits: number): Promise<string | null> {
  const { data, error } = await db.rpc('reserve_ai_credits', {
    p_account_id: accountId,
    p_credits: credits,
  })
  if (error) throw error
  return typeof data === 'string' ? data : null
}

export async function settleAiCredits(
  db: SupabaseClient,
  input: { reservationId: string; accountId: string; credits: number; reason: 'auto_reply' | 'draft' },
): Promise<boolean> {
  const { data, error } = await db.rpc('settle_ai_credits', {
    p_reservation_id: input.reservationId,
    p_actual_credits: input.credits,
    p_reason: input.reason,
    p_reference_id: `${input.reason}:${crypto.randomUUID()}`,
  })
  if (error) throw error
  return data === true
}

export async function releaseAiCredits(db: SupabaseClient, reservationId: string): Promise<void> {
  const { error } = await db.rpc('release_ai_credits', { p_reservation_id: reservationId })
  if (error) console.error('[ai credits] reservation release failed:', error)
}
