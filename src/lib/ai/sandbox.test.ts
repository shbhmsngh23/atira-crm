import { expect, it, vi } from 'vitest'
import { sandboxDigest, sandboxReply } from './sandbox'
import type { SupabaseClient } from '@/lib/backend/db-types'
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'test-key' }))

const phone = '15550102030'
const phrase = 'Atira abcdef12 What time do you open?'
function fixture() {
  const calls = vi.fn((table: string) => ({
    select() { return this }, eq() { return this }, gt() { return this }, order() { return this }, limit() { return this },
    maybeSingle: async () => ({ data: table === 'admin_audit_log' ? {
      details: { sender: 'test', conversationId: 'thread', digest: sandboxDigest('demo', phone, 'abcdef12'), provider: 'openai', model: 'test' },
    } : { api_key: 'encrypted', input_credits_per_million: 10, output_credits_per_million: 30 } }),
  }))
  return { db: { from: calls } as unknown as SupabaseClient, calls }
}
it('requires the matching workspace, test phone and code before loading provider data', async () => {
  const { db, calls } = fixture()
  expect(await sandboxReply(db, 'other', phone, phrase)).toBeNull()
  expect(await sandboxReply(db, 'demo', '15550102031', phrase)).toBeNull()
  expect(await sandboxReply(db, 'demo', phone, phrase.replace('12', '34'))).toBeNull()
  expect(await sandboxReply(db, 'demo', phone, phrase + ' extra')).toBeNull()
  expect(calls).not.toHaveBeenCalledWith('ai_platform_models')
})
it('allows one metered test reply without CRM tools', async () => {
  const { db } = fixture()
  expect(await sandboxReply(db, 'demo', phone, phrase)).toMatchObject({
    sender: 'test', phone, config: { keySource: 'platform', tools: [], autoReplyMaxPerConversation: 1 },
  })
})

it('binds a social test to the receiving business and original thread', async () => {
  const { db, calls } = fixture()
  const social = { channel: 'instagram' as const, conversationId: 'thread', sender: 'test' }
  expect(await sandboxReply(db, 'demo', phone, phrase, { ...social, sender: 'other' })).toBeNull()
  expect(await sandboxReply(db, 'demo', phone, phrase, { ...social, conversationId: 'other' })).toBeNull()
  expect(calls).not.toHaveBeenCalledWith('ai_platform_models')
  expect(await sandboxReply(db, 'demo', phone, phrase, social)).toMatchObject({ sender: 'test', phone })
})
