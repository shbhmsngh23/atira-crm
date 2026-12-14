import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { GRAPH_API_VERSION } from '@/lib/whatsapp/meta-api'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { unsubscribeMessengerPage } from '@/lib/messenger/meta'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { data, error } = await supabase.from('messenger_config')
      .select('page_id, page_name, status').eq('account_id', accountId).maybeSingle()
    if (error) throw error
    const appId = process.env.META_APP_ID?.trim()
    const configId = process.env.META_MESSENGER_CONFIG_ID?.trim()
    const appSecret = process.env.META_APP_SECRET?.split(',').map((value) => value.trim()).find(Boolean)
    return NextResponse.json({
      config: data,
      oauth: appId && configId && appSecret ? { enabled: true, appId, configId, graphVersion: GRAPH_API_VERSION } : { enabled: false },
    })
  } catch (error) { return toErrorResponse(error) }
}

export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { data: config } = await supabase.from('messenger_config').select('page_id,access_token').eq('account_id', accountId).maybeSingle()
    const { data: instagram, error: linkError } = await createAdminClient().from('instagram_config')
      .select('status').eq('account_id', accountId).maybeSingle()
    if (linkError) throw linkError
    if (config && instagram?.status !== 'connected') {
      try { await unsubscribeMessengerPage(config.page_id, decrypt(config.access_token)) }
      catch (error) { console.warn('[messenger] Meta page unsubscribe failed during disconnect:', error) }
    }
    const { error } = await createAdminClient().from('messenger_config').delete().eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) { return toErrorResponse(error) }
}
