import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { humanAgentEnabled } from '@/lib/meta/reply-window'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const id = new URL(request.url).searchParams.get('id')
    if (!id || !humanAgentEnabled(id)) return Response.json({enabled:false}, {headers:{'Cache-Control':'private, no-store'}})
    const { data } = await supabase.from('conversations').select('channel')
      .eq('id', id).eq('account_id', accountId).maybeSingle()
    return Response.json({ enabled: data?.channel === 'instagram' || data?.channel === 'messenger' },
      {headers:{'Cache-Control':'private, no-store'}})
  } catch (error) {
    return toErrorResponse(error)
  }
}
