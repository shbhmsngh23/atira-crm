import { afterEach, it, expect, vi } from 'vitest'
import { sendMessengerText } from '@/lib/messenger/send'
import { sendInstagramText } from '@/lib/instagram/send'
import { createAdminClient } from '@/lib/backend/server'

vi.mock('@/lib/backend/server', () => ({createAdminClient: vi.fn()}))
vi.mock('@/lib/whatsapp/encryption', () => ({decrypt: () => 'test'}))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it.each(['instagram','messenger'])('requires a manual confirmation and sends a tagged %s reply', async channel => {
  vi.stubEnv('META_HUMAN_AGENT_APPROVED','false')
  vi.stubEnv('META_HUMAN_AGENT_TEST_THREAD','thread')
  const graph = vi.fn().mockResolvedValue({ok:true,json:async()=>({message_id:'sent'})})
  vi.stubGlobal('fetch',graph)
  const db = {from(table:string) {
    const q = {
      select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,update:()=>q,insert:()=>({}),
      single:()=>({data:{channel,contacts:{[channel+'_scoped_user_id']:'recipient'}}}),
      maybeSingle:()=>({data:table==='messages' ? {created_at:new Date(Date.now()-36*3600000).toISOString()} :
        {page_id:'page',instagram_account_id:'ig',status:'connected',access_token:'test'}})
    }
    return q
  }}
  vi.mocked(createAdminClient).mockReturnValue(db as unknown as ReturnType<typeof createAdminClient>)
  const send = channel==='instagram' ? sendInstagramText : sendMessengerText
  const args = ['account','thread','Your delivery is scheduled','agent'] as const
  await expect(send(...args)).rejects.toThrow(/Confirm/)
  await expect(send(...args,{aiGenerated:true,humanSupport:true})).rejects.toThrow(/24 hours/)
  expect(graph).not.toHaveBeenCalled()
  await expect(send(...args,{humanSupport:true})).resolves.toBe('sent')
  const payload = JSON.parse(graph.mock.calls[0][1].body)
  expect(payload.tag).toBe('HUMAN_AGENT')
  if (channel==='messenger') expect(payload.messaging_type).toBe('MESSAGE_TAG')
})
