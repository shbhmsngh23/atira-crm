import type { NextRequest } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { createAdminClient } from '@/lib/backend/server'
import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { pilotPhone, pilotWaba } from '@/lib/voice/envelope'
import { requireFeature } from '@/lib/billing/server'

function configured(account: string) {
  return (
    process.env.ATIRA_VOICE_PILOT === 'true' &&
    account === process.env.ATIRA_VOICE_ACCOUNT &&
    /^[a-f0-9]{64}$/i.test(process.env.ATIRA_VOICE_KEY ?? '') &&
    /^\d{7,15}$/.test(process.env.ATIRA_VOICE_TESTER ?? '')
  )
}
const unavailable = () =>
  Response.json(
    { available: false },
    { headers: { 'Cache-Control': 'private, no-store' } }
  )
async function senderReady(account: string) {
  const { data, error } = await createAdminClient()
    .from('whatsapp_config')
    .select('phone_number_id')
    .eq('account_id', account)
    .eq('phone_number_id', pilotPhone)
    .eq('waba_id', pilotWaba)
    .eq('status', 'connected')
    .maybeSingle()
  return !error && !!data
}
export async function GET() {
  try {
    const { accountId, role } = await requireRole('agent')
    if (!configured(accountId)) return unavailable()
    const db = createAdminClient()
    const [route, history, linked] = await Promise.all([
      db
        .from('voice_routes')
        .select('enabled,credits,rate,workflow_id')
        .eq('account_id', accountId)
        .eq('phone_id', pilotPhone)
        .eq('waba_id', pilotWaba)
        .maybeSingle(),
      db
        .from('voice_calls')
        .select('call_id,caller,created_at,state,seconds,charged')
        .eq('account_id', accountId)
        .eq('phone_id', pilotPhone)
        .order('created_at', { ascending: false })
        .limit(50),
      senderReady(accountId),
    ])
    if (route.error || history.error)
      return Response.json({ error: 'Voice data unavailable' }, { status: 503 })
    if (!route.data) return unavailable()
    const manager = ['admin', 'owner'].includes(role)
    const ledger = manager
      ? await db
          .from('voice_ledger')
          .select('action,delta,created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: false })
          .limit(50)
      : null
    if (ledger?.error)
      return Response.json({ error: 'Wallet unavailable' }, { status: 503 })
    return Response.json(
      {
        available: true,
        manager,
        linked,
        enabled: route.data.enabled,
        workflow: route.data.workflow_id,
        calls: history.data,
        wallet: manager
          ? {
              credits: route.data.credits,
              rate: route.data.rate,
              ledger: ledger?.data,
            }
          : null,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  } catch (e) {
    return toErrorResponse(e)
  }
}
export async function PATCH(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request))
      return Response.json({ error: 'Invalid origin' }, { status: 403 })
    const ctx = await requireRole('admin')
    const body = await request.json().catch(() => null)
    if (typeof body?.enabled !== 'boolean' || !configured(ctx.accountId))
      return Response.json({ error: 'Pilot unavailable' }, { status: 400 })
    if (body.enabled) {
      await requireFeature(ctx, 'ai')
      if (!(await senderReady(ctx.accountId)))
        return Response.json(
          { error: 'Connect the pilot phone first' },
          { status: 409 }
        )
    }
    const { data, error } = await createAdminClient()
      .from('voice_routes')
      .update({ enabled: body.enabled })
      .eq('account_id', ctx.accountId)
      .eq('phone_id', pilotPhone)
      .eq('waba_id', pilotWaba)
      .select('enabled')
      .single()
    if (error || !data)
      return Response.json(
        { error: 'Voice route unavailable' },
        { status: 409 }
      )
    return Response.json(data)
  } catch (e) {
    return toErrorResponse(e)
  }
}
