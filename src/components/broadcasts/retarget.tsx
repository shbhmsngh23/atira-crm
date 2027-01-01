import { useEffect, useState } from 'react';
import { createClient } from '@/lib/backend/client';
import { collectPages } from '@/lib/campaign-segments';
import { segments, type Target } from '@/lib/retarget';
export function Retarget({
  value,
  change,
}: {
  value?: Target;
  change: (t: Target) => void;
}) {
  const [rows, setRows] =
    useState<{ id: string; name: string; created_at: string }[]>();
  const [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    collectPages<{ id: string; name: string; created_at: string }>(
      async (offset, size) => {
        const { data, error } = await createClient()
          .from('broadcasts')
          .select('id,name,created_at')
          .eq('status', 'sent')
          .order('created_at', { ascending: false })
          .order('id')
          .range(offset, offset + size - 1);
        if (error) throw error;
        return data ?? [];
      }
    )
      .then((items) => {
        if (active) setRows(items);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const cls = 'mt-2 block w-full rounded-md border bg-background p-2';
  return (
    <section
      aria-label="Retargeting audience"
      className="bg-card grid gap-4 rounded-xl border p-4 text-sm sm:grid-cols-2"
    >
      <label>
        Source campaign
        <select
          className={cls}
          value={value?.source ?? ''}
          onChange={(e) =>
            change({
              source: e.target.value,
              segment: value?.segment ?? 'silent',
            })
          }
        >
          <option value="">
            {error
              ? 'Could not load campaigns'
              : !rows
                ? 'Loading…'
                : rows.length
                  ? 'Choose sent campaign'
                  : 'No sent campaigns'}
          </option>
          {rows?.map((r) => (
            <option value={r.id} key={r.id}>
              {r.name} · {r.created_at.slice(0, 10)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Recipient segment
        <select
          className={cls}
          value={value?.segment ?? 'silent'}
          onChange={(e) =>
            change({
              source: value?.source ?? '',
              segment: e.target.value as Target['segment'],
            })
          }
        >
          {Object.entries(segments).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <p className="text-muted-foreground sm:col-span-2">
        Atira checks receipts again when you queue the campaign. Later replies
        won’t change a queued audience. Opt-outs are checked before delivery.
      </p>
    </section>
  );
}
