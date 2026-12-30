'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/backend/client';
import Link from 'next/link';
import { adCsv } from '@/lib/dashboard/ad-sources';
type Source = {
  recent_chat: string;
  ad_id: string;
  inbound_messages: number;
  distinct_chats: number;
  last_seen: string;
};
export function AdSources({ days, run }: { days: number; run: number }) {
  const { accountId } = useAuth();
  const [result, setResult] = useState<{
    key: string;
    rows: Source[] | null;
  }>();
  const key = JSON.stringify([accountId, days, run]);
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    async function load() {
      const { data, error } = await createClient().rpc('inbox_ad_sources', {
        workspace: accountId,
        days,
      });
      if (active) setResult({ key, rows: error ? null : (data as Source[]) });
    }
    void load().catch(() => {
      if (active) setResult({ key, rows: null });
    });
    return () => {
      active = false;
    };
  }, [accountId, days, key]);
  if (!result || result.key !== key) return null;
  return (
    <details className="mt-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Click-to-WhatsApp ads · Last {days} days
      </summary>
      {!result.rows ? (
        <p>Report unavailable. Refresh to retry.</p>
      ) : !result.rows.length ? (
        <p className="mt-2">No ad referrals recorded in this period.</p>
      ) : (
        <>
          <p className="text-muted-foreground my-2 text-xs">
            Top 100 ads by distinct chats. A chat may appear under more than one
            ad. Only messages with referral data are counted.
          </p>
          <button
            className="hover:bg-muted rounded border px-2 py-1 text-sm"
            onClick={() => {
              if (!result.rows) return;
              const a = document.createElement('a');
              const url = URL.createObjectURL(
                new Blob([adCsv(result.rows)], {
                  type: 'text/csv;charset=utf-8',
                })
              );
              a.href = url;
              a.download = 'atira-ad-referrals-' + days + 'd.csv';
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            Export referrals
          </button>
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead>
                <tr>
                  {['Ad ID', 'Chats', 'Referrals', 'Most recent', 'Inbox'].map(
                    (label) => (
                      <th key={label} className="p-2">
                        {label}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr className="border-t" key={r.ad_id}>
                    <td className="p-2">{r.ad_id}</td>
                    <td className="p-2">{r.distinct_chats}</td>
                    <td className="p-2">{r.inbound_messages}</td>
                    <td className="p-2">
                      {new Date(r.last_seen).toLocaleString()}
                    </td>
                    <td className="p-2">
                      <Link
                        className="text-primary underline"
                        href={'/inbox?c=' + encodeURIComponent(r.recent_chat)}
                      >
                        Latest chat
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </details>
  );
}
