import { NextResponse } from 'next/server'
import { requirePlatformAdmin } from '@/lib/admin/auth'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    await requirePlatformAdmin()
    const { data, error } = await supabaseAdmin().from('ai_credit_packages')
      .select('id, name, amount_paise, credits, is_active, sort_order, updated_at')
      .order('sort_order').order('amount_paise')
    if (error) throw error
    return NextResponse.json({ packages: data ?? [] })
  } catch (error) { return toErrorResponse(error) }
}

export async function POST(request: Request) {
  try {
    await requirePlatformAdmin()
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const amount = Number(body.amount_paise)
    const credits = Number(body.credits)
    const sortOrder = Number(body.sort_order)
    if (!name || name.length > 80 || !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(credits) || credits <= 0) {
      return NextResponse.json({ error: 'Provide a name, positive INR amount in paise, and positive credit quantity' }, { status: 400 })
    }
    const values = {
      name,
      amount_paise: amount,
      credits,
      sort_order: Number.isSafeInteger(sortOrder) ? Math.max(0, sortOrder) : 0,
      is_active: body.is_active !== false,
      updated_at: new Date().toISOString(),
    }
    const db = supabaseAdmin()
    const { error } = typeof body.id === 'string' && body.id
      ? await db.from('ai_credit_packages').update(values).eq('id', body.id)
      : await db.from('ai_credit_packages').insert(values)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) { return toErrorResponse(error) }
}
