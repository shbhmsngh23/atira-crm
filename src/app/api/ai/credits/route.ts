import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { requireFeature } from '@/lib/billing/server'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { createPaymentLink, isRazorpayConfigured, RazorpayError } from '@/lib/billing/razorpay'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const [{data: models, error: modelsError}, { data: wallet, error: walletError }, { data: packages, error: packageError }, { data: ledger, error: ledgerError }] = await Promise.all([
      supabase.from('ai_platform_models').select('provider, model, input_credits_per_million, output_credits_per_million').eq('is_enabled',true),
      supabase.from('ai_credit_balances').select('balance_credits, reserved_credits').eq('account_id', accountId).maybeSingle(),
      supabase.from('ai_credit_packages').select('id, name, amount_paise, credits').eq('is_active', true).order('sort_order').order('amount_paise'),
      supabase.from('ai_credit_ledger').select('delta_credits, reason, description, created_at').eq('account_id', accountId).order('created_at', { ascending: false }).limit(10),
    ])
    if (modelsError) throw modelsError
    if (walletError || packageError || ledgerError) throw walletError ?? packageError ?? ledgerError
    return NextResponse.json({
      models: models ?? [],
      balance_credits: Number(wallet?.balance_credits ?? 0),
      reserved_credits: Number(wallet?.reserved_credits ?? 0),
      available_credits: Number(wallet?.balance_credits ?? 0) - Number(wallet?.reserved_credits ?? 0),
      packages: (packages ?? []).map((item) => ({ ...item, credits: Number(item.credits) })),
      ledger: (ledger ?? []).map((item) => ({ ...item, delta_credits: Number(item.delta_credits) })),
      payments_enabled: isRazorpayConfigured(),
    })
  } catch (error) { return toErrorResponse(error) }
}

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) return NextResponse.json({error:'Origin not allowed'}, {status:403})
    const { supabase, accountId, userId } = await requireRole('admin')
    await requireFeature({ supabase, accountId }, 'ai')
    const limit = await checkRateLimit(`ai-credit-purchase:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    if (!isRazorpayConfigured()) return NextResponse.json({ error: 'AI credit checkout is not configured yet' }, { status: 503 })
    const body = await request.json().catch(() => null) as { package_id?: unknown; fromBilling?: boolean } | null
    const packageId = typeof body?.package_id === 'string' ? body.package_id : ''
    if (!packageId) return NextResponse.json({ error: 'Choose an AI credit package' }, { status: 400 })
    const { data: pack, error } = await supabase.from('ai_credit_packages')
      .select('id, name, amount_paise, credits').eq('id', packageId).eq('is_active', true).maybeSingle()
    if (error) throw error
    if (!pack) return NextResponse.json({ error: 'AI credit package is not available' }, { status: 404 })

    const {data: models,error: rateError}=await supabase.from('ai_platform_models').select('model').eq('is_enabled',true).limit(1)
    if(rateError) throw rateError
    if(!models?.length)return NextResponse.json({error:'No platform AI model is available for this wallet.'},{status:409})
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/$/, '')
    const created = await createPaymentLink({
      amountPaise: pack.amount_paise,
      accountId,
      packageId: pack.id,
      callbackUrl: `${siteUrl}${body?.fromBilling === true ? '/settings?tab=billing&section=wallet' : '/agents?credits=success'}`,
    })
    const { error: saveError } = await supabaseAdmin().from('ai_credit_payment_links').insert({
      razorpay_payment_link_id: created.id,
      account_id: accountId,
      package_id: pack.id,
      amount_paise: pack.amount_paise,
      credits: pack.credits,
    })
    if (saveError) {
      console.error('[ai credits] payment link record failed:', saveError)
      return NextResponse.json({ error: 'Could not save the payment link. Contact support before paying.' }, { status: 500 })
    }
    return NextResponse.json({ checkout_url: created.short_url })
  } catch (error) {
    if (error instanceof RazorpayError) return NextResponse.json({ error: error.message }, { status: error.status >= 500 ? 503 : 400 })
    return toErrorResponse(error)
  }
}
