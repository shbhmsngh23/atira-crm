import { privateResponse } from '@/lib/backend/response-privacy'
import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { createClient } from '@/lib/backend/server'
import { getSubscribedApps, verifyPhoneNumber } from '@/lib/whatsapp/meta-api'
import { explainMetaError, metaErrorPayload } from '@/lib/whatsapp/meta-error-explain'
import { appSubscriptionState } from '@/lib/whatsapp/waba-pairing'
import { inspectBusinessToken } from '@/lib/whatsapp/meta-api'
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature'
import { requireUsableSubscription } from '@/lib/billing/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { saveWhatsAppConnection } from '@/lib/whatsapp/connect'

/**
 * Resolve the caller's account_id from their profile. Inlined here
 * (rather than going through `@/lib/auth/account.getCurrentAccount`)
 * because the GET handler wants to return shaped 200s for every
 * non-auth failure mode, not throw — keeping the helper minimal lets
 * the existing response branches stay as-is.
 *
 * Returns null if the user has no profile or no account; callers
 * should treat that the same as "not connected".
 */
async function resolveAccountId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error || !data?.account_id) return null
  return data.account_id as string
}

/**
 * GET /api/whatsapp/config
 *
 * Used by the "Test API Connection" button and by the page to check
 * whether the saved config is healthy. Returns 200 in all non-auth cases
 * so the UI can render an appropriate message rather than show a 500.
 *
 * Response shape:
 *   { connected: true,  phone_info: {...},
 *     waba_subscription: { checked, subscribed, app_id_match, error? } }
 *   { connected: false, reason: 'no_config',        message: '...' }
 *   { connected: false, reason: 'token_corrupted',  message: '...', needs_reset: true }
 *   { connected: false, reason: 'meta_api_error',   message: '...',
 *     meta: { code, subcode, fbtrace_id, step, field, message } }
 */
