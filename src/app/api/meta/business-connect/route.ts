import { randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireUsableSubscription } from '@/lib/billing/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature'
import {
  debugTokenScopes,
  inspectBusinessToken,
  exchangeSignupCode,
  GRAPH_API_VERSION,
  listWabaPhoneNumbers,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api'
import { saveWhatsAppConnection } from '@/lib/whatsapp/connect'
import { generateRegistrationPin, wabaIdsFromScopes } from '@/lib/whatsapp/embedded-signup'
import { listAssignedInstagramAccounts, getInstagramIdentity, getInstagramPageBinding, subscribeInstagramMessages } from '@/lib/instagram/meta'
import { listFacebookPages, getMessengerPageName, subscribeMessengerPage } from '@/lib/messenger/meta'

export const runtime = 'nodejs'

const COOKIE = 'atira_meta_business_connect'
const COOKIE_PATH = '/api/meta/business-connect'
const ID = /^\d{5,30}$/

type PhoneChoice = { id: string; wabaId: string; label: string }
type Pending = {
  accountId: string
  userId: string
  accessToken: string
  eventWabaId?: string
  expiresAt: number
}

function config() {
  const appId = process.env.META_APP_ID?.trim()
  const configId = process.env.META_BUSINESS_CONNECT_CONFIG_ID?.trim()
  const appSecret = parseAppSecrets(process.env.META_APP_SECRET)[0]
  return appId && configId && appSecret ? { appId, configId, appSecret } : null
}

function setPendingCookie(response: NextResponse, pending: Pending) {
  response.cookies.set(COOKIE, encrypt(JSON.stringify(pending)), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: COOKIE_PATH,
    maxAge: 10 * 60,
  })
}

function clearPendingCookie(response: NextResponse) {
  response.cookies.set(COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: COOKIE_PATH,
    maxAge: 0,
  })
}

export async function GET() {
  try {
    await requireRole('admin')
    const value = config()
    return NextResponse.json(value
      ? { enabled: true, appId: value.appId, configId: value.configId, graphVersion: GRAPH_API_VERSION }
      : { enabled: false })
  } catch (error) {
    return toErrorResponse(error)
  }
}

