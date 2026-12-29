import { humanAgentEnabled, humanAgentRequired } from '@/lib/meta/reply-window'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt } from '@/lib/whatsapp/encryption'

const graphVersion = process.env.META_GRAPH_API_VERSION || 'v27.0'
const graphHost = ['graph.facebook.com', 'graph.instagram.com'].includes(process.env.INSTAGRAM_GRAPH_API_HOST || '') ? process.env.INSTAGRAM_GRAPH_API_HOST! : 'graph.facebook.com'

export async function sendInstagramText(
  accountId: string,
  conversationId: string,
  text: string,
  senderId: string,
  options: { humanSupport?: boolean; aiGenerated?: boolean; testTarget?: { recipient: string; sender: string } } = {},
) {
  const admin = createAdminClient()
  const { data: conversation, error: conversationError } = await admin.from('conversations')
    .select('id, channel, contact_id, contacts!inner(instagram_scoped_user_id)')
    .eq('id', conversationId).eq('account_id', accountId).single()
  if (conversationError || !conversation || conversation.channel !== 'instagram') throw new Error('Instagram conversation not found')
  const contact = Array.isArray(conversation.contacts) ? conversation.contacts[0] : conversation.contacts
  const recipientId = (contact as { instagram_scoped_user_id?: string } | null)?.instagram_scoped_user_id
  if (!recipientId) throw new Error('Instagram recipient ID is missing')
  const { data: lastInbound } = await admin.from('messages').select('created_at').eq('conversation_id', conversationId).eq('sender_type', 'customer').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!lastInbound) throw new Error('An Instagram customer message is required before replying')
  const ageMs = Date.now() - new Date(lastInbound.created_at).getTime()
  const extended = humanAgentRequired(ageMs, !!options.aiGenerated, humanAgentEnabled(conversationId))
  if (extended && !options.humanSupport) throw new Error('Confirm this is a manual support reply in the inbox.')
  const { data: config } = await admin.from('instagram_config').select('instagram_account_id, access_token, status')
    .eq('account_id', accountId).maybeSingle()
  if (!config || config.status !== 'connected') throw new Error('Instagram is not connected')
  if (options.testTarget && (options.testTarget.recipient !== recipientId || options.testTarget.sender !== config.instagram_account_id)) throw new Error('Test identity changed')
  const token = decrypt(config.access_token)
  const response = await fetch(`https://${graphHost}/${graphVersion}/${config.instagram_account_id}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      recipient: { id: recipientId },
      ...(extended ? { tag: 'HUMAN_AGENT' } : {}),
      message: { text },
    }),
  })
  const payload = await response.json() as { message_id?: string; error?: { message?: string } }
  if (!response.ok || !payload.message_id) throw new Error(payload.error?.message || 'Instagram could not send the message')
  const { error: insertError } = await admin.from('messages').insert({
    conversation_id: conversationId,
    sender_type: options.aiGenerated ? 'bot' : 'agent',
    ...(options.aiGenerated ? {} : { sender_id: senderId }),
    content_type: 'text', content_text: text, message_id: payload.message_id, status: 'sent',
    ai_generated: options.aiGenerated ?? false,
  })
  if (insertError) throw new Error('Instagram sent the message, but it could not be saved to the inbox')
  await admin.from('conversations').update({ last_message_text: text, last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', conversationId)
  return payload.message_id
}
