import 'server-only'
import { createAdminClient } from '@/lib/backend/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  pilotPhone,
  pilotWaba,
  pilotEvent,
  sealCall,
  type CallChange,
} from './envelope'

// Only the temporary test receiver. No customer-configurable destinations.
const endpoint =
  'https://agent.atiralabs.com/api/v1/telephony/whatsapp/atira-qa'
export async function relayQA(
  entries: { id: string; changes: CallChange[] }[]
) {
  const raw = process.env.ATIRA_QA_VOICE
  if (!raw) return
  const { key, until, tester } = JSON.parse(raw)
  const now = Math.floor(Date.now() / 1000)
  if (
    !Number.isSafeInteger(until) ||
    until <= now ||
    until > now + 86400 ||
    !/^\d{7,15}$/.test(tester) ||
    !tester.endsWith('2934') ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    return
  for (const entry of entries)
    for (const change of entry.changes) {
      if (change.field !== 'calls' || !Array.isArray(change.value?.calls))
        continue
      for (const call of change.value.calls) {
        if (!pilotEvent(entry.id, change, call, tester)) continue
        const db = createAdminClient()
        const { data: wa, error } = await db
          .from('whatsapp_config')
          .select('access_token,account_id')
          .eq('phone_number_id', pilotPhone)
          .eq('waba_id', pilotWaba)
          .eq('status', 'connected')
          .single()
        if (error || !wa) throw new Error('Test account not uniquely linked')
        const page = await db
          .from('messenger_config')
          .select('account_id')
          .eq('account_id', wa.account_id)
          .eq('status', 'connected')
          .eq('page_id', '935526876316236')
          .single()
        if (page.error || !page.data || page.data.account_id !== wa.account_id)
          throw new Error('Wrong test tenant')
        const body = sealCall(
          {
            waba: pilotWaba,
            phone: pilotPhone,
            workflow: 148,
            org: 1,
            definition: 966,
            call,
            token:
              call.event === 'connect' ? decrypt(wa.access_token) : undefined,
          },
          key
        )
        const reply = await fetch(endpoint, {
          method: 'POST',
          body,
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
          headers: { 'Content-Type': 'application/octet-stream' },
        })
        if (reply.status !== 204) throw new Error('Test handoff unavailable')
      }
    }
}
