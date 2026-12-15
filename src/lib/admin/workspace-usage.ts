import { supabaseAdmin } from '@/lib/flows/admin-client'

export function creditTotals(entries: { reason: string; delta_credits: number | string }[]) {
  const totals = { purchased: 0, spent: 0 }
  for (const entry of entries) {
    const delta = Number(entry.delta_credits)
    if (entry.reason === 'purchase') totals.purchased += delta
    if (entry.reason === 'auto_reply' || entry.reason === 'draft') totals.spent -= delta
  }
  return totals
}

// Caller must first enforce platform administration. Read only billing metadata.
export async function workspaceUsage(id: string) {
  const db = supabaseAdmin()
  const end = new Date()
  const start = new Date(end.getTime() - 30 * 86400000).toISOString()
  const until = end.toISOString()
  async function ledger() {
    const totals = { purchased: 0, spent: 0 }
    for (let offset = 0; offset < 50000;) {
      const { data, error } = await db.from('ai_credit_ledger')
        .select('reason,delta_credits').eq('account_id', id).gte('created_at', start).lt('created_at', until)
        .order('created_at').order('id').range(offset, offset + 499)
      if (error || !data) throw new Error('Ledger unavailable')
      if (!data.length) return totals
      const part = creditTotals(data)
      totals.purchased += part.purchased
      totals.spent += part.spent
      offset += data.length
    }
    throw new Error('Ledger report too large')
  }
  async function messages(channel: string, inbound: boolean) {
    const query = db.from('messages').select('id,conversations!inner(account_id,channel)', { count: 'exact', head: true })
      .eq('conversations.account_id', id).eq('conversations.channel', channel)
      .gte('created_at', start).lt('created_at', until)
    const result = await (inbound ? query.eq('sender_type', 'customer')
      : query.in('sender_type', ['agent', 'bot']).in('status', ['sent', 'delivered', 'read']))
    return result.error ? null : result.count
  }
  async function ai(source: string) {
    const result = await db.from('ai_usage_log').select('id', { count: 'exact', head: true })
      .eq('account_id', id).eq('key_source', source).gte('created_at', start).lt('created_at', until)
    return result.error ? null : result.count
  }
  const [wallet, credits, platform, byok, channels] = await Promise.all([
    db.from('ai_credit_balances').select('balance_credits,reserved_credits').eq('account_id', id).maybeSingle(),
    ledger().catch(() => null), ai('platform'), ai('byok'),
    Promise.all(['whatsapp', 'instagram', 'messenger'].map(async channel => {
      const [inbound, outbound] = await Promise.all([messages(channel, true), messages(channel, false)])
      return { channel, inbound, outbound }
    })),
  ])
  return { start, until, credits, platform, byok, channels,
    available: wallet.error ? null : Number(wallet.data?.balance_credits ?? 0) - Number(wallet.data?.reserved_credits ?? 0),
    reserved: wallet.error ? null : Number(wallet.data?.reserved_credits ?? 0) }
}
