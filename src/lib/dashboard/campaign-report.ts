import type { Broadcast } from '@/types';

const blank = () => ({
  campaigns: 0,
  audience: 0,
  sent: 0,
  delivered: 0,
  read: 0,
  replied: 0,
  failed: 0,
});
export function campaignReport(
  rows: Broadcast[],
  since: string,
  until: string,
  template: string
) {
  const days = new Map<string, ReturnType<typeof blank>>();
  const all = blank();
  const matched = rows.filter((row) => {
    if (
      ['draft', 'scheduled'].includes(row.status) ||
      (template && row.template_name !== template)
    )
      return false;
    const timestamp = Date.parse(row.created_at);
    if (!Number.isFinite(timestamp)) return false;
    const date = new Date(timestamp).toISOString().slice(0, 10);
    if ((since && date < since) || (until && date > until)) return false;
    const bucket = days.get(date) ?? blank();
    for (const target of [bucket, all]) {
      target.campaigns++;
      target.audience += row.total_recipients;
      target.sent += row.sent_count;
      target.delivered += row.delivered_count;
      target.read += row.read_count;
      target.replied += row.replied_count;
      target.failed += row.failed_count;
    }
    days.set(date, bucket);
    return true;
  });
  return {
    matched,
    all,
    days: Array.from(days, ([date, values]) => ({ date, ...values })).sort(
      (a, b) => b.date.localeCompare(a.date)
    ),
  };
}
const quote = (v: string | number) => {
  const value = String(v ?? '');
  return (
    '"' +
    (/^\s*[=+@-]/.test(value) ? "'" : '') +
    value.replaceAll('"', '""') +
    '"'
  );
};
export function campaignCsv(rows: Broadcast[]) {
  return [
    'Campaign,Template,Created,Status,Audience,Sent,Delivered,Read,Replied,Failed',
    ...rows.map((r) =>
      [
        r.name,
        r.template_name,
        r.created_at,
        r.status,
        r.total_recipients,
        r.sent_count,
        r.delivered_count,
        r.read_count,
        r.replied_count,
        r.failed_count,
      ]
        .map(quote)
        .join(',')
    ),
  ].join('\r\n');
}

export type Counts = ReturnType<typeof blank>;
export const metrics = {
  delivery: 'Delivered / sent',
  read: 'Read / delivered',
  reply: 'Replied / delivered',
  failure: 'Failed / audience',
};
export type Metric = keyof typeof metrics;
export function percent(n: number, d: number) {
  return d > 0 && n >= 0 && n <= d ? (100 * n) / d : null;
}
export function rates(c: Counts) {
  return {
    delivery: percent(c.delivered, c.sent),
    read: percent(c.read, c.delivered),
    reply: percent(c.replied, c.delivered),
    failure: percent(c.failed, c.audience),
  };
}
export function previousRange(start: string, end: string) {
  if (!start || !end || start > end) return null;
  const a = Date.parse(start + 'T00:00:00Z'),
    b = Date.parse(end + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const first = new Date(a - (b - a) - 86400000);
  if (first.getUTCFullYear() < 1) return null;
  return [
    first.toISOString().slice(0, 10),
    new Date(a - 86400000).toISOString().slice(0, 10),
  ] as const;
}
export function templateStats(rows: Broadcast[], metric: Metric) {
  const groups = new Map<string, Broadcast[]>();
  for (const r of rows) {
    const key = JSON.stringify([r.template_name, r.template_language]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  return Array.from(groups, ([key, items]) => {
    const counts = campaignReport(items, '', '', '').all;
    return {
      key,
      name: items[0].template_name,
      language: items[0].template_language,
      counts,
      rates: rates(counts),
    };
  }).sort(
    (a, b) =>
      (b.rates[metric] ?? -1) - (a.rates[metric] ?? -1) ||
      b.counts.delivered - a.counts.delivered ||
      a.key.localeCompare(b.key)
  );
}
export function formatRate(v: number | null) {
  return v === null ? '—' : v.toFixed(1) + '%';
}
export function templateCsv(rows: ReturnType<typeof templateStats>) {
  return [
    'Template,Language,Campaigns,Audience,Sent,Delivered,Read,Replied,Failed,Delivered per sent %,Read per delivered %,Replied per delivered %,Failed per audience %',
    ...rows.map(({ name, language, counts, rates }) =>
      [
        name,
        language ?? '',
        counts.campaigns,
        counts.audience,
        counts.sent,
        counts.delivered,
        counts.read,
        counts.replied,
        counts.failed,
        ...Object.values(rates).map((x) => (x === null ? '' : x.toFixed(2))),
      ]
        .map(quote)
        .join(',')
    ),
  ].join('\r\n');
}
