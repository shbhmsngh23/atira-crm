import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { verifyMetaWebhookChallenge } from '@/lib/whatsapp/webhook-verification'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { loadBillingState } from '@/lib/billing/server'
import { PaymentRequiredError } from '@/lib/auth/account'
import { enrichSocialContact } from '@/lib/meta/contact-profile'

export const runtime = 'nodejs'
export const maxDuration = 60

function admin() {
  return createAdminClient()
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
          enrichSocialContact(accountId, contactId, 'instagram'),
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
              ...(/^Atira [0-9a-f]{8} /i.test(text.trim()) ? { testCandidate: { phone: senderId, sender: recipientId, text } } : {}),
            })
          })(),
        ])
      })
    }
  }
  console.info('[instagram webhook] delivery processed', { matchedAccounts, persistedMessages })
  return NextResponse.json({ received: true })
}
