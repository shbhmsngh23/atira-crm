import { expect,it } from 'vitest'
import {teamReport,reportCsv} from './team-report'

const event = (s:number,sender_type:string,status='sent',channel='whatsapp')=>({
  id:String(s),conversation_id:'c',sender_id:'u',sender_type,status,
  created_at:new Date(s*1000).toISOString(),conversations:[{channel}],
})
it('times responses from the first unanswered message and excludes failures and notes',()=>{
  const rows = teamReport([event(1,'customer'),event(4,'customer'),event(5,'agent','failed'),event(6,'note'),event(20,'agent','delivered'),event(22,'agent','read')],new Map([['u','A']]))
  expect(rows).toEqual([{operator:'A',channel:'whatsapp',replies:2,failed:1,conversations:1,averageSeconds:19,timedReplies:1,medianSeconds:19,p90Seconds:19,withinFiveMinutes:100}])
})
it('separates bots from operators and escapes CSV formulae and delimiters',()=>{
  const rows=teamReport([event(0,'bot'),event(2,'agent','read','messenger')],new Map([['u','=user,"unsafe"']]))
  expect(rows).toHaveLength(2)
  expect(rows[0].operator).toBe('Automation')
  expect(reportCsv(rows)).toContain("\"'=user,\"\"unsafe\"\"\"")
})

it('measures timed replies separately from unsolicited messages and exports tail latency',()=>{
  const messages = [event(0,'agent')]
  for (const [i,delay] of [0,10,20,30,40,50,60,70,300,999].entries()) {
    const start = i*1200+1
    messages.push(event(start,'customer'),event(start+delay,'agent'))
  }
  messages.push(event(15000,'customer'))
  const report = teamReport(messages,new Map())
  expect(report[0]).toMatchObject({replies:11,timedReplies:10,medianSeconds:45,p90Seconds:300,withinFiveMinutes:90})
  expect(reportCsv(report)).toContain('"10","45","300","90"')
})
it('does not report a zero response time without any timed replies',()=>{
  expect(teamReport([event(1,'agent')],new Map())[0]).toMatchObject({
    timedReplies:0, medianSeconds:null,p90Seconds:null,withinFiveMinutes:null,
  })
})

import {serviceReport,serviceCsv} from './service-report'
it('uses UTC request cohorts, ignores failed replies and times across midnight',()=>{
 const report=serviceReport([event(86300,'customer'),event(86390,'customer'),event(86401,'bot','failed'),event(86600,'agent'),event(86601,'bot')],5,87000000)
 expect(report.days[0]).toMatchObject({requests:1,answered:1,within:1,inbound:2,human:0})
 expect(report.days[1]).toMatchObject({failed:1,human:1,automated:1,answered:0})
 expect(report.peakHour).toBe(23)
 expect(serviceCsv(report,5)).toContain('1970-01-01,2,1,1,1,0,0,0,0,0')
})
it('distinguishes overdue and recent requests and excludes pending sends and events at cutoff',()=>{
 const report=serviceReport([event(1,'customer'),event(5,'agent','pending'),{...event(900,'customer'),conversation_id:'b'},event(1000,'bot')],5,1000000)
 expect(report.total).toMatchObject({waiting:2,overdue:1,answered:0,within:0,automated:0})
 expect(serviceReport([],5,100).peakHour).toBeNull()
})
