'use client';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Broadcast } from '@/types';
import {
  campaignReport,
  metrics,
  rates,
  formatRate,
  previousRange,
  templateStats,
  templateCsv,
  type Counts,
  type Metric,
} from '@/lib/dashboard/campaign-report';

export function Insights({
  rows,
  matched,
  all,
  days,
  from,
  to,
  template,
  download,
}: {
  rows: Broadcast[];
  matched: Broadcast[];
  all: Counts;
  days: (Counts & { date: string })[];
  from: string;
  to: string;
  template: string;
  download: (csv: string, file: string) => void;
}) {
  const [metric, setMetric] = useState<Metric>('reply');
  const range = previousRange(from, to);
  const comparison = useMemo(() => {
    const interval = previousRange(from, to);
    return interval
      ? campaignReport(rows, interval[0], interval[1], template).all
      : null;
  }, [rows, from, to, template]);
  const groups = useMemo(
    () => templateStats(matched, metric),
    [matched, metric]
  );
  const current = rates(all);
  const bars = days
    .slice(0, 30)
    .reverse()
    .map((d) => ({ day: d.date, value: rates(d)[metric] }));
  const [focus, setFocus] = useState('');
  const point = bars.find((b) => b.day === focus) ?? bars.at(-1);
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {(Object.keys(metrics) as Metric[]).map((k) => {
          const prev = comparison ? rates(comparison)[k] : null;
          const value = current[k],
            delta = value !== null && prev !== null ? value - prev : null;
          return (
            <button
              key={k}
              type="button"
              aria-label={metrics[k]}
              aria-pressed={metric === k}
              onClick={() => setMetric(k)}
              className={
                'rounded-lg border px-3 py-2 text-left ' +
                (metric === k
                  ? 'border-primary bg-primary/5'
                  : 'hover:bg-muted')
              }
            >
              <span className="text-muted-foreground text-xs">
                {metrics[k]}
              </span>
              <div className="flex flex-wrap items-center gap-2 text-lg font-semibold tabular-nums">
                {formatRate(value)}
                {delta !== null && (
                  <span className="text-xs font-medium">
                    {delta > 0 ? '+' : ''}
                    {delta.toFixed(1)} pp
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
      <p className="text-muted-foreground text-xs">
        {range
          ? 'Percentage-point change vs ' + range.join(' – ') + '.'
          : 'Choose both dates to compare with the preceding period of equal length.'}{' '}
        A dash means there is no valid denominator or the counts are
        inconsistent.
      </p>
      <div className="grid gap-3 xl:grid-cols-2">
        <div className="space-y-2 rounded-lg border p-3">
          <h3 className="text-sm font-semibold">
            Delivery and engagement funnel
          </h3>
          {(
            [
              ['Audience', all.audience],
              ['Sent', all.sent],
              ['Delivered', all.delivered],
              ['Read', all.read],
              ['Replied', all.replied],
            ] as const
          ).map(([label, count], i) => (
            <div
              key={label}
              className="flex items-center gap-2 text-xs tabular-nums"
            >
              <span className="w-16">{label}</span>
              <div className="bg-muted h-3 flex-1 rounded">
                <div
                  className="bg-primary h-full rounded"
                  style={{
                    opacity: 1 - i * 0.13,
                    width:
                      Math.min(100, (count * 100) / Math.max(all.audience, 1)) +
                      '%',
                  }}
                />
              </div>
              <span className="min-w-12 text-right">
                {count.toLocaleString()}
              </span>
            </div>
          ))}
          <p className="text-muted-foreground text-xs">
            {Math.max(0, all.delivered - all.read).toLocaleString()} delivered
            without a recorded read ·{' '}
            {Math.max(0, all.read - all.replied).toLocaleString()} read without
            a reply
          </p>
        </div>
        <div className="rounded-lg border p-3">
          <div className="flex flex-wrap justify-between gap-1 text-sm">
            <h3 className="font-semibold">{metrics[metric]}</h3>
            {point && (
              <span aria-live="polite" className="text-xs">
                {point.day} · {formatRate(point.value)}
              </span>
            )}
          </div>
          <div className="mt-1 flex h-28 items-end gap-1 border-b">
            {bars.map((b) => (
              <button
                type="button"
                key={b.day}
                title={b.day + ' · ' + formatRate(b.value)}
                aria-label={b.day + ' · ' + formatRate(b.value)}
                className="flex h-full flex-1 items-end justify-center"
                onFocus={() => setFocus(b.day)}
                onClick={() => setFocus(b.day)}
                onMouseEnter={() => setFocus(b.day)}
              >
                <span
                  className={
                    'w-full max-w-12 rounded-t-sm ' +
                    (b.value === null
                      ? 'bg-muted'
                      : b.day === point?.day
                        ? 'bg-primary'
                        : 'bg-primary/50')
                  }
                  style={{ height: Math.max(2, b.value ?? 0) + '%' }}
                />
              </button>
            ))}
          </div>
          <div className="text-muted-foreground mt-1 flex justify-between text-xs">
            <span>{bars[0]?.day}</span>
            <span>{bars.length} campaign days · UTC</span>
            <span>{bars.at(-1)?.day}</span>
          </div>
          {days.length > 30 && (
            <p className="text-xs">Showing the last 30 campaign days.</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold">Template comparison</h3>
        <Button
          size="sm"
          variant="outline"
          onClick={() => download(templateCsv(groups), 'atira-templates.csv')}
        >
          Export templates
        </Button>
      </div>
      <div className="max-h-64 overflow-auto">
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="bg-card text-muted-foreground sticky top-0">
            <tr>
              {[
                'Template',
                'Language',
                'Campaigns',
                'Audience',
                'Delivery',
                'Read',
                'Reply',
                'Failure',
              ].map((label, i) => (
                <th key={label} className="p-2 whitespace-nowrap">
                  {label}
                  {i === 4 + Object.keys(metrics).indexOf(metric) ? ' ↓' : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr className="border-t" key={g.key}>
                {[
                  g.name,
                  g.language || '—',
                  g.counts.campaigns,
                  g.counts.audience,
                  ...Object.values(g.rates).map(formatRate),
                ].map((text, i) => (
                  <td className="p-2" key={i}>
                    {text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
