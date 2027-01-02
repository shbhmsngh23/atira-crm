import { GRAPH_API_VERSION } from './meta-api';
import { decrypt } from './encryption';
import type { SupabaseClient } from '@/lib/backend/db-types';
import { loadBillingState } from '@/lib/billing/server';
import type { Metrics, ButtonClick } from '@/lib/dashboard/meta-days';
type Job = {
  workspace: string;
  waba: string;
  template: string;
  day: string;
  lease: string;
};
const count = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
export function parseDay(
  raw: unknown,
  id: string,
  start: number,
  currency: unknown
): Metrics | null {
  if (
    !object(raw) ||
    !Array.isArray(raw.data) ||
    raw.data.length !== 1 ||
    (object(raw.paging) && raw.paging.next)
  )
    return null;
  const group = raw.data[0];
  if (
    !object(group) ||
    group.granularity !== 'DAILY' ||
    group.product_type !== 'cloud_api' ||
    !Array.isArray(group.data_points) ||
    group.data_points.length !== 1
  )
    return null;
  const p = group.data_points[0];
  if (
    !object(p) ||
    String(p.template_id) !== id ||
    p.start !== start ||
    p.end !== start + 86400 ||
    !count(p.sent) ||
    !count(p.delivered)
  )
    return null;
  const cost = Array.isArray(p.cost)
    ? p.cost.filter((x) => x?.type === 'amount_spent')
    : [];
  const value = cost.length === 1 ? cost[0]?.value : null;
  const amount =
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : null;
  const clicks: ButtonClick[] | null = Array.isArray(p.clicked) ? [] : null;
  if (clicks && Array.isArray(p.clicked))
    for (const b of p.clicked) {
      if (!object(b) || !count(b.count)) return null;
      const type = b.type;
      if (
        type === 'url_button' ||
        type === 'quick_reply_button' ||
        type === 'unique_url_button'
      )
        clicks.push({
          type,
          label:
            typeof b.button_content === 'string'
              ? b.button_content.slice(0, 200)
              : 'Unlabelled',
          count: b.count,
        });
    }
  return {
    sent: p.sent,
    delivered: p.delivered,
    amount,
    currency:
      typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)
        ? currency
        : null,
    clicks,
  };
}
class SyncError extends Error {}
export async function readAnalytics(job: Job, token: string) {
  if (
    !/^\d{1,30}$/.test(job.waba) ||
    !/^\d{1,30}$/.test(job.template) ||
    !/^\d{4}-\d\d-\d\d$/.test(job.day)
  )
    throw Error();
  const start = Date.parse(job.day + 'T00:00:00Z') / 1000;
  const get = async (path: string) => {
    const response = await fetch(
      'https://graph.facebook.com/' + GRAPH_API_VERSION + '/' + job.waba + path,
      {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!response.ok) {
      const code = (await response.json().catch(() => null))?.error?.code;
      throw new SyncError(
        [401, 403].includes(response.status) || [10, 190, 200].includes(code)
          ? 'permission'
          : 'unavailable'
      );
    }
    return response.json();
  };
  const meta = await get('?fields=currency,is_enabled_for_insights');
  if (meta.is_enabled_for_insights === false) throw new SyncError('disabled');
  if (String(meta.id) !== job.waba) throw Error();
  const q = new URLSearchParams({
    start: String(start),
    end: String(start + 86400),
    granularity: 'daily',
    template_ids: '[' + job.template + ']',
    metric_types: 'cost,clicked,sent,delivered',
  });
  const metrics = parseDay(
    await get('/template_analytics?' + q),
    job.template,
    start,
    meta.currency
  );
  if (!metrics) throw new SyncError('unavailable');
  return metrics;
}
export async function collectCampaignMetrics(db: SupabaseClient) {
  const result = await db.rpc('claim_campaign_days');
  if (result.error) throw result.error;
  await Promise.all(
    ((result.data ?? []) as Job[]).map(async (job) => {
      let patch: Record<string, unknown> = {};
      try {
        if (!(await loadBillingState(db, job.workspace)).usable)
          throw new SyncError('inactive');
        const { data, error } = await db
          .from('whatsapp_config')
          .select('access_token')
          .eq('account_id', job.workspace)
          .eq('waba_id', job.waba)
          .eq('status', 'connected')
          .maybeSingle();
        if (error || !data?.access_token) throw new SyncError('permission');
        const metrics = await readAnalytics(job, decrypt(data.access_token));
        patch = { metrics, issue: null, checked: new Date().toISOString() };
      } catch (e) {
        patch = { issue: e instanceof SyncError ? e.message : 'unavailable' };
      }
      const update = await db
        .from('meta_campaign_days')
        .update({
          ...patch,
          lease: null,
          due: new Date(
            Date.now() + (patch.issue === 'unavailable' ? 3600000 : 14400000)
          ).toISOString(),
        })
        .eq('workspace', job.workspace)
        .eq('waba', job.waba)
        .eq('template', job.template)
        .eq('day', job.day)
        .eq('lease', job.lease);
      if (update.error) throw update.error;
    })
  );
}
