import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { verifyMetaWebhookChallenge } from '@/lib/whatsapp/webhook-verification'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { loadBillingState } from '@/lib/billing/server'
import { PaymentRequiredError } from '@/lib/auth/account'
import { getInstagramMessagingUserProfile, downloadInstagramProfilePicture, type InstagramMessagingUserProfile } from '@/lib/instagram/meta'
import { putMediaObject, mediaRouteUrl } from '@/lib/storage/aws-s3'

export const runtime = 'nodejs'
export const maxDuration = 60

function admin() {
  return createAdminClient()
}

/** Best-effort enrichment runs after the webhook is acknowledged. */
async function enrichInstagramContact(accountId: string, contactId: string, senderId: string) {
  const client = admin()
  const [{ data: contact, error: contactError }, { data: instagram, error: instagramError }, { data: page }] = await Promise.all([
    client.from('contacts').select('name, avatar_url').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
    client.from('instagram_config').select('access_token').eq('account_id', accountId).eq('status', 'connected').maybeSingle(),
    client.from('messenger_config').select('access_token').eq('account_id', accountId).eq('status', 'connected').maybeSingle(),
  ])
  // The Page token is the preferred credential for Instagram Messaging's
  // scoped-user profile endpoint. Do not require a separately stored
  // Instagram token when the connected Page already has a usable token.
  if (contactError || instagramError || !contact || (!page?.access_token && !instagram?.access_token)) return

  let profile: InstagramMessagingUserProfile | undefined
  try {
    // Instagram Messaging's user profile endpoint accepts the Page token.
    // Fall back to the connected Instagram token for accounts where the
    // business login configuration granted the profile permission there.
    const tokens = [page?.access_token, instagram?.access_token].filter((value): value is string => Boolean(value))
    let failure: unknown
    for (const encrypted of tokens) {
      try { profile = await getInstagramMessagingUserProfile(senderId, decrypt(encrypted)); break }
      catch (error) { failure = error }
    }
    if (!profile) throw failure || new Error('No usable Meta token for Instagram user profile lookup.')
  } catch (error) {
    console.warn('[instagram webhook] profile lookup unavailable', { accountSuffix: accountId.slice(-4), code: error instanceof Error ? error.name : 'unknown' })
    return
  }

  const patch: Record<string, string> = {}
  const fallbackName = `Instagram user ${senderId.slice(-6)}`
  if ((!contact.name || contact.name === fallbackName) && (profile.username || profile.name)) {
    patch.name = profile.username ? `@${profile.username}` : profile.name!
  }
  if (!contact.avatar_url && profile.profile_pic) {
    try {
      const image = await downloadInstagramProfilePicture(profile.profile_pic)
      if (image) {
        const extension = image.contentType === 'image/png' ? 'png' : image.contentType === 'image/webp' ? 'webp' : 'jpg'
        const key = `account-${accountId}/contact-avatars/instagram/${contactId}.${extension}`
        await putMediaObject({ bucket: 'chat-media', key, body: image.body, contentType: image.contentType })
        patch.avatar_url = mediaRouteUrl('chat-media', key)
      }
    } catch (error) {
      console.warn('[instagram webhook] profile picture cache failed', { accountSuffix: accountId.slice(-4), code: error instanceof Error ? error.name : 'unknown' })
    }
  }
  if (Object.keys(patch).length) {
    const { error } = await client.from('contacts').update(patch).eq('id', contactId).eq('account_id', accountId)
    if (error) console.error('[instagram webhook] profile enrichment failed', { code: error.code || 'unknown' })
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  if (params.get('hub.mode') !== 'subscribe' || !params.get('hub.challenge') || !params.get('hub.verify_token')) return new Response('Missing verification parameters', { status: 400 })
  if (verifyMetaWebhookChallenge(params.get('hub.verify_token'))) return new Response(params.get('hub.challenge'), { headers: { 'Content-Type': 'text/plain' } })
  const { data: configs } = await admin().from('instagram_config').select('verify_token')
  let matched = false
  for (const config of configs || []) {
    try { if (decrypt(config.verify_token) === params.get('hub.verify_token')) { matched = true; break } } catch { /* skip malformed legacy rows */ }
  }
  return matched ? new Response(params.get('hub.challenge'), { headers: { 'Content-Type': 'text/plain' } }) : new Response('Verification token mismatch', { status: 403 })
}

type InstagramEvent = { sender?: { id?: string }; recipient?: { id?: string }; timestamp?: number; message?: { mid?: string; text?: string; is_echo?: boolean } }
type InstagramPayload = { object?: string; entry?: Array<{ id?: string; messaging?: InstagramEvent[] }> }

export async function POST(request: Request) {
  const raw = await request.text()
  if (!verifyMetaWebhookSignature(raw, request.headers.get('x-hub-signature-256'))) {
    console.warn('[instagram webhook] rejected request: signature verification failed')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }
  let payload: InstagramPayload
  try { payload = JSON.parse(raw) as InstagramPayload } catch {
    console.warn('[instagram webhook] rejected request: signed payload was invalid JSON')
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (payload.object !== 'instagram' || !Array.isArray(payload.entry)) {
    console.info('[instagram webhook] acknowledged unrelated payload', { object: payload.object || 'missing' })
    return NextResponse.json({ received: true })
  }
  const eventCount = payload.entry.reduce((count, entry) => count + (entry.messaging?.length || 0), 0)
  console.info('[instagram webhook] accepted signed delivery', { entries: payload.entry.length, events: eventCount })
  const client = admin()
  let matchedAccounts = 0
  let persistedMessages = 0
  for (const entry of payload.entry) {
    const { data: config, error: configError } = await client.from('instagram_config').select('account_id, user_id').eq('instagram_account_id', entry.id || '').eq('status', 'connected').maybeSingle()
    if (configError) {
      console.error('[instagram webhook] account lookup failed', { code: configError.code || 'unknown' })
      continue
    }
    if (!config) {
      console.warn('[instagram webhook] no connected workspace matched event account', { accountSuffix: entry.id?.slice(-4) || 'missing' })
      continue
    }
    matchedAccounts++
    for (const event of entry.messaging || []) {
      const senderId = event.sender?.id
      const recipientId = event.recipient?.id
      const messageId = event.message?.mid
      const text = event.message?.text
      if (!senderId || !recipientId || !messageId || !text || event.message?.is_echo || recipientId !== entry.id) continue
      const { data: prior } = await client.from('messages').select('id').eq('message_id', messageId).maybeSingle()
      if (prior) continue
      let { data: contact } = await client.from('contacts').select('id, name').eq('account_id', config.account_id).eq('instagram_scoped_user_id', senderId).maybeSingle()
      if (!contact) {
        const { data: created, error } = await client.from('contacts').insert({ account_id: config.account_id, user_id: config.user_id, phone: '', instagram_scoped_user_id: senderId, name: `Instagram user ${senderId.slice(-6)}` }).select('id, name').single()
        if (error && error.code !== '23505') { console.error('[instagram webhook] contact insert failed', { code: error.code || 'unknown' }); continue }
        contact = created
        if (!contact) {
          const retry = await client.from('contacts').select('id, name').eq('account_id', config.account_id).eq('instagram_scoped_user_id', senderId).maybeSingle()
          contact = retry.data
        }
      }
      if (!contact) continue
      let { data: conversation } = await client.from('conversations').select('id').eq('account_id', config.account_id).eq('contact_id', contact.id).eq('channel', 'instagram').maybeSingle()
      if (!conversation) {
        const { data: created, error } = await client.from('conversations').insert({ account_id: config.account_id, user_id: config.user_id, contact_id: contact.id, channel: 'instagram', status: 'open' }).select('id').single()
        if (error && error.code !== '23505') { console.error('[instagram webhook] conversation insert failed', { code: error.code || 'unknown' }); continue }
        conversation = created
        if (!conversation) conversation = (await client.from('conversations').select('id').eq('account_id', config.account_id).eq('contact_id', contact.id).eq('channel', 'instagram').maybeSingle()).data
      }
      if (!conversation) continue
      const createdAt = event.timestamp ? new Date(event.timestamp).toISOString() : new Date().toISOString()
      const { error: messageError } = await client.from('messages').insert({ conversation_id: conversation.id, sender_type: 'customer', content_type: 'text', content_text: text, message_id: messageId, status: 'delivered', created_at: createdAt })
      if (messageError) { if (messageError.code !== '23505') console.error('[instagram webhook] message insert failed', { code: messageError.code || 'unknown' }); continue }
      persistedMessages++
      await client.from('conversations').update({ last_message_text: text, last_message_at: createdAt, updated_at: new Date().toISOString() }).eq('id', conversation.id)
      await client.rpc('increment_conversation_unread', { p_conversation_id: conversation.id })

      // Respond after Meta receives its webhook acknowledgement. The AI
      // dispatcher has its own eligibility gates and never throws; this
      // route additionally observes the workspace plan's AI entitlement.
      const accountId = config.account_id
      const conversationId = conversation.id
      const contactId = contact.id
      const userId = config.user_id
      after(async () => {
        await Promise.allSettled([
          enrichInstagramContact(accountId, contactId, senderId),
          (async () => {
            try {
              const { plan, usable } = await loadBillingState(
                client as unknown as Parameters<typeof loadBillingState>[0],
                accountId,
              )
              if (!usable || !plan.feature_ai) return
            } catch (error) {
              if (error instanceof PaymentRequiredError) return
              // Match the WhatsApp webhook's fail-open behavior for a billing
              // lookup outage; the AI account-level toggle remains authoritative.
              console.error('[instagram webhook] AI entitlement lookup failed:', error)
            }
            await dispatchInboundToAiReply({
              accountId,
              conversationId,
              contactId,
              configOwnerUserId: userId,
              channel: 'instagram',
            })
          })(),
        ])
      })
    }
  }
  console.info('[instagram webhook] delivery processed', { matchedAccounts, persistedMessages })
  return NextResponse.json({ received: true })
}
