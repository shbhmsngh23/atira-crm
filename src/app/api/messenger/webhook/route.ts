import { enrichSocialContact } from '@/lib/meta/contact-profile'
import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/backend/server'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { verifyMetaWebhookChallenge } from '@/lib/whatsapp/webhook-verification'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { loadBillingState } from '@/lib/billing/server'
import { PaymentRequiredError } from '@/lib/auth/account'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  if (params.get('hub.mode') !== 'subscribe' || !params.get('hub.challenge') || !verifyMetaWebhookChallenge(params.get('hub.verify_token'))) {
    return new Response('Webhook verification failed', { status: 403 })
  }
  return new Response(params.get('hub.challenge'), { headers: { 'Content-Type': 'text/plain' } })
}

type MessengerEvent = {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: { mid?: string; text?: string; is_echo?: boolean }
}
type MessengerPayload = { object?: string; entry?: Array<{ id?: string; messaging?: MessengerEvent[] }> }

export async function POST(request: Request) {
  const raw = await request.text()
  if (!verifyMetaWebhookSignature(raw, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }
  let payload: MessengerPayload
  try { payload = JSON.parse(raw) as MessengerPayload } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }
  if (payload.object !== 'page' || !Array.isArray(payload.entry)) return NextResponse.json({ received: true })

  const admin = createAdminClient()
  for (const entry of payload.entry) {
    const pageId = entry.id || ''
    const { data: config } = await admin.from('messenger_config').select('account_id,user_id,page_id')
      .eq('page_id', pageId).eq('status', 'connected').maybeSingle()
    if (!config) continue
    for (const event of entry.messaging || []) {
      const senderId = event.sender?.id
      const recipientId = event.recipient?.id
      const messageId = event.message?.mid
      const text = event.message?.text
      if (!senderId || !recipientId || !messageId || !text || event.message?.is_echo || recipientId !== pageId) continue
      const { data: prior } = await admin.from('messages').select('id').eq('message_id', messageId).maybeSingle()
      if (prior) continue

      let { data: contact } = await admin.from('contacts').select('id,name').eq('account_id', config.account_id)
        .eq('messenger_scoped_user_id', senderId).maybeSingle()
      if (!contact) {
        const { data: created, error } = await admin.from('contacts').insert({
          account_id: config.account_id,
          user_id: config.user_id,
          phone: '',
          messenger_scoped_user_id: senderId,
          name: `Facebook user ${senderId.slice(-6)}`,
        }).select('id,name').single()
        if (error && error.code !== '23505') { console.error('[messenger webhook] contact insert failed', error); continue }
        contact = created
        if (!contact) contact = (await admin.from('contacts').select('id,name').eq('account_id', config.account_id).eq('messenger_scoped_user_id', senderId).maybeSingle()).data
      }
      if (!contact) continue

      let { data: conversation } = await admin.from('conversations').select('id').eq('account_id', config.account_id)
        .eq('contact_id', contact.id).eq('channel', 'messenger').maybeSingle()
      if (!conversation) {
        const { data: created, error } = await admin.from('conversations').insert({ account_id: config.account_id, user_id: config.user_id, contact_id: contact.id, channel: 'messenger', status: 'open' }).select('id').single()
        if (error && error.code !== '23505') { console.error('[messenger webhook] conversation insert failed', error); continue }
        conversation = created
        if (!conversation) conversation = (await admin.from('conversations').select('id').eq('account_id', config.account_id).eq('contact_id', contact.id).eq('channel', 'messenger').maybeSingle()).data
      }
      if (!conversation) continue
      const createdAt = event.timestamp ? new Date(event.timestamp).toISOString() : new Date().toISOString()
      const { error } = await admin.from('messages').insert({ conversation_id: conversation.id, sender_type: 'customer', content_type: 'text', content_text: text, message_id: messageId, status: 'delivered', created_at: createdAt })
      if (error) { if (error.code !== '23505') console.error('[messenger webhook] message insert failed', error); continue }
      await admin.from('conversations').update({ last_message_text: text, last_message_at: createdAt, updated_at: new Date().toISOString() }).eq('id', conversation.id)
      await admin.rpc('increment_conversation_unread', { p_conversation_id: conversation.id })
      const accountId = config.account_id
      const conversationId = conversation.id
      const contactId = contact.id
      const userId = config.user_id
      after(async () => { await enrichSocialContact(accountId, contactId, 'messenger') })
      after(async () => {
        try {
          const { plan, usable } = await loadBillingState(admin as unknown as Parameters<typeof loadBillingState>[0], accountId)
          if (!usable || !plan.feature_ai) return
        } catch (error) {
          if (error instanceof PaymentRequiredError) return
          console.error('[messenger webhook] AI entitlement lookup failed:', error)
        }
        await dispatchInboundToAiReply({ accountId, conversationId, contactId, configOwnerUserId: userId, channel: 'messenger',
              ...(/^Atira [0-9a-f]{8} /i.test(text.trim()) ? { testCandidate: { phone: senderId, sender: recipientId, text } } : {}),
            })
      })
    }
  }
  return NextResponse.json({ received: true })
}
