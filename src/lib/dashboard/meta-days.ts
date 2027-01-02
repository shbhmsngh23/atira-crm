export type ButtonClick = {
  type: 'url_button' | 'quick_reply_button' | 'unique_url_button';
  label: string;
  count: number;
};
export type Metrics = {
  sent: number;
  delivered: number;
  currency: string | null;
  amount: number | null;
  clicks: ButtonClick[] | null;
};
export type Day = {
  day: string;
  sent: number;
  delivered: number;
  shared: boolean;
  issue: string | null;
  checked: string | null;
  metrics: Metrics | null;
};

export function summarizeDays(days: Day[], sent: number, delivered: number) {
  const reasons = new Set<string>();
  const valid: Metrics[] = [];
  const seen = new Set<string>();
  if (!days.length)
    reasons.add('Waiting for a send day with a synced template.');
  for (const row of days) {
    if (seen.has(row.day)) reasons.add('Ambiguous template mapping.');
    seen.add(row.day);
    if (row.shared)
      reasons.add('Another campaign used this template on the same UTC day.');
    if (row.issue)
      reasons.add(
        row.issue === 'disabled'
          ? 'Template insights are disabled in WhatsApp Manager.'
          : row.issue === 'permission'
            ? 'Check WhatsApp analytics permissions.'
            : 'Meta data is unavailable. The worker will retry during the reporting window.'
      );
    if (!row.metrics) {
      if (!row.issue)
        reasons.add('Waiting for Meta’s daily report or a matching template.');
      continue;
    }
    if (
      row.metrics.sent !== row.sent ||
      row.metrics.delivered !== row.delivered
    )
      reasons.add('Meta template totals differ from this campaign.');
    valid.push(row.metrics);
  }
  if (
    days.length &&
    (days.reduce((n, d) => n + d.sent, 0) !== sent ||
      days.reduce((n, d) => n + d.delivered, 0) !== delivered)
  )
    reasons.add('Campaign totals are still reconciling.');
  const complete = !reasons.size && sent > 0;
  const cur = valid[0]?.currency;
  const spend =
    complete &&
    cur &&
    valid.every((d) => d.currency === cur && d.amount != null)
      ? {
          currency: cur,
          amount: Number(valid.reduce((n, d) => n + d.amount!, 0).toFixed(8)),
        }
      : null;
  const clicks =
    complete && valid.every((v) => v.clicks !== null)
      ? valid.flatMap((v) => v.clicks!)
      : null;
  const total = (type: ButtonClick['type']) =>
    clicks?.some((c) => c.type === type)
      ? clicks.reduce((n, c) => n + (c.type === type ? c.count : 0), 0)
      : null;
  const url = total('url_button');
  return {
    reasons: [...reasons],
    complete,
    spend,
    url,
    quick: total('quick_reply_button'),
    perClick: url && spend ? spend.amount / url : null,
    rate: url != null && delivered > 0 ? (url * 100) / delivered : null,
    buttons: complete
      ? days.flatMap((d) =>
          (d.metrics?.clicks ?? []).map((b) => ({ ...b, day: d.day }))
        )
      : [],
  };
}
export type Summary = ReturnType<typeof summarizeDays>;
export function clickCsv(summary: Summary) {
  const quote = (v: string) =>
    '"' + (/^[\s]*[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"';
  return [
    'UTC day,Button,Metric,Count',
    ...summary.buttons.map((b) =>
      [b.day, quote(b.label), b.type, b.count].join(',')
    ),
  ].join('\r\n');
}
