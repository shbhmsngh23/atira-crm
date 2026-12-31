'use client';
import { useMemo, useState } from 'react';
import { serviceCsv, serviceReport } from '@/lib/dashboard/service-report';
import type { ReportMessage } from '@/lib/dashboard/team-report';
import { Button } from '@/components/ui/button';

export function ServiceReport({
  rows,
  until,
  channel,
}: {
  rows: ReportMessage[];
  until: number;
  channel: string;
}) {
  const [minutes, setMinutes] = useState(5);
  const report = useMemo(
    () => serviceReport(rows, minutes, until),
    [rows, minutes, until]
  );
  const { total: t, days, peakHour } = report;
  const max = Math.max(1, ...days.map((d) => d.inbound));
  function download() {
    const link = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([serviceCsv(report, minutes)], {
        type: 'text/csv;charset=utf-8',
      })
    );
    link.href = url;
    link.download = 'atira-daily-' + channel + '-' + minutes + 'min.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto font-medium">Response targets</h3>
        <label className="text-sm">
          Target{' '}
          <select
            className="bg-background rounded-md border p-1.5"
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          >
            {[1, 5, 15, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="outline"
          size="sm"
          disabled={!days.length}
          onClick={download}
        >
          Export daily CSV
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {Object.entries({
          'Inbound messages': t.inbound,
          Requests: t.requests,
          Waiting: t.waiting,
          Overdue: t.overdue,
          'Answered on time': t.answered
            ? Math.round((t.within * 100) / t.answered) + '%'
            : '—',
          'Human replies': t.human,
          'Automated replies': t.automated,
          'Peak hour (UTC)':
            peakHour === null ? '—' : String(peakHour).padStart(2, '0') + ':00',
        }).map(([label, value]) => (
          <div className="rounded-lg border p-3" key={label}>
            <p className="text-muted-foreground text-xs">{label}</p>
            <strong className="text-lg tabular-nums">{value}</strong>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Consecutive inbound messages count as one request until a successful
        human or automated reply. On-time rate uses answered requests. Waiting
        and overdue counts reflect the report cutoff. Daily results use the
        request start date in UTC.
      </p>
      {days.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Daily activity
          </summary>
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-left text-sm whitespace-nowrap tabular-nums">
              <thead className="bg-card sticky top-0">
                <tr>
                  {[
                    'UTC date',
                    'Inbound',
                    'Requests',
                    'Answered',
                    'On time',
                    'Waiting',
                    'Overdue',
                    'Human',
                    'Automated',
                    'Failed',
                  ].map((h) => (
                    <th className="p-2" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days
                  .slice()
                  .reverse()
                  .map((d) => (
                    <tr className="border-t" key={d.day}>
                      <td className="p-2">{d.day}</td>
                      <td className="min-w-24 p-2">
                        {d.inbound}
                        <div
                          className="bg-primary h-1 rounded"
                          style={{ width: (d.inbound / max) * 100 + '%' }}
                        />
                      </td>
                      {[
                        d.requests,
                        d.answered,
                        d.within,
                        d.waiting,
                        d.overdue,
                        d.human,
                        d.automated,
                        d.failed,
                      ].map((n, i) => (
                        <td key={i} className="p-2">
                          {n}
                        </td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