/** Exchange the single Meta code and return only assets visible to it. */
export async function POST(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: 'Origin is not allowed.' }, { status: 403 })
    const ctx = await requireRole('admin')
    await requireUsableSubscription(ctx)
    const limit = await checkRateLimit(`meta-business-connect:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const credentials = config()
    if (!credentials) return NextResponse.json({ error: 'Unified Meta Business Login is not configured.' }, { status: 503 })

    const body = await request.json().catch(() => ({})) as { code?: unknown; selection?: unknown }
    if (typeof body.code !== 'string' || !body.code.trim() || body.code.length > 2000) {
      return NextResponse.json({ error: 'The Meta sign-in code is missing or invalid.' }, { status: 400 })
    }
    const selection = (body.selection && typeof body.selection === 'object' ? body.selection : {}) as Record<string, unknown>
    const selectedId = (key: string) => typeof selection[key] === 'string' && ID.test(selection[key] as string) ? selection[key] as string : undefined
    const selectedWaba = selectedId('waba_id')
    const selectedPhone = selectedId('phone_number_id')
    const selectedInstagram = selectedId('instagram_account_id')
    const selectedPage = selectedId('page_id')

    const accessToken = await exchangeSignupCode({ ...credentials, code: body.code.trim() })
    const [instagramAccounts, pages, scopes] = await Promise.all([
      listAssignedInstagramAccounts(accessToken).catch((error) => { console.warn('[meta-business-connect] Instagram assets unavailable:', error); return [] }),
      listFacebookPages(accessToken).catch((error) => { console.warn('[meta-business-connect] Page assets unavailable:', error); return [] }),
      debugTokenScopes({ appId: credentials.appId, appSecret: credentials.appSecret, inputToken: accessToken }).catch((error) => { console.warn('[meta-business-connect] WhatsApp scopes unavailable:', error); return [] }),
    ])

    const wabaIds = new Set(wabaIdsFromScopes(scopes))
    if (selectedWaba) wabaIds.add(selectedWaba)
    const phones: PhoneChoice[] = []
    await Promise.all([...wabaIds].map(async (wabaId) => {
      try {
        const items = await listWabaPhoneNumbers({ wabaId, accessToken })
        for (const item of items) phones.push({ id: item.id, wabaId, label: item.display_phone_number || item.verified_name || item.id })
      } catch (error) {
        console.warn(`[meta-business-connect] Could not list phones for WABA ${wabaId}:`, error)
      }
    }))
    if (selectedPhone && selectedWaba && !phones.some((phone) => phone.id === selectedPhone && phone.wabaId === selectedWaba)) {
      // Validate event-returned assets directly. Meta v4 can return the
      // chosen item even when granular scopes omit target_ids.
      const verified = await verifyPhoneNumber({ phoneNumberId: selectedPhone, accessToken })
      phones.push({ id: selectedPhone, wabaId: selectedWaba, label: verified.display_phone_number || verified.verified_name || selectedPhone })
    }

    const instagram = instagramAccounts.map((item) => ({ id: item.id, label: item.username ? `@${item.username}` : item.id }))
    // Keep only the short lived user token and selected WABA id in the
    // encrypted cookie. Page tokens and asset lists stay server-side in
    // memory and are re-fetched at completion; large portfolios must not
    // overflow a browser's 4 KB cookie limit.
    const pending: Pending = {
      accountId: ctx.accountId,
      userId: ctx.userId,
      accessToken,
      eventWabaId: selectedWaba,
      expiresAt: Date.now() + 10 * 60 * 1000,
    }
    const response = NextResponse.json({
      choices: {
        whatsapp: phones.map(({ id, wabaId, label }) => ({ id, wabaId, label })),
        instagram,
        messenger: pages.map(({ id, name }) => ({ id, name })),
      },
      suggested: {
        whatsapp: selectedPhone,
        instagram: selectedInstagram,
        messenger: selectedPage,
      },
      // The current account schema stores one asset per channel.
      selectionLimitPerChannel: 1,
    })
    setPendingCookie(response, pending)
    return response
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PUT(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: 'Origin is not allowed.' }, { status: 403 })
    const ctx = await requireRole('admin')
    await requireUsableSubscription(ctx)
    const limit = await checkRateLimit(`meta-business-connect:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const value = request.cookies.get(COOKIE)?.value
    if (!value) return NextResponse.json({ error: 'Meta sign-in expired. Start again.' }, { status: 400 })
    const pending = JSON.parse(decrypt(value)) as Pending
    if (pending.accountId !== ctx.accountId || pending.userId !== ctx.userId || pending.expiresAt <= Date.now()) {
      return NextResponse.json({ error: 'Meta sign-in expired or the active workspace changed. Start again.' }, { status: 400 })
    }
    const body = await request.json().catch(() => ({})) as { whatsapp?: unknown; whatsapp_waba_id?: unknown; instagram?: unknown; messenger?: unknown }
    const ids = Object.fromEntries(['whatsapp', 'instagram', 'messenger'].map((key) => [key, typeof body[key as keyof typeof body] === 'string' ? body[key as keyof typeof body] as string : ''])) as Record<string, string>
    const selectedWaba = typeof body.whatsapp_waba_id === 'string' && ID.test(body.whatsapp_waba_id) ? body.whatsapp_waba_id : ''
    if (!ids.whatsapp && !ids.instagram && !ids.messenger) return NextResponse.json({ error: 'Choose at least one Meta asset to connect.' }, { status: 400 })

    const results: Record<string, { success: boolean; error?: string; name?: string }> = {}
    if (ids.whatsapp) {
      try {
        const credentials = config()
        if (!credentials) throw new Error('Unified Meta Business Login is not configured.')
        const grant = await inspectBusinessToken({ appId: credentials.appId, appSecret: credentials.appSecret, inputToken: pending.accessToken })
        const availableWabas = new Set(wabaIdsFromScopes(grant.granular_scopes ?? []))
        if (pending.eventWabaId) availableWabas.add(pending.eventWabaId)
        if (!selectedWaba || !availableWabas.has(selectedWaba)) throw new Error('Choose a WhatsApp business account returned by Meta.')
        const phone = (await listWabaPhoneNumbers({ wabaId: selectedWaba, accessToken: pending.accessToken })).find((item) => item.id === ids.whatsapp)
        if (!phone) throw new Error('Choose a WhatsApp number returned by the selected Meta business account.')
        const result = await saveWhatsAppConnection(ctx.supabase, ctx.userId, ctx.accountId, {
          phone_number_id: phone.id, waba_id: selectedWaba, access_token: pending.accessToken, pin: generateRegistrationPin(),
        }, { storePin: true, grant })
        const payload = await result.json() as { success?: boolean; error?: string; registration_error?: string }
        if (!result.ok) throw new Error(payload.error || 'WhatsApp could not be connected.')
        results.whatsapp = { success: payload.success !== false, error: payload.registration_error, name: phone.display_phone_number || phone.verified_name || phone.id }
      } catch (error) { results.whatsapp = { success: false, error: error instanceof Error ? error.message : 'WhatsApp connection failed.' } }
    }
    if (ids.messenger) {
      try {
        const page = (await listFacebookPages(pending.accessToken)).find((item) => item.id === ids.messenger)
        if (!page) throw new Error('Choose a Facebook Page returned by Meta.')
        const pageName = await getMessengerPageName(page.id, page.access_token)
        await subscribeMessengerPage(page.id, page.access_token)
        const { error } = await createAdminClient().from('messenger_config').upsert({
          account_id: ctx.accountId, user_id: ctx.userId, page_id: page.id, page_name: pageName,
          access_token: encrypt(page.access_token), status: 'connected', updated_at: new Date().toISOString(),
        }, { onConflict: 'account_id' })
        if (error) throw error
        results.messenger = { success: true, name: pageName }
      } catch (error) { results.messenger = { success: false, error: error instanceof Error ? error.message : 'Facebook Page connection failed.' } }
    }
    if (ids.instagram && results.messenger && !results.messenger.success) {
      results.instagram = { success: false, error: "Connect the matching Facebook Page first." }
    } else if (ids.instagram) {
      try {
        const account = (await listAssignedInstagramAccounts(pending.accessToken)).find((item) => item.id === ids.instagram)
        if (!account) throw new Error('Choose an Instagram account returned by Meta.')
        const identity = await getInstagramIdentity(account.id, pending.accessToken)
        const { data: saved } = await createAdminClient().from('messenger_config').select('page_id,access_token')
          .eq('account_id', ctx.accountId).eq('status', 'connected').maybeSingle()
        if (!saved || (ids.messenger && ids.messenger !== saved.page_id)) throw new Error('Select the Facebook Page linked to this Instagram account.')
        const link = await getInstagramPageBinding(saved.page_id, pending.accessToken)
        if (link.instagramAccounts.length && !link.instagramAccounts.some(item => item.id === account.id))
          throw new Error('Select the Facebook Page linked to this Instagram account.')
        await subscribeInstagramMessages(saved.page_id, decrypt(saved.access_token))
        const { error } = await createAdminClient().from('instagram_config').upsert({
          account_id: ctx.accountId, user_id: ctx.userId, instagram_account_id: account.id,
          access_token: encrypt(pending.accessToken), verify_token: encrypt(randomBytes(32).toString('hex')),
          username: identity.username || null, status: 'connected', updated_at: new Date().toISOString(),
        }, { onConflict: 'account_id' })
        if (error) throw error
        results.instagram = { success: true, name: identity.username ? `@${identity.username}` : identity.id }
      } catch (error) { results.instagram = { success: false, error: error instanceof Error ? error.message : 'Instagram connection failed.' } }
    }
    const success = Object.values(results).every((item) => item.success)
    const response = NextResponse.json({ success, results })
    if (success) clearPendingCookie(response)
    return response
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: 'Origin is not allowed.' }, { status: 403 })
    await requireRole('admin')
    const response = NextResponse.json({ success: true })
    clearPendingCookie(response)
    return response
  } catch (error) {
    return toErrorResponse(error)
  }
}
