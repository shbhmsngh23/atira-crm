import type { PostgrestClient } from '@supabase/postgrest-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { inboundAccess } from '@/lib/billing/inbound'
import {
  pilotEvent,
  pilotPhone,
  pilotWaba,
  sealCall,
  type CallChange,
} from './envelope'

const endpoint = 'https://agents-staging.atiralabs.com/api/v1/telephony/whatsapp/atira'
export async function routeCalls(
  db: PostgrestClient,
  entries: { id: string; changes: CallChange[] }[]
) {
  if (process.env.ATIRA_VOICE_PILOT !== 'true') return
  for (const entry of entries)
    for (const change of entry.changes) {
      if (change.field !== 'calls' || !Array.isArray(change.value.calls))
        continue
      for (const call of change.value.calls) {
        if (!pilotEvent(entry.id, change, call, process.env.ATIRA_VOICE_TESTER))
          continue
        const account = process.env.ATIRA_VOICE_ACCOUNT
        const key = process.env.ATIRA_VOICE_KEY
        if (!account || !key || !/^[0-9a-f]{64}$/i.test(key))
          throw new Error('Voice setup unavailable')
        const [sender, route] = await Promise.all([
          db
            .from('whatsapp_config')
            .select('access_token')
            .eq('account_id', account)
            .eq('phone_number_id', pilotPhone)
            .eq('waba_id', pilotWaba)
            .eq('status', 'connected')
            .maybeSingle(),
          db
            .from('voice_routes')
            .select('organization_id,config_id,workflow_id,enabled')
            .eq('account_id', account)
            .eq('phone_id', pilotPhone)
            .eq('waba_id', pilotWaba)
            .maybeSingle(),
        ])
        if (sender.error || route.error)
          throw new Error('Voice routing unavailable')
        if (!sender.data || !route.data) continue
        const r = route.data
        if (
          call.event === 'connect' &&
          (!r.enabled ||
            !(
              await inboundAccess(
                db as Parameters<typeof inboundAccess>[0],
                account
              )
            ).ai)
        )
          continue
        const { data: state, error } = await db.rpc('voice_event', {
          p_account: account,
          p_phone: pilotPhone,
          p_waba: pilotWaba,
          p_workflow: r.workflow_id,
          p_id: call.id,
          p_event: call.event,
          p_caller: call.from.replace(/^\+/, ''),
          p_seconds: call.event === 'terminate' ? (call.duration ?? 0) : null,
        })
        if (error) throw new Error('Voice reservation unavailable')
        if (
          call.event === 'connect'
            ? state !== 'reserved'
            : !['ended', 'missed'].includes(state)
        )
          continue
        const body = sealCall(
          {
            account,
            org: r.organization_id,
            config: r.config_id,
            workflow: r.workflow_id,
            waba: pilotWaba,
            phone: pilotPhone,
            call,
            token:
              call.event === 'connect'
                ? decrypt(sender.data.access_token)
                : undefined,
          },
          key
        )
        const res = await fetch(endpoint, {
          method: 'POST',
          body,
          headers: { 'Content-Type': 'application/octet-stream' },
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(8500),
        })
        if (!res.ok) throw new Error('Voice handoff failed')
      }
    }
}
