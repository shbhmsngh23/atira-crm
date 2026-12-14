'use client'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/backend/client'
import { teamReport, reportCsv, type ReportMessage } from '@/lib/dashboard/team-report'
import { Button } from '@/components/ui/button'
import { Download } from 'lucide-react'

export function TeamReport() {
  const [days, setDays] = useState(7)
  const [run, setRun] = useState(0)
  const [report, setReport] = useState<ReturnType<typeof teamReport> | null>(null)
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
      setReport(teamReport(rows.reverse(), new Map(people.data.map(p => [p.user_id, p.full_name]))))
      setLimited(rows.length >= limit)
    }
    void load().catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [days,run])

  const reload = (next: number) => {
    setReport(null); setError(false); setLimited(false); setDays(next); setRun(n=>n+1)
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
      <div className="flex items-center gap-2">
        <select aria-label="Report period" className="rounded-md border bg-background px-2 py-1.5 text-sm" value={days} onChange={e=>reload(Number(e.target.value))}>
          {[7,30,90].map(n=><option key={n} value={n}>Last {n} days</option>)}
        </select>
        <Button size="sm" variant="outline" onClick={download} disabled={!report?.length}><Download className="size-4"/>Export CSV</Button>
      </div>
    </div>
    <p className="mt-1 text-xs text-muted-foreground">Response time runs from the first unanswered customer message to the next successful reply in this period. {limited && 'Showing the latest 20,000 messages.'}</p>
    {error ? <Button variant="link" onClick={()=>reload(days)}>Report unavailable. Retry</Button> : !report ? <p role="status" className="mt-4 text-sm">Loading replies…</p> : !report.length ? <p className="mt-4 text-sm text-muted-foreground">No replies for this period.</p> :
    <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm tabular-nums">
      <thead><tr className="text-xs text-muted-foreground">{['Operator','Channel','Chats','Replies','Failed','Avg. response'].map(h=><th className="whitespace-nowrap px-2 py-2 font-medium" key={h}>{h}</th>)}</tr></thead>
      <tbody>{report.map((r,i)=><tr className="border-t" key={i}>{[r.operator,r.channel === 'whatsapp' ? 'WhatsApp' : r.channel === 'instagram' ? 'Instagram' : 'Messenger',r.conversations,r.replies,r.failed,r.averageSeconds == null ? '—' : r.averageSeconds < 60 ? r.averageSeconds + 's' : Math.round(r.averageSeconds/60) + 'm'].map((v,n)=><td key={n} className="whitespace-nowrap px-2 py-3">{v}</td>)}</tr>)}</tbody>
    </table></div>}
  </section>
}
