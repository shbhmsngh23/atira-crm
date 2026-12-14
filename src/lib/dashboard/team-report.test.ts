import { expect,it } from 'vitest'
import {teamReport,reportCsv} from './team-report'

const event = (s:number,sender_type:string,status='sent',channel='whatsapp')=>({
  id:String(s),conversation_id:'c',sender_id:'u',sender_type,status,
  created_at:new Date(s*1000).toISOString(),conversations:[{channel}],
})
it('times responses from the first unanswered message and excludes failures and notes',()=>{
  const rows = teamReport([event(1,'customer'),event(4,'customer'),event(5,'agent','failed'),event(6,'note'),event(20,'agent','delivered'),event(22,'agent','read')],new Map([['u','A']]))
  expect(rows).toEqual([{operator:'A',channel:'whatsapp',replies:2,failed:1,conversations:1,averageSeconds:19}])
})
it('separates bots from operators and escapes CSV formulae and delimiters',()=>{
  const rows=teamReport([event(0,'bot'),event(2,'agent','read','messenger')],new Map([['u','=user,"unsafe"']]))
  expect(rows).toHaveLength(2)
  expect(rows[0].operator).toBe('Automation')
  expect(reportCsv(rows)).toContain("\"'=user,\"\"unsafe\"\"\"")
})
