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
export function campaignCsv(rows: Broadcast[]) {
  const quote = (v: string | number) => {
    const value = String(v ?? '');
    return (
      '"' +
      (/^\s*[=+@-]/.test(value) ? "'" : '') +
      value.replaceAll('"', '""') +
      '"'
    );
  };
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
