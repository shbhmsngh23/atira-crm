import { summarizeDays } from '@/lib/dashboard/meta-days';
import type { NextRequest } from 'next/server';
import { isAllowedAppOrigin } from '@/lib/backend/origin';
import { createAdminClient } from '@/lib/backend/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { requireUsableSubscription } from '@/lib/billing/server';
import { validCost } from '@/lib/dashboard/returns';
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (status: number) =>
  Response.json({ error: 'Campaign report unavailable' }, { status });
async function handle(req: NextRequest) {
  try {
    const write = req.method === 'POST';
    if (
      write &&
      (!isAllowedAppOrigin(req) ||
        !req.headers.get('content-type')?.startsWith('application/json'))
    )
      return fail(403);
    const { accountId, userId, supabase } = await requireRole('admin');
    await requireUsableSubscription({ accountId, supabase });
    const id = req.nextUrl.searchParams.get('campaign') ?? '';
    const days = Number(req.nextUrl.searchParams.get('days'));
    if (!uuid.test(id) || ![1, 7, 30].includes(days)) return fail(400);
    const db = createAdminClient();
    const source = await db
      .from('broadcasts')
      .select('id,sent_count,delivered_count')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (source.error) return fail(503);
    if (!source.data) return fail(404);
    if (write) {
      const body = await req.json().catch(() => null);
      if (
        !validCost(body?.amount, body?.currency) ||
        !(
          body.revision === null ||
          (typeof body.revision === 'string' && uuid.test(body.revision))
        )
      )
        return fail(400);
      const change = {
        amount: body.amount,
        currency: body.currency,
        recorded_by: userId,
        revision: crypto.randomUUID(),
        recorded_at: new Date().toISOString(),
      };
      const table = db.from('campaign_spend');
      const save = await (
        body.revision === null
          ? table.insert({ ...change, campaign: id, workspace: accountId })
          : table
              .update(change)
              .eq('workspace', accountId)
              .eq('campaign', id)
              .eq('revision', body.revision)
      )
        .select('revision')
        .maybeSingle();
      if (save.error && save.error.code !== '23505') return fail(503);
      if (!save.data) return fail(409);
      return Response.json({ saved: true });
    }
    const [store, spend, report, daysResult] = await Promise.all([
      db
        .from('commerce_stores')
        .select('account_id')
        .eq('account_id', accountId)
        .maybeSingle(),
      db
        .from('campaign_spend')
        .select('currency,amount,revision,recorded_at')
        .eq('workspace', accountId)
        .eq('campaign', id)
        .maybeSingle(),
      db.rpc('campaign_returns', {
        tenant: accountId,
        source_id: id,
        lookback: days,
      }),
      db.rpc('campaign_metric_days', { tenant: accountId, source_id: id }),
    ]);
    if (store.error || spend.error || report.error) return fail(503);
    const daily = daysResult.error ? [] : (daysResult.data ?? []);
    const summary = summarizeDays(
      daily,
      source.data.sent_count,
      source.data.delivered_count
    );
    const meta = {
      ...summary,
      checked:
        daily
          .map((r: { checked: string | null }) => r.checked)
          .filter(Boolean)
          .sort()[0] ?? null,
    };
    return Response.json(
      { meta, connected: !!store.data, spend: spend.data, rows: report.data },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
export const GET = handle;
export const POST = handle;
