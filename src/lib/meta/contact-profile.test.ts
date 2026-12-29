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

it('uses a name and a real picture returned separately for a Messenger sender', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({id:'123',name:'M Test'}))
    .mockResolvedValueOnce(Response.json({data:{url:'https://lookaside.fbsbx.com/photo',is_silhouette:false}}))
  vi.stubGlobal('fetch',fetch)
  expect(await getMessengerProfile('123','token')).toMatchObject({name:'M Test',profile_pic:'https://lookaside.fbsbx.com/photo'})
  expect(fetch.mock.calls[1][0].pathname).toMatch(/123\/picture$/)
})
it('keeps a name without displaying the default silhouette', async () => {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json({name:'Test'}))
    .mockResolvedValueOnce(Response.json({data:{url:'https://lookaside.fbsbx.com/empty',is_silhouette:true}})))
  expect((await getMessengerProfile('123','token')).profile_pic).toBeUndefined()
})
it('does not retry profile access denials', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({error:{code:10,message:'access denied'}},{status:403}))
  vi.stubGlobal('fetch',fetch)
  await expect(getMessengerProfile('123','token')).rejects.toThrow('access denied')
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('loads the photo for an ID-only Messenger profile',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({id:'123'}))
    .mockResolvedValueOnce(Response.json({data:{url:'https://lookaside.fbsbx.com/pic',is_silhouette:false}}))
  vi.stubGlobal('fetch',fetch)
  expect((await getMessengerProfile('123','token')).profile_pic).toBe('https://lookaside.fbsbx.com/pic')
})
it('uses independent name and photo fields when combined field queries are unsupported',async()=>{
  const invalid=()=>Response.json({error:{code:100}},{status:400})
  const fetch=vi.fn().mockResolvedValueOnce(invalid()).mockResolvedValueOnce(invalid())
    .mockResolvedValueOnce(Response.json({id:'123',name:'Test User'}))
    .mockResolvedValueOnce(Response.json({data:{url:'https://lookaside.fbsbx.com/pic',is_silhouette:false}}))
  vi.stubGlobal('fetch',fetch)
  expect(await getMessengerProfile('123','token')).toMatchObject({name:'Test User',profile_pic:'https://lookaside.fbsbx.com/pic'})
})

it('keeps a real picture even when every name field is unsupported',async()=>{
  const fetch=vi.fn(async(url:URL)=>url.pathname.endsWith('/picture')
    ? Response.json({data:{url:'https://lookaside.fbsbx.com/photo',is_silhouette:false}})
    : Response.json({error:{code:100}},{status:400}))
  vi.stubGlobal('fetch',fetch)
  expect(await getMessengerProfile('123','token')).toMatchObject({name:undefined,profile_pic:'https://lookaside.fbsbx.com/photo'})
})
it('stops when Graph indicates an unavailable sender object',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:{code:100,error_subcode:33}},{status:400}))
  vi.stubGlobal('fetch',fetch)
  await expect(getMessengerProfile('123','token')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
