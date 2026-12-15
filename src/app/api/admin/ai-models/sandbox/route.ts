import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePlatformAdmin } from '@/lib/admin/auth'
import { writeAudit } from '@/lib/admin/accounts'
import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { requireFeature } from '@/lib/billing/server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifyPhoneNumber } from '@/lib/whatsapp/meta-api'
import { isMetaTestNumber } from '@/lib/whatsapp/sender'
import { sandboxAction, sandboxDigest } from '@/lib/ai/sandbox'

const reject = (error: string) => NextResponse.json({ error }, { status: 400 })

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePlatformAdmin()
    if (!request.headers.get('origin') || !isAllowedAppOrigin(request)) return reject('Invalid origin')
    const ctx = await requireRole('owner')
    if (actor.userId !== ctx.userId) return reject('Account changed')
    await requireFeature(ctx, 'ai')
    const limit = await checkRateLimit('sandbox:' + ctx.accountId, { limit: 3, windowMs: 60000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const phone = String(body?.phone ?? '').replace(/^\+/, '')
    if (!/^[1-9]\d{6,14}$/.test(phone) || typeof body?.model !== 'string' || typeof body?.provider !== 'string')
      return reject('Choose an enabled model and enter the verified recipient with country code.')
    const db = supabaseAdmin()
    const accountId = ctx.accountId
    const [config, contact, model, agents] = await Promise.all([
      db.from('whatsapp_config').select('phone_number_id,access_token').eq('account_id', accountId).eq('status', 'connected').maybeSingle(),
      db.from('contacts').select('id').eq('account_id', accountId).eq('phone', phone).maybeSingle(),
      db.from('ai_platform_models').select('provider,model').eq('is_enabled', true).eq('provider', body.provider).eq('model', body.model).maybeSingle(),
      db.from('ai_agents').select('id').eq('account_id', accountId).eq('is_active', true).eq('auto_reply_enabled', true).limit(1),
    ])
    if (!config.data || !contact.data || !model.data || agents.error || agents.data?.length)
      return reject('Requires a connected test sender, existing tester contact, enabled model and no active auto-reply agent.')
    const sender = config.data.phone_number_id
    const info = await verifyPhoneNumber({ phoneNumberId: sender, accessToken: decrypt(config.data.access_token) })
    if (!isMetaTestNumber(info, sender)) return reject('Only a verified Meta test sender is supported.')
    const code = randomBytes(4).toString('hex')
    const { data: balance, error } = await db.rpc('credit_ai_account', {
      p_account_id: accountId, p_credits: 100, p_reason: 'admin_adjustment',
      p_reference_id: 'sandbox-trial:' + accountId, p_description: 'One-time WhatsApp sandbox grant',
    })
    if (error) return reject('Test credit grant failed.')
    await writeAudit({ accountId, actorUserId: actor.userId, actorEmail: actor.email, action: sandboxAction,
      details: { digest: sandboxDigest(accountId, phone, code), sender, provider: model.data.provider, model: model.data.model } })
    return NextResponse.json({ balance, message: 'Atira ' + code + ' What time do you open?' }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return toErrorResponse(error) }
}
