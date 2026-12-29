import { createAdminClient } from '@/lib/backend/server'
import { getInstagramMessagingUserProfile, downloadInstagramProfilePicture, type InstagramMessagingUserProfile } from '@/lib/instagram/meta'
import { getPageSender } from '@/lib/messenger/meta'
import { decrypt } from '@/lib/whatsapp/encryption'
import { putMediaObject, mediaRouteUrl } from '@/lib/storage/aws-s3'

type Channel = 'instagram' | 'messenger'

export function socialNameUpdate(name: string | null, fallback: string, profile: InstagramMessagingUserProfile) {
  if (name && name !== fallback) return
  return profile.username ? '@' + profile.username : profile.name || undefined
}

export async function enrichSocialContact(accountId: string, contactId: string, channel: Channel) {
  const client = createAdminClient()
  const { data: contact, error } = await client.from('contacts')
    .select('name,avatar_url,instagram_scoped_user_id,messenger_scoped_user_id')
    .eq('id', contactId).eq('account_id', accountId).maybeSingle()
  if (error || !contact) { console.warn('[contact profile] contact unavailable', { channel, code:error?.code }); return false }
  const senderId = channel === 'instagram' ? contact.instagram_scoped_user_id : contact.messenger_scoped_user_id
  if (!senderId || !/^\d+$/.test(senderId)) return false
  const fallback = (channel === 'instagram' ? 'Instagram user ' : 'Facebook user ') + senderId.slice(-6)
  if (contact.avatar_url && contact.name && contact.name !== fallback) return true
  let profile: InstagramMessagingUserProfile | undefined
  for (const table of channel === 'instagram' ? ['messenger_config', 'instagram_config'] : ['messenger_config']) {
    const { data } = await (table === 'messenger_config'
      ? client.from('messenger_config').select('access_token,page_id')
      : client.from('instagram_config').select('access_token')).eq('account_id', accountId).eq('status','connected').maybeSingle()
    if (!data?.access_token) continue
    try {
      const token = decrypt(data.access_token)
      const result = channel === 'instagram'
        ? await getInstagramMessagingUserProfile(senderId, token)
        : await getPageSender('page_id' in data ? String(data.page_id) : '', senderId, token)
      if (result.name || result.username || result.profile_pic) {
        profile = result
        break
      }
    } catch { /* A Page and an Instagram login can have different scopes. */ }
  }
  if (!profile) {
    console.warn('[contact profile] unavailable', { channel })
    return false
  }
  const name = socialNameUpdate(contact.name, fallback, profile)
  const update = (patch: Record<string, string>) => client.from('contacts').update(patch)
    .eq('id', contactId).eq('account_id', accountId)
    .eq(channel === 'instagram' ? 'instagram_scoped_user_id' : 'messenger_scoped_user_id', senderId)
  // An agent may have edited the contact while the Graph request was in flight.
  if (name) {
    const query = update({ name })
    const save = await (contact.name === null ? query.is('name', null) : query.eq('name', contact.name))
    if (save.error) return false
  }
  if (!contact.avatar_url && profile.profile_pic) {
    try {
      const image = await downloadInstagramProfilePicture(profile.profile_pic)
      if (!image) {
        console.warn('[contact profile] unsupported or expired photo', { channel })
        return !!name
      }
      const extension = image.contentType === 'image/png' ? 'png' : image.contentType === 'image/webp' ? 'webp' : 'jpg'
      const key = 'account-' + accountId + '/contact-avatars/' + channel + '/' + contactId + '.' + extension
      await putMediaObject({ bucket: 'chat-media', key, body: image.body, contentType: image.contentType })
      const query = update({ avatar_url: mediaRouteUrl('chat-media', key) })
      const save = await (contact.avatar_url === null ? query.is('avatar_url', null) : query.eq('avatar_url', ''))
      if (save.error) return false
    } catch {
      console.warn('[contact profile] avatar cache failed', { channel })
      return !!name
    }
  }
  return Boolean(name || contact.avatar_url || profile.profile_pic)
}
