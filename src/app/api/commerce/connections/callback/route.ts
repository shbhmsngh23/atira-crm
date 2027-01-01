import { record } from '@/lib/commerce/records';
import { NextResponse, type NextRequest } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import { requireUsableSubscription } from '@/lib/billing/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { encrypt } from '@/lib/whatsapp/encryption';
import { callback, exchange, hash } from '@/lib/commerce/oauth';
export async function GET(req: NextRequest) {
  const finish = (status: string, provider?: string) => {
    const redirect = new URL('/commerce?connector=' + status, callback());
    if (provider) redirect.searchParams.set('provider', provider);
    const res = NextResponse.redirect(redirect);
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set('Cache-Control', 'no-store');
    res.cookies.set('atira_connector', '', {
      maxAge: 0,
      path: '/api/commerce/connections/callback',
    });
    return res;
  };
  try {
    const ctx = await requireRole('owner');
    const verifier = req.cookies.get('atira_connector')?.value,
      state = req.nextUrl.searchParams.get('state'),
      code = req.nextUrl.searchParams.get('code');
    if (!verifier || !state || !code) return finish('failed');
    const db = supabaseAdmin();
    const { data } = await db
      .from('connector_states')
      .delete()
      .eq('account_id', ctx.accountId)
      .eq('owner_id', ctx.userId)
      .eq('digest', hash(state + ':' + verifier))
      .gt('expires_at', new Date().toISOString())
      .select('provider,destination,renew_id')
      .maybeSingle();
    if (!data) return finish('failed');
    await requireUsableSubscription(ctx);
    const tokens = await exchange(data.provider, data.destination, {
      code,
      verifier,
    });
    if (data.renew_id) {
      if (data.provider !== 'Zoho') return finish('failed');
      // A previously linked Zoho contact must be readable in the new grant.
      const proof = await db
        .from('connector_pairs')
        .select('remote_id')
        .eq('connection_id', data.renew_id)
        .not('remote_id', 'like', 'pending:%')
        .limit(1)
        .maybeSingle();
      if (!proof.data) return finish('failed');
      await record('Zoho', data.destination, proof.data.remote_id, tokens);
      const saved = await db
        .from('connector_accounts')
        .update({ credentials: encrypt(JSON.stringify(tokens)) })
        .eq('id', data.renew_id)
        .eq('provider', 'Zoho')
        .eq('destination', data.destination)
        .eq('owner_id', ctx.userId)
        .eq('account_id', ctx.accountId)
        .lt('locked_until', new Date().toISOString())
        .select('id')
        .single();
      return finish(saved.data ? 'connected' : 'failed', data.provider);
    }
    const { error } = await db.from('connector_accounts').insert({
      provider: data.provider,
      destination: data.destination,
      account_id: ctx.accountId,
      owner_id: ctx.userId,
      credentials: encrypt(JSON.stringify(tokens)),
    });
    return finish(error ? 'failed' : 'connected', data.provider);
  } catch {
    return finish('failed');
  }
}
