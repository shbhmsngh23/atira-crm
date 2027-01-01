'use client';
import { Insights } from './insights';
import { useMemo, useState } from 'react';
import { campaignReport, campaignCsv } from '@/lib/dashboard/campaign-report';
import type { Broadcast } from '@/types';
import { Button } from '@/components/ui/button';

export function CampaignReport({ rows }: { rows: Broadcast[] }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [template, setTemplate] = useState('');
  const { all, days, matched } = useMemo(
    () => campaignReport(rows, from, to, template),
    [rows, from, to, template]
  );
  function download(csv: string, file: string) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8' })
    );
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <h2 className="mr-auto text-base font-semibold">
          Campaign performance
        </h2>
        <label>
          From{' '}
          <input
            type="date"
            aria-label="Campaign start date"
            className="rounded border p-1"
            value={from}
            max={to}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          Through{' '}
          <input
            type="date"
            aria-label="Campaign end date"
            className="rounded border p-1"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <select
          aria-label="Campaign template"
          className="bg-background max-w-44 rounded border p-1"
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
        >
          <option value="">All templates</option>
          {Array.from(new Set(rows.map((r) => r.template_name)))
            .filter(Boolean)
            .sort()
            .map((t) => (
              <option key={t}>{t}</option>
            ))}
        </select>
        <Button
          variant="outline"
          size="sm"
          onClick={() => download(campaignCsv(matched), 'atira-campaigns.csv')}
          disabled={!matched.length}
        >
          Export campaigns
        </Button>
      </div>
      {from && to && from > to ? (
        <p role="alert">Check the date range.</p>
      ) : !matched.length ? (
        <p className="text-sm">No matching campaigns have started.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {Object.entries({
              Audience: all.audience,
              Sent: all.sent,
              Delivered: all.delivered,
              Read: all.read,
              Replied: all.replied,
              Failed: all.failed,
            }).map(([label, value]) => (
              <div key={label} className="bg-muted/50 rounded-lg p-3">
                <p className="text-muted-foreground text-xs">{label}</p>
                <div className="my-1 text-lg font-semibold tabular-nums">
                  {value.toLocaleString()}{' '}
                  {all.audience > 0 && label !== 'Audience' && (
                    <span className="text-muted-foreground text-xs">
                      {Math.round((value * 100) / all.audience)}%
                    </span>
                  )}
                </div>
                <div className="bg-muted h-1 rounded">
                  <div
                    className={
                      label === 'Failed'
                        ? 'h-full rounded bg-red-500'
                        : 'bg-primary h-full rounded'
                    }
                    style={{
                      width:
                        Math.min(
                          100,
                          (value * 100) / Math.max(1, all.audience)
                        ) + '%',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <Insights
            {...{ rows, matched, all, days, from, to, template, download }}
          />
          <details>
            <summary className="cursor-pointer text-sm">
              Daily breakdown · {matched.length} campaigns
            </summary>
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-sm tabular-nums">
                <thead>
                  <tr>
                    {[
                      'Created',
                      'Campaigns',
                      'Audience',
                      'Sent',
                      'Delivered',
                      'Read',
                      'Replied',
                      'Failed',
                    ].map((h) => (
                      <th key={h} className="p-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.date} className="border-t">
                      {[
                        d.date,
                        d.campaigns,
                        d.audience,
                        d.sent,
                        d.delivered,
                        d.read,
                        d.replied,
                        d.failed,
                      ].map((n, i) => (
                        <td className="p-2 whitespace-nowrap" key={i}>
                          {n}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      <p className="text-muted-foreground text-xs">
        Campaign creation dates in UTC. Each recipient counts once per campaign.
        Summary counts use total audience. Template rates use the denominators
        above. Drafts and scheduled campaigns are excluded. Filters apply only
        to this report.
      </p>
    </section>
  );
}
