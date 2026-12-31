'use client'
import { AdSources } from "./ad-sources"
import { ServiceReport } from './service-report'
import { useEffect, useState, useMemo } from 'react'
import { createClient } from '@/lib/backend/client'
import { teamReport, reportCsv, type ReportMessage } from '@/lib/dashboard/team-report'
import { Button } from '@/components/ui/button'
import { handovers } from '@/lib/dashboard/handovers'
import { Download } from 'lucide-react'

function duration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return seconds + 's'
  return Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's'
}

export function TeamReport() {
  const [routing,setRouting]=useState<ReturnType<typeof handovers>|null>(null)
  const [days, setDays] = useState(7)
  const [run, setRun] = useState(0)
  const [channel,setChannel]=useState('all')
  const [snapshot,setSnapshot]=useState<{rows:ReportMessage[],people:Map<string,string>,until:number}|null>(null)
  const filtered=useMemo(()=>snapshot?.rows.filter(row=>channel==='all'||(Array.isArray(row.conversations)?row.conversations[0]:row.conversations)?.channel===channel),[snapshot,channel])
  const report=useMemo(()=>snapshot&&filtered?teamReport(filtered,snapshot.people):null,[snapshot,filtered])
  const [error, setError] = useState(false)
  const [limited, setLimited] = useState(false)
  useEffect(() => {
    let live = true
    const load = async () => {
      const db = createClient()
      const until = Date.now()
      const from = new Date(until - days * 86400000).toISOString()
      const people = await db.from('profiles').select('user_id,full_name')
      if (people.error) throw people.error
      const rows: ReportMessage[] = []
      const limit = 20000
      while (live && rows.length < limit) {
        const page = await db.from('messages')
          .select('id,conversation_id,sender_id,sender_type,created_at,status,conversations!inner(channel)')
          .gte('created_at',from).lt('created_at',new Date(until).toISOString())
          .order('created_at', { ascending:false }).order('id', { ascending:false })
          .range(rows.length,rows.length + 499)
        if (page.error) throw page.error
        if (!page.data.length) break
        rows.push(...page.data)
        if (page.data.length < 500) break
      }
      if (!live) return
      setSnapshot({rows:rows.reverse(),until,people:new Map(people.data.map(p => [p.user_id, p.full_name]))})
      setLimited(rows.length >= limit)
    }
    void load().catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [days,run])

  useEffect(()=>{
    let live=true
    const db=createClient()
    const until=Date.now()
    const load=async()=>{
      const rows:{conversation_id:string;mode:string;created_at:string}[]=[]
      while(live){
        const {data,error}=await db.from('reply_history').select('conversation_id,mode,created_at,id')
          .gte('created_at',new Date(until-days*86400000).toISOString()).lt('created_at',new Date(until).toISOString())
          .order('created_at').order('id').range(rows.length,rows.length+499)
        if(error||!data||rows.length+data.length>20000)return
        rows.push(...data)
        if(data.length<500)break
      }
      if(live&&rows.length)setRouting(handovers(rows))
    }
    void load().catch(()=>{})
    return ()=>{live=false}
  },[days,run])
  const reload = (next: number) => {
    setRouting(null); setSnapshot(null); setError(false); setLimited(false); setDays(next); setRun(n=>n+1)
  }
  function download() {
    if (!report) return
    const url = URL.createObjectURL(new Blob([reportCsv(report)], {type:'text/csv;charset=utf-8'}))
    const a = document.createElement('a')
    a.href = url
    a.download = 'atira-team-' + days + 'd.csv'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <section className="rounded-xl border bg-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">Team performance</h2>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Report channel" className="rounded-md border bg-background px-2 py-1.5 text-sm" value={channel} onChange={e=>setChannel(e.target.value)}>
          <option value="all">All channels</option><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="messenger">Messenger</option>
        </select>
        <select aria-label="Report period" className="rounded-md border bg-background px-2 py-1.5 text-sm" value={days} onChange={e=>reload(Number(e.target.value))}>
          {[7,30,90].map(n=><option key={n} value={n}>Last {n} days</option>)}
        </select>
        <Button size="sm" variant="outline" onClick={download} disabled={!report?.length}><Download className="size-4"/>Export CSV</Button>
      </div>
    </div>
    <p className="mt-1 text-xs text-muted-foreground">Response time runs from the first unanswered customer message to the next successful reply in this period. P90 shows how long it took to answer 90% of timed requests. Unanswered requests are excluded. {limited && 'Showing the latest 20,000 messages.'}</p>
    {snapshot && filtered && <ServiceReport rows={filtered} until={snapshot.until} channel={channel}/>}
    {routing&&channel==='all'&&<div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Handover activity">
      {Object.entries({'Queued for a human':routing.requests,'Picked up from queue':routing.assigned,'Median pickup':routing.medianMinutes===null?'—':routing.medianMinutes+' min','Resolutions':routing.resolutions}).map(([label,value])=><div key={label} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>)}
      <p className="col-span-full text-xs text-muted-foreground">Counts transitions in this period. Pickup times include only requests queued and assigned during the period.</p>
    </div>}
    {error ? <Button variant="link" onClick={()=>reload(days)}>Report unavailable. Retry</Button> : !report ? <p role="status" className="mt-4 text-sm">Loading replies…</p> : !report.length ? <p className="mt-4 text-sm text-muted-foreground">No replies for this period.</p> :
    <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm tabular-nums">
      <thead><tr className="text-xs text-muted-foreground">{['Operator','Channel','Chats','Replies','Failed','Avg. response','Timed replies','Median','P90','Within 5 min'].map(h=><th className="whitespace-nowrap px-2 py-2 font-medium" key={h}>{h}</th>)}</tr></thead>
      <tbody>{report.map((r,i)=><tr className="border-t" key={i}>{[r.operator,r.channel === 'whatsapp' ? 'WhatsApp' : r.channel === 'instagram' ? 'Instagram' : 'Messenger',r.conversations,r.replies,r.failed,duration(r.averageSeconds),r.timedReplies,duration(r.medianSeconds),duration(r.p90Seconds),r.withinFiveMinutes === null ? '—' : r.withinFiveMinutes + '%'].map((v,n)=><td key={n} className="whitespace-nowrap px-2 py-3">{v}</td>)}</tr>)}</tbody>
    </table></div>}
    {(channel==='all'||channel==='whatsapp')&&<AdSources days={days} run={run} />}
  </section>
}
