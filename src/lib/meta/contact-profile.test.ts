import { afterEach, it, vi, expect } from 'vitest'
import { socialNameUpdate } from './contact-profile'
import { getInstagramPageWebhookFields, downloadInstagramProfilePicture } from '@/lib/instagram/meta'
import { getMessengerProfile } from '@/lib/messenger/meta'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
it('preserves an agent edit and prefers Instagram handles over names', () => {
  const profile = { username:'example', name:'Test account' }
  expect(socialNameUpdate('Custom', 'Instagram user 123', profile)).toBeUndefined()
  expect(socialNameUpdate('Instagram user 123', 'Instagram user 123', profile)).toBe('@example')
  expect(socialNameUpdate(null, 'Facebook user 123', {name:'Test Customer'})).toBe('Test Customer')
})
it('only uses this app’s subscriptions', async () => {
  vi.stubEnv('META_APP_ID','123')
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({data:[{id:'456',subscribed_fields:['messages']},{id:'123',subscribed_fields:['feed']}]})))
  expect(await getInstagramPageWebhookFields('10','token')).toEqual(['feed'])
})
it('does not follow an off-site photo redirect', async () => {
  const request = vi.fn(async () => Response.redirect('https://example.com/avatar'))
  vi.stubGlobal('fetch', request)
  expect(await downloadInstagramProfilePicture('https://lookaside.fbsbx.com/avatar')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})
it('handles a Messenger first and last name and rejects a different recipient',async () => {
  vi.stubGlobal('fetch',vi.fn(async () => Response.json({id:'123',first_name:'Test',last_name:'Account'})))
  expect((await getMessengerProfile('123','token')).name).toBe('Test Account')
  await expect(getMessengerProfile('456','token')).rejects.toThrow('mismatch')
})
