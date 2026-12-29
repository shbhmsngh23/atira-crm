import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { enrichSocialContact } from '@/lib/meta/contact-profile'

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 })
    const ctx = await requireRole('agent')
    const limit = await checkRateLimit('profile-refresh:' + ctx.userId, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    if (typeof body?.conversationId !== 'string') return NextResponse.json({ error: 'Missing conversation' }, { status: 400 })
    const { data } = await ctx.supabase.from('conversations').select('contact_id,channel')
      .eq('account_id', ctx.accountId).eq('id', body.conversationId).maybeSingle()
    if (!data || !['instagram','messenger'].includes(data.channel))
      return NextResponse.json({ error: 'Conversation unavailable' }, { status: 404 })
    const updated = await enrichSocialContact(ctx.accountId, data.contact_id, data.channel)
    const { data: contact } = await ctx.supabase.from('contacts').select('avatar_url')
      .eq('account_id', ctx.accountId).eq('id', data.contact_id).maybeSingle()
    return NextResponse.json({ updated, hasPhoto: Boolean(contact?.avatar_url) })
  } catch (error) { return toErrorResponse(error) }
}
