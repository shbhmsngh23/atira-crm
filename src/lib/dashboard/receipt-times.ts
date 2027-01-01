import type { BroadcastRecipient } from '@/types';

type Row = Pick<
  BroadcastRecipient,
  'sent_at' | 'delivered_at' | 'read_at' | 'replied_at'
>;
const events = [
  ['Delivery', 'delivered_at'],
  ['Read', 'read_at'],
  ['Reply', 'replied_at'],
] as const;
export function receiptTimes(rows: Row[]) {
  return events.map(([label, key]) => {
    const seconds: number[] = [];
    let withinHour = 0;
    for (const row of rows) {
      const end = row[key];
      if (!row.sent_at || !end) continue;
      const diff = (Date.parse(end) - Date.parse(row.sent_at)) / 1000;
      if (!Number.isFinite(diff) || diff < 0) continue;
      seconds.push(diff);
      if (diff <= 3600) withinHour++;
    }
    seconds.sort((a, b) => a - b);
    const n = seconds.length;
    return {
      label,
      n,
      withinHour,
      median: n
        ? (seconds[Math.floor((n - 1) / 2)] + seconds[Math.floor(n / 2)]) / 2
        : null,
      p90: n ? seconds[Math.ceil(n * 0.9) - 1] : null,
    };
  });
}
export function duration(value: number | null) {
  if (value === null) return '—';
  if (value === 0) return '0 sec';
  if (value < 1) return '<1 sec';
  if (value < 60) return Math.floor(value) + ' sec';
  if (value < 3600) return Math.floor(value / 60) + ' min';
  if (value < 86400) return (value / 3600).toFixed(1) + ' hr';
  return (value / 86400).toFixed(1) + ' days';
}
