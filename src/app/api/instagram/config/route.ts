import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { randomBytes } from 'node:crypto'
import { getInstagramIdentity, getInstagramPageBinding, subscribeInstagramMessages } from '@/lib/instagram/meta'
import { GRAPH_API_VERSION } from '@/lib/whatsapp/meta-api'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { data, error } = await supabase.from('instagram_config')
      .select('instagram_account_id, username, status, verify_token').eq('account_id', accountId).maybeSingle()
    if (error) throw error
    const appId = process.env.META_APP_ID?.trim()
    const configId = process.env.META_INSTAGRAM_CONFIG_ID?.trim()
    const appSecret = process.env.META_APP_SECRET?.split(',').map((value) => value.trim()).find(Boolean)
    return NextResponse.json({
      config: data ? { ...data, verify_token: undefined } : null,
      oauth: appId && configId && appSecret ? { enabled: true, appId, configId, graphVersion: GRAPH_API_VERSION } : { enabled: false },
    })
  } catch (error) { return toErrorResponse(error) }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = await request.json() as { instagram_account_id?: string; access_token?: string; verify_token?: string }
    const instagramAccountId = body.instagram_account_id?.trim()
    const accessToken = body.access_token?.trim()
    if (!instagramAccountId || !/^\d+$/.test(instagramAccountId) || !accessToken || accessToken.length < 20) {
      return NextResponse.json({ error: 'A numeric Instagram professional account ID and access token are required' }, { status: 400 })
    }
    const identity = await getInstagramIdentity(instagramAccountId, accessToken)
    const { data: pageConfig, error: pageConfigError } = await createAdminClient()
      .from('messenger_config').select('page_id, access_token, status')
      .eq('account_id', accountId).maybeSingle()
    if (pageConfigError) throw pageConfigError
    if (!pageConfig || pageConfig.status !== 'connected') {
      return NextResponse.json({ error: 'Connect the Facebook Page linked to this Instagram account first, then reconnect Instagram.' }, { status: 409 })
    }
    const pageAccessToken = decrypt(pageConfig.access_token)
    const binding = await getInstagramPageBinding(pageConfig.page_id, accessToken)
    if (binding.instagramAccounts.length && !binding.instagramAccounts.some((account) => account.id === instagramAccountId)) {
      return NextResponse.json({ error: 'The connected Facebook Page is not linked to the selected Instagram professional account. Connect the matching Page first.' }, { status: 409 })
    }
    await subscribeInstagramMessages(pageConfig.page_id, pageAccessToken)
    const verifyToken = body.verify_token?.trim() || randomBytes(32).toString('hex')
    const values = { account_id: accountId, user_id: userId, instagram_account_id: instagramAccountId, access_token: encrypt(accessToken), verify_token: encrypt(verifyToken), username: identity.username || null, status: 'connected', updated_at: new Date().toISOString() }
    const { error } = await supabase.from('instagram_config').upsert(values, { onConflict: 'account_id' })
    if (error) throw error
    return NextResponse.json({ success: true, username: identity.username || null, webhook_verify_token: verifyToken })
  } catch (error) { return toErrorResponse(error) }
}

export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase.from('instagram_config').delete().eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) { return toErrorResponse(error) }
}
