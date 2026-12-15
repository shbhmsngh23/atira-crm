import { createAdminClient } from '@/lib/backend/server'
import { decrypt } from '@/lib/whatsapp/encryption'

const version = process.env.META_GRAPH_API_VERSION || 'v27.0'

export async function sendMessengerText(accountId: string, conversationId: string, text: string, senderId: string, options: { aiGenerated?: boolean; testTarget?: { recipient: string; sender: string } } = {}) {
  const admin = createAdminClient()
  const { data: conversation, error } = await admin.from('conversations')
    .select('id, channel, contact_id, contacts!inner(messenger_scoped_user_id)')
    .eq('id', conversationId).eq('account_id', accountId).single()
  if (error || !conversation || conversation.channel !== 'messenger') throw new Error('Messenger conversation not found')
  const contact = Array.isArray(conversation.contacts) ? conversation.contacts[0] : conversation.contacts
  const recipientId = (contact as { messenger_scoped_user_id?: string } | null)?.messenger_scoped_user_id
  if (!recipientId) throw new Error('Facebook Messenger recipient is missing')
  const { data: inbound } = await admin.from('messages').select('created_at').eq('conversation_id', conversationId)
    .eq('sender_type', 'customer').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!inbound) throw new Error('A customer message is required before you can reply')
  const ageMs = Date.now() - new Date(inbound.created_at).getTime()
  const standardWindow = 24 * 60 * 60 * 1000
  const humanAgentWindow = 7 * standardWindow
  if (ageMs >= humanAgentWindow) throw new Error('Messenger replies are available for up to 7 days after the customer’s last message')
  if (ageMs >= standardWindow && options.aiGenerated) throw new Error('Automated Messenger replies are only available within 24 hours of the customer’s last message')
  const { data: config } = await admin.from('messenger_config').select('page_id, access_token, status').eq('account_id', accountId).maybeSingle()
  if (!config || config.status !== 'connected') throw new Error('Facebook Messenger is not connected')
  if (options.testTarget && (options.testTarget.recipient !== recipientId || options.testTarget.sender !== config.page_id)) throw new Error('Test identity changed')
  const response = await fetch(`https://graph.facebook.com/${version}/${config.page_id}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${decrypt(config.access_token)}` },
    body: JSON.stringify({ recipient: { id: recipientId }, messaging_type: 'RESPONSE', ...(ageMs >= standardWindow ? { tag: 'HUMAN_AGENT' } : {}), message: { text } }),
  })
  const payload = await response.json() as { message_id?: string; error?: { message?: string } }
  if (!response.ok || !payload.message_id) throw new Error(payload.error?.message || 'Facebook Messenger could not send the message')
  const { error: insertError } = await admin.from('messages').insert({ conversation_id: conversationId, sender_type: options.aiGenerated ? 'bot' : 'agent', ...(options.aiGenerated ? {} : { sender_id: senderId }), content_type: 'text', content_text: text, message_id: payload.message_id, status: 'sent', ai_generated: options.aiGenerated ?? false })
  if (insertError) throw new Error('Messenger sent the message, but it could not be saved to the inbox')
  await admin.from('conversations').update({ last_message_text: text, last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', conversationId)
  return payload.message_id
}
