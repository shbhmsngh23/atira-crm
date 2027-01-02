import {collectCampaignMetrics} from '@/lib/whatsapp/template-analytics'
import { scheduledJobs } from '@/lib/automations/scheduler'
import { commerceJobs } from '@/lib/commerce/jobs'
import { syncDue } from '@/lib/commerce/sync'
import { after } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { resumePendingExecution } from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'
import { PaymentRequiredError } from '@/lib/auth/account'
import { loadBillingState } from '@/lib/billing/server'

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires a shared
 * secret via the `x-cron-secret` header to match
 * `AUTOMATION_CRON_SECRET`.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = supabaseAdmin()
  after(async()=>{try{await collectCampaignMetrics(admin)}catch{console.error('[campaigns] analytics unavailable')}})
  after(async()=>{try{await scheduledJobs(admin)}catch{console.error("[schedules] scheduler unavailable")}})
  after(async()=>{try{await commerceJobs(admin)}catch{console.error('[commerce] scheduler unavailable')}})
  after(async()=>{try{await syncDue(admin)}catch{console.error('[contacts] scheduler unavailable')}})
  // Release only explicitly timed takeovers. No message is sent on expiry.
  const { error: timerError } = await admin.from('conversations')
    .update({ ai_resume_at:null, assigned_agent_id:null, ai_autoreply_disabled:false, ai_reply_count:0 })
    .eq('ai_autoreply_disabled',true).is('ai_handoff_summary',null)
    .neq('status','closed').lte('ai_resume_at',new Date().toISOString())
  if(timerError)console.error('[routing] timer update failed',timerError.code)
  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(50)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!due || due.length === 0) return NextResponse.json({ processed: 0 })

  // A workspace whose plan has lapsed doesn't get delayed steps run for
  // it. Those rows are marked failed rather than left pending, so they
  // don't fire days later, out of context, once the workspace pays.
  const usableByAccount = new Map<string, boolean>()
  const isUsable = async (accountId: string): Promise<boolean> => {
    const cached = usableByAccount.get(accountId)
    if (cached !== undefined) return cached
    let usable: boolean
    try {
      usable = (await loadBillingState(admin, accountId)).usable
    } catch (err) {
      // Same policy as the inbound webhook: a missing subscription is a
      // lapsed one, but a billing-table outage must not stop every
      // workspace's automations.
      usable = !(err instanceof PaymentRequiredError)
      if (usable) console.error('[automations-cron] billing lookup failed, not gating:', err)
    }
    usableByAccount.set(accountId, usable)
    return usable
  }

  let processed = 0
  let skipped = 0
  for (const row of due) {
    const { data: claim } = await admin
      .from('automation_pending_executions')
      .update({ status: 'running' })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()
    if (!claim) continue

    if (!(await isUsable(row.account_id as string))) {
      await admin
        .from('automation_pending_executions')
        .update({ status: 'failed' })
        .eq('id', row.id)
      skipped++
      continue
    }

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed, skipped })
}
