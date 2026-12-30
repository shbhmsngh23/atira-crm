import { afterEach, expect, it, vi } from 'vitest'
import { pilotPhone, pilotWaba } from './envelope'
import { relayQA } from './qa-relay'
import { createAdminClient } from '@/lib/backend/server'
vi.mock('@/lib/backend/server', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: () => 'secret-fixture',
}))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const settings = {
  tester: '15555552934',
  key: 'cd'.repeat(32),
  until: Math.floor(Date.now() / 1000) + 1200,
}
const call = {
  from: settings.tester,
  to: '15556366227',
  id: 'test',
  timestamp: String(Math.floor(Date.now() / 1000)),
  session: { sdp_type: 'offer', sdp: 'v=0' },
  event: 'connect',
}
function batch(from = call.from) {
  return [
    {
      id: pilotWaba,
      changes: [
        {
          field: 'calls',
          value: {
            metadata: {
              phone_number_id: pilotPhone,
              display_phone_number: call.to,
            },
            calls: [{ ...call, from }],
          },
        },
      ],
    },
  ]
}
it('never touches the database when disabled, expired or called by someone else', async () => {
  vi.stubEnv('ATIRA_QA_VOICE', '')
  await relayQA(batch())
  vi.stubEnv('ATIRA_QA_VOICE', JSON.stringify({ ...settings, until: 1 }))
  await relayQA(batch())
  vi.stubEnv('ATIRA_QA_VOICE', JSON.stringify(settings))
  await relayQA(batch('15555555999'))
  expect(createAdminClient).not.toHaveBeenCalled()
})
it('requires the same workspace and encrypts the handoff without redirects', async () => {
  vi.stubEnv('ATIRA_QA_VOICE', JSON.stringify(settings))
  const fetch = vi.fn(
    async (_url: string, _options: RequestInit) =>
      new Response(null, { status: 204 })
  )
  vi.stubGlobal('fetch', fetch)
  const db = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn(),
  }
  vi.mocked(createAdminClient).mockReturnValue(
    db as unknown as ReturnType<typeof createAdminClient>
  )
  const a = { data: { account_id: 'test', access_token: 'fixture' } }
  db.single
    .mockResolvedValueOnce(a)
    .mockResolvedValueOnce({ data: { account_id: 'other' } })
  await expect(relayQA(batch())).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  db.single.mockResolvedValue(a)
  await relayQA(batch())
  expect(fetch).toHaveBeenCalledTimes(1)
  const [url, request] = fetch.mock.calls[0]
  expect(url).toBe(
    'https://agent.atiralabs.com/api/v1/telephony/whatsapp/atira-qa'
  )
  expect(request.redirect).toBe('error')
  expect(request.body).not.toContain('secret-fixture')
  expect(request.body).not.toContain(settings.tester)
})
