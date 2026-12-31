export interface ReportMessage {
  id: string
  conversation_id: string
  sender_id: string | null
  sender_type: string
  created_at: string
  status: string
  conversations: {channel: string} | {channel: string}[] | null
}

export function teamReport(messages: ReportMessage[], people: Map<string,string>) {
  const pending = new Map<string, number>()
  const rows = new Map<string, {
    channel: string; operator: string; replies: number; failed: number; chats: Set<string>; times: number[]
  }>()
  for (const msg of messages) {
    const id = msg.conversation_id
    const time = Date.parse(msg.created_at)
    if (msg.sender_type === 'customer') {
      if (!pending.has(id)) pending.set(id, time)
      continue
    }
    if (!['agent','bot'].includes(msg.sender_type)) continue
    const conv = Array.isArray(msg.conversations) ? msg.conversations[0] : msg.conversations
    const channel = conv?.channel || 'whatsapp'
    const bot = msg.sender_type === 'bot'
    const key = channel + '/' + (bot ? 'bot' : msg.sender_id || 'unassigned')
    const operator = bot ? 'Automation' : people.get(msg.sender_id || '') || (msg.sender_id ? 'Former teammate' : 'Unattributed')
    const row = rows.get(key) ?? { channel, operator, replies: 0, failed: 0, chats: new Set<string>(), times: [] as number[] }
    rows.set(key,row)
    if (msg.status === 'failed') { row.failed++; continue }
    if (!['sent','delivered','read'].includes(msg.status)) continue
    row.replies++
    row.chats.add(id)
    const start = pending.get(id)
    if (start !== undefined && time >= start) {
      row.times.push((time-start)/1000)
      pending.delete(id)
    }
  }
  return Array.from(rows.values(), r => {
    const sorted = r.times.sort((a,b) => a-b)
    const n = sorted.length
    return {
      timedReplies: n,
      medianSeconds: n ? Math.round((sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)])/2) : null,
      p90Seconds: n ? Math.round(sorted[Math.ceil(n * 0.9)-1]) : null,
      withinFiveMinutes: n ? Math.round(sorted.filter(s=>s<=300).length * 100 / n) : null,
      operator:r.operator, channel:r.channel, conversations:r.chats.size, replies:r.replies, failed:r.failed,
      averageSeconds:r.times.length ? Math.round(r.times.reduce((a,b)=>a+b,0)/r.times.length) : null,
    }
  }).sort((a,b) => b.replies-a.replies)
}

export function reportCsv(rows: ReturnType<typeof teamReport>) {
  const quote = (value:string | number | null) => {
    const raw = String(value ?? '')
    return '"' + (/^\s*[=+@-]/.test(raw) ? "'" : '') + raw.replaceAll('"','""') + '"'
  }
  return ['Operator,Channel,Conversations,Replies,Failed,Average response seconds,Timed replies,Median seconds,P90 seconds,Within 5 minutes (%)',
    ...rows.map(r => [r.operator,r.channel,r.conversations,r.replies,r.failed,r.averageSeconds,r.timedReplies,r.medianSeconds,r.p90Seconds,r.withinFiveMinutes].map(quote).join(','))
  ].join('\r\n')
}
