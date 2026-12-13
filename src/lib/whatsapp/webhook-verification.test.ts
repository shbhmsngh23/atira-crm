import { afterEach, describe, expect, it, vi } from 'vitest'
import { verifyMetaWebhookChallenge } from './webhook-verification'

describe('verifyMetaWebhookChallenge', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('accepts the configured app-level token', () => {
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'long-random-token')
    expect(verifyMetaWebhookChallenge('long-random-token')).toBe(true)
  })

  it('fails closed when the env or candidate is missing or mismatched', () => {
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '')
    expect(verifyMetaWebhookChallenge('token')).toBe(false)
    vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'expected')
    expect(verifyMetaWebhookChallenge(null)).toBe(false)
    expect(verifyMetaWebhookChallenge('wrong')).toBe(false)
  })
})
