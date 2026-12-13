import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { getMessengerPageName, subscribeMessengerPage } from '@/lib/messenger/meta'
import { isAllowedAppOrigin } from '@/lib/backend/origin'

export const runtime = 'nodejs'
const COOKIE = 'atira_messenger_oauth_pending'
type Page = { id: string; name: string; access_token: string }
type Pending = { accountId: string; userId: string; pages: Page[]; expiresAt: number }

export async function POST(request: NextRequest) {
  const cookie = request.cookies.get(COOKIE)?.value
  if (!cookie) return NextResponse.json({ error: 'Facebook sign-in expired. Start again.' }, { status: 400 })
  if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: 'Origin is not allowed.' }, { status: 403 })
  let response: NextResponse
  try {
    const ctx = await requireRole('admin')
    const pending = JSON.parse(decrypt(cookie)) as Pending
    if (pending.accountId !== ctx.accountId || pending.userId !== ctx.userId || pending.expiresAt <= Date.now()) {
      throw new Error('Facebook sign-in expired or the active workspace changed. Start again.')
    }
    const body = await request.json().catch(() => ({})) as { page_id?: unknown }
    const pageId = typeof body.page_id === 'string' ? body.page_id : ''
    const page = pending.pages.find((item) => item.id === pageId)
    if (!page) return NextResponse.json({ error: 'Choose a Page returned by Facebook.' }, { status: 400 })
    const pageName = await getMessengerPageName(page.id, page.access_token)
    await subscribeMessengerPage(page.id, page.access_token)
    const { error } = await createAdminClient().from('messenger_config').upsert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      page_id: page.id,
      page_name: pageName,
      access_token: encrypt(page.access_token),
      status: 'connected',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'account_id' })
    if (error) throw error
    response = NextResponse.json({ success: true, page_name: pageName })
    response.cookies.set(COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/messenger/oauth', maxAge: 0 })
    return response
  } catch (error) { return toErrorResponse(error) }
}
