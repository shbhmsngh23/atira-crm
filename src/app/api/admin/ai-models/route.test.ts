import { it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { AiError } from '@/lib/ai/types'
import { POST } from './route'

const { read, write, validate } = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), validate: vi.fn() }))
vi.mock('@/lib/admin/auth', () => ({ requirePlatformAdmin: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({ toErrorResponse: vi.fn() }))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: () => 'ciphertext' }))
vi.mock('@/lib/ai/validate', () => ({ validateAiCredentials: validate }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({ from: () => ({
    select() { return this }, eq() { return this }, maybeSingle: read, upsert: write,
  }) }),
}))
const row = { input_credits_per_million: 10, output_credits_per_million: 20, is_enabled: false }
function submit() {
  return POST(new NextRequest('https://example.test/api/admin/ai-models', {
    method: 'POST', body: JSON.stringify({ ...row, provider: 'openai', model: 'openrouter:openai/gpt-oss-120b', api_key: 'sk-or-test' }),
  }))
}
beforeEach(() => {
  vi.resetAllMocks()
  read.mockResolvedValueOnce({ data: null })
  write.mockResolvedValue({})
})
it('verifies stored settings and excludes credentials', async () => {
  read.mockResolvedValueOnce({ data: { ...row, api_key: 'ciphertext' } })
  expect(await (await submit()).json()).toEqual({ success: true, verified: true })
  expect(write.mock.calls[0][0].api_key).toBe('ciphertext')
})
it('rejects an unconfirmed write', async () => {
  read.mockResolvedValueOnce({ data: null })
  expect((await submit()).status).toBe(409)
})
it('reports provider billing failures without echoing upstream details', async () => {
  validate.mockRejectedValueOnce(new AiError('OpenRouter API error (402): sensitive detail'))
  const response = await submit()
  expect(response.status).toBe(400)
  const message = await response.text()
  expect(message).toContain('credits')
  expect(message).not.toContain('sensitive')
  expect(write).not.toHaveBeenCalled()
})