async function handleGET() {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_account',
          message: 'Your profile is not linked to an account.',
        },
        { status: 200 },
      )
    }

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('phone_number_id, waba_id, access_token, status')
      .eq('account_id', accountId)
      .maybeSingle()

    if (configError) {
      console.error('Error fetching whatsapp_config:', configError)
      return NextResponse.json(
        { connected: false, reason: 'db_error', message: 'Failed to fetch configuration' },
        { status: 200 }
      )
    }

    if (!config) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_config',
          message: 'Go to WhatsApp settings and continue with Facebook to choose a WhatsApp number.',
        },
        { status: 200 }
      )
    }

    // Try to decrypt the stored token with the current ENCRYPTION_KEY.
    // If this fails, the key changed (or was never consistent across envs).
    let accessToken: string
    try {
      accessToken = decrypt(config.access_token)
    } catch (err) {
      console.error('[whatsapp/config GET] Token decryption failed:', err)
      return NextResponse.json(
        {
          connected: false,
          reason: 'token_corrupted',
          needs_reset: true,
          message:
            'The stored access token cannot be decrypted with the current ENCRYPTION_KEY. This usually means the key changed, or it differs between environments (local vs Hostinger vs Vercel). Click "Reset Configuration" below, then re-save.',
        },
        { status: 200 }
      )
    }

    // Validate credentials against Meta
    let phoneInfo
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId: config.phone_number_id,
        accessToken,
      })
    } catch (err) {
      const explained = explainMetaError(err, 'verify_number', {
        phoneNumberId: config.phone_number_id,
        wabaId: config.waba_id,
      })
      console.error('[whatsapp/config GET] Meta API verification failed:', explained.metaMessage)
      return NextResponse.json(
        {
          connected: false,
          reason: 'meta_api_error',
          message: explained.summary,
          meta: metaErrorPayload(explained),
        },
        { status: 200 }
      )
    }

    // Credentials work. Also report whether the WABA is subscribed to
    // this app — valid credentials with an unsubscribed WABA is exactly
    // the "connected but no messages arrive" state (issue #505). Never
    // fatal: the token may lack whatsapp_business_management and still
    // be fine for sending.
    let wabaSubscription: {
      checked: boolean
      subscribed: boolean | null
      app_id_match: boolean | null
      error?: string
    } = { checked: false, subscribed: null, app_id_match: null }
    if (config.waba_id) {
      try {
        const subs = await getSubscribedApps({ wabaId: config.waba_id, accessToken })
        const state = appSubscriptionState(subs, process.env.META_APP_ID)
        wabaSubscription = {
          checked: true,
          subscribed: state.subscribed,
          app_id_match: state.appIdMatch,
        }
      } catch (err) {
        const explained = explainMetaError(err, 'subscribed_apps', { wabaId: config.waba_id })
        wabaSubscription = {
          checked: true,
          subscribed: null,
          app_id_match: null,
          error: explained.summary,
        }
      }
    }

    if (config.status !== 'connected' || wabaSubscription.app_id_match === false || wabaSubscription.subscribed === false) {
      return NextResponse.json({
        connected: false,
        reason: config.status !== 'connected' ? 'registration_incomplete' : 'missing_webhook',
        message: 'Reconnect with Facebook to complete registration and enable inbound WhatsApp messages.',
        waba_subscription: wabaSubscription,
      })
    }
    return NextResponse.json({
      connected: true,
      phone_info: phoneInfo,
      waba_subscription: wabaSubscription,
    })
  } catch (error) {
    console.error('Error in WhatsApp config GET:', error)
    return NextResponse.json(
      { connected: false, reason: 'unknown', message: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/whatsapp/config
 *
 * Saves or updates the WhatsApp config for the authenticated user.
 * Verifies credentials with Meta first, then encrypts and stores.
 *
 * Every Meta failure answers `{ error, meta: { code, subcode,
 * fbtrace_id, step, field, message } }` — `error` is the actionable
 * text, `meta` is what to quote to Meta support. 400 = fix it on the
 * form (token / ids / PIN), 502 = Meta has to change something.
 */
export async function POST(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({error: 'Origin not allowed'}, {status: 403})
    const {supabase, userId, accountId} = await requireRole('admin')
    const limit = await checkRateLimit('wa-config:' + userId, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    if (!body || typeof body.access_token !== 'string' || !body.access_token.trim() || body.access_token.length > 4096) {
      return NextResponse.json({error: 'A valid Meta access token is required.'}, {status: 400})
    }
    if (body.testOnly === true) {
      const {data, error} = await supabase.from('whatsapp_config').select('phone_number_id').eq('account_id', accountId).maybeSingle()
      if (error) throw error
      if (data && data.phone_number_id !== body.phone_number_id)
        return NextResponse.json({error: 'Test mode cannot replace another number.'}, {status: 409})
      if (!body.waba_id || body.pin) return NextResponse.json({error: 'Select a test account without a PIN.'}, {status: 400})
    }
    await requireUsableSubscription({supabase, accountId})
    const appId = process.env.META_APP_ID?.trim()
    const appSecret = parseAppSecrets(process.env.META_APP_SECRET)[0]
    if (!appId || !appSecret || !body.waba_id) return NextResponse.json({error:'WhatsApp Business authorization is required.'},{status:400})
    const grant = await inspectBusinessToken({appId,appSecret,inputToken:body.access_token}).catch(()=>null)
    if (!grant) return NextResponse.json({error:'Meta could not verify this app authorization.'},{status:400})
    if (body.require_durable === 'on' && (grant.expires_at !== 0 || (grant.data_access_expires_at ?? 0) !== 0)) {
      return NextResponse.json({error:'Meta did not confirm authorization without scheduled expiry. The current connection was preserved.'},{status:409})
    }
    return await saveWhatsAppConnection(supabase, userId, accountId, body, {grant,testOnly: body.testOnly === true})
  } catch (error) { return toErrorResponse(error) }
}

export async function DELETE(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({error: 'Origin not allowed'}, {status: 403})
    const {supabase, accountId} = await requireRole('admin')
    const {error} = await supabase.from('whatsapp_config').delete().eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({success: true})
  } catch (error) { return toErrorResponse(error) }
}

export const GET = privateResponse(handleGET)
