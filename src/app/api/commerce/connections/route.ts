import { validateFields } from '@/lib/commerce/custom';
import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedAppOrigin } from '@/lib/backend/origin';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireUsableSubscription } from '@/lib/billing/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { targets, type Target } from '@/lib/commerce/connectors';
import { config, destination, authorize, hash } from '@/lib/commerce/oauth';
import { rule, selection } from '@/lib/commerce/bulk';
import { person, validId } from '@/lib/commerce/records';
import { runPair } from '@/lib/commerce/sync';
const bad = (error: string, status = 400) =>
  NextResponse.json({ error }, { status });
export async function GET(req: Request) {
  try {
    const { accountId } = await requireRole('owner');
    const db = supabaseAdmin();
    const params = new URL(req.url).searchParams;
    const page = Number(params.get('page') || 0);
    if (
      !Number.isSafeInteger(page) ||
      page < 0 ||
      page > Number.MAX_SAFE_INTEGER / 100 - 1
    )
      return bad('Invalid page.');
    const fields = await db
      .from('custom_fields')
      .select('id,field_name')
      .eq('account_id', accountId)
      .eq('field_type', 'text')
      .order('field_name');
    if (fields.error) return bad('Fields unavailable', 503);
    const rows = await db
      .from('connector_accounts')
      .select('id,provider,destination,auto_domain,field_map,custom_map')
      .eq('account_id', accountId);
    if (rows.error) return bad('Connections unavailable', 503);
    const connections = await Promise.all(
      (rows.data || []).map(async (c) => {
        const offset = params.get('provider') === c.provider ? page * 100 : 0;
        const batch = await db
          .from('connector_batches')
          .select('id,state,operation,scanned,queued,domain,started_at')
          .eq('connection_id', c.id)
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (batch.error) throw Error();
        const pairs = await db
          .from('connector_pairs')
          .select(
            'id,contact_id,remote_id,status,checked_at,field_map,custom_map',
            { count: 'exact' }
          )
          .eq('connection_id', c.id)
          .order('id')
          .range(offset, offset + 99);
        if (pairs.error) throw Error();
        const ids = pairs.data.map((pair) => pair.contact_id);
        const pageContacts = ids.length
          ? await db
              .from('contacts')
              .select('id,name,email')
              .eq('account_id', accountId)
              .in('id', ids)
          : { data: [], error: null };
        if (pageContacts.error) throw Error();
        return {
          ...c,
          pageContacts: pageContacts.data,
          pairs: pairs.data,
          page: offset / 100,
          total: pairs.count,
          batch: batch.data,
        };
      })
    );
    return NextResponse.json(
      {
        fields: fields.data,
        connections,
        available: targets.filter((p) => {
          try {
            config(p);
            return true;
          } catch {
            return false;
          }
        }),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    return toErrorResponse(e);
  }
}
export async function POST(req: NextRequest) {
  if (
    !req.headers.get('origin') ||
    !isAllowedAppOrigin(req) ||
    !req.headers.get('content-type')?.includes('application/json')
  )
    return bad('Forbidden', 403);
  try {
    const ctx = await requireRole('owner');
    const { accountId, userId } = ctx;
    const input = await req.json();
    const provider: Target = input.provider;
    if (!targets.includes(provider)) return bad('Invalid provider');
    const db = supabaseAdmin();
    const { data: c, error } = await db
      .from('connector_accounts')
      .select('id,owner_id,field_map,destination,custom_map')
      .eq('account_id', accountId)
      .eq('provider', provider)
      .maybeSingle();
    if (error) return bad('Connections unavailable', 503);
    const ok = NextResponse.json({ ok: true });
    const busy = () =>
      bad('Connection changed or busy. Refresh and retry.', 409);
    const renew =
      input.action === 'renew' &&
      provider === 'Zoho' &&
      c &&
      c.id === input.connection &&
      c.owner_id === userId;
    if ((input.action === 'connect' && !c) || renew) {
      await requireUsableSubscription(ctx);
      const state = randomBytes(32).toString('base64url'),
        verifier = randomBytes(48).toString('base64url');
      try {
        const d = destination(
          provider,
          renew ? c.destination : String(input.destination || '').trim()
        );
        const response = NextResponse.json({
          url: authorize(provider, d, state, verifier),
        });
        const row = await db.from('connector_states').insert({
          account_id: accountId,
          owner_id: userId,
          provider,
          destination: d,
          renew_id: renew ? c.id : null,
          digest: hash(state + ':' + verifier),
        });
        if (row.error) return busy();
        response.cookies.set('atira_connector', verifier, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          maxAge: 600,
          path: '/api/commerce/connections/callback',
        });
        return response;
      } catch {
        return bad('Check provider configuration and destination.');
      }
    }
    if (!c || c.id !== input.connection) return busy();
    if (input.action === 'disconnect') {
      const removed = await db
        .from('connector_accounts')
        .delete()
        .eq('id', c.id)
        .eq('account_id', accountId)
        .lt('locked_until', new Date().toISOString())
        .select('id')
        .maybeSingle();
      return removed.data ? ok : busy();
    }
    if (c.owner_id !== userId)
      return bad('Reconnect with your own account.', 403);
    if (input.action === 'unlink' || input.action === 'remap') {
      if (input.action === 'remap') await requireUsableSubscription(ctx);
      const lock = new Date(Date.now() + 30000).toISOString();
      const claim = await db
        .from('connector_accounts')
        .update({ locked_until: lock })
        .eq('id', c.id)
        .lt('locked_until', new Date().toISOString())
        .select('id')
        .maybeSingle();
      if (!claim.data) return busy();
      try {
        if (input.action === 'remap') {
          const reset = await db
            .from('connector_pairs')
            .update({
              custom_map: c.custom_map,
              baseline: null,
              status: 'Pending',
              due: new Date().toISOString(),
            })
            .eq('connection_id', c.id)
            .eq('id', input.pair)
            .not('remote_id', 'like', 'pending:%')
            .select('id')
            .maybeSingle();
          return reset.data ? ok : busy();
        }
        const result = await db
          .from('connector_pairs')
          .delete()
          .eq('connection_id', c.id)
          .eq('id', input.pair)
          .select('id')
          .maybeSingle();
        return result.data ? ok : busy();
      } finally {
        await db
          .from('connector_accounts')
          .update({ locked_until: new Date().toISOString() })
          .eq('id', c.id)
          .eq('locked_until', lock);
      }
    }
    await requireUsableSubscription(ctx);
    if (input.action === 'stopBatch') {
      const stopped = await db
        .from('connector_batches')
        .update({ state: 'Stopped' })
        .eq('id', input.batch)
        .eq('connection_id', c.id)
        .eq('state', 'Running')
        .select('id')
        .maybeSingle();
      return stopped.data ? ok : busy();
    }
    if (input.action === 'createAll' || input.action === 'syncAll') {
      let domain;
      try {
        domain = rule(input.domain ?? '', 'standard').auto_domain;
      } catch {
        return bad('Enter an exact email domain.');
      }
      if (
        input.confirm !== provider ||
        (!domain && input.action === 'createAll' && input.all !== true)
      )
        return bad('Confirm the destination and audience.');
      const result = await db.from('connector_batches').insert({
        connection_id: c.id,
        operation: input.action,
        domain: input.action === 'createAll' ? domain : null,
        field_map: c.field_map,
        custom_map: c.custom_map,
      });
      return result.error ? busy() : ok;
    }
    if (input.action === 'rule') {
      let fields;
      try {
        const available = await db
          .from('custom_fields')
          .select('id')
          .eq('account_id', accountId)
          .eq('field_type', 'text');
        if (available.error || !available.data)
          return bad('Fields unavailable', 503);
        const custom_map = validateFields(
          provider,
          input.custom ?? c.custom_map,
          new Set(available.data.map((x) => x.id))
        );
        fields = { ...rule(input.domain, input.mapping), custom_map };
      } catch {
        return bad(
          'Check the domain and mappings. Use distinct supported field names or columns.'
        );
      }
      const result = await db
        .from('connector_accounts')
        .update(fields)
        .eq('id', c.id)
        .eq('owner_id', userId)
        .lt('locked_until', new Date().toISOString())
        .select('id')
        .single();
      return result.data ? ok : busy();
    }
    if (input.action === 'create' || input.action === 'bulk') {
      let ids;
      try {
        ids = selection(input.ids);
      } catch {
        return bad('Choose 1–50 distinct records.');
      }
      if (input.action === 'bulk') {
        const queued = await db
          .from('connector_pairs')
          .update({ due: new Date().toISOString() })
          .eq('connection_id', c.id)
          .in('id', ids)
          .not('remote_id', 'like', 'pending:%')
          .select('id');
        return queued.error
          ? busy()
          : NextResponse.json({ queued: queued.data?.length ?? 0 });
      }
      const rows = await ctx.supabase
        .from('contacts')
        .select('id,name,email')
        .eq('account_id', accountId)
        .in('id', ids);
      if (rows.error || rows.data?.length !== ids.length)
        return bad('Contact unavailable.');
      try {
        const emails = rows.data.map((x) => person(x.name, x.email).email);
        if (new Set(emails).size !== emails.length) throw Error();
      } catch {
        return bad('Each contact needs a name and a distinct valid email.');
      }
      const queued = await db
        .from('connector_pairs')
        .insert(
          ids.map((contact_id) => ({
            connection_id: c.id,
            contact_id,
            remote_id: 'pending:' + contact_id,
            status: 'Queued',
            field_map: c.field_map,
            custom_map: c.custom_map,
          }))
        )
        .select('id');
      if (queued.error || !queued.data) return busy();
      return NextResponse.json({ queued: queued.data.length });
    }
    let pair = input.pair;
    if (input.action === 'link') {
      const remote =
        provider === 'Google Sheets' ? input.contact : input.remote;
      if (typeof remote !== 'string' || !validId(provider, remote))
        return bad('Check the contact record ID.');
      const local = await ctx.supabase
        .from('contacts')
        .select('id')
        .eq('account_id', accountId)
        .eq('id', input.contact)
        .maybeSingle();
      if (!local.data) return bad('Contact unavailable.');
      const linked = await db
        .from('connector_pairs')
        .insert({
          connection_id: c.id,
          contact_id: local.data.id,
          remote_id: remote,
          field_map: c.field_map,
          custom_map: c.custom_map,
        })
        .select('id')
        .single();
      if (!linked.data)
        return bad('Cannot link this pair. Check existing links.');
      pair = linked.data.id;
    } else if (input.action !== 'sync') return bad('Unknown operation');
    return (await runPair(db, c.id, pair)) || input.action === 'link'
      ? ok
      : busy();
  } catch (e) {
    return toErrorResponse(e);
  }
}
