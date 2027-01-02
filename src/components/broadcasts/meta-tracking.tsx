import { Button } from '@/components/ui/button';
import { clickCsv } from '@/lib/dashboard/meta-days';
import type { Report } from '@/lib/dashboard/returns';

export function MetaTracking({
  meta: m,
  manual,
}: {
  meta: NonNullable<Report['meta']>;
  manual: boolean;
}) {
  function exportClicks() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([clickCsv(m)], { type: 'text/csv;charset=utf-8' })
    );
    link.download = 'whatsapp-button-clicks.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const money = (amount: number | null) =>
    amount != null && m.spend
      ? new Intl.NumberFormat('en-IN', {
          style: 'currency',
          currency: m.spend.currency,
          maximumFractionDigits: 4,
        }).format(amount)
      : '—';
  return (
    <section
      aria-label="Meta analytics"
      className="space-y-3 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">WhatsApp template analytics</h3>
        <span className="bg-muted rounded px-2 py-1 text-xs">
          {m.complete ? 'Matched by UTC day' : 'Awaiting reconciliation'}
        </span>
        {m.buttons.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={exportClicks}
            className="ml-auto"
          >
            Export clicks
          </Button>
        )}
      </div>
      {m.reasons.map((r) => (
        <p key={r} className="text-muted-foreground text-sm">
          {r}
        </p>
      ))}
      {m.complete && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ['Meta spend', money(m.spend?.amount ?? null)],
              ['URL clicks', m.url ?? '—'],
              ['Clicks per 100 deliveries', m.rate?.toFixed(2) ?? '—'],
              ['Quick replies', m.quick ?? '—'],
              ['Cost per URL click', money(m.perClick)],
            ].map(([label, v]) => (
              <div key={label} className="bg-muted/40 rounded-lg p-3">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="text-lg font-semibold tabular-nums">{v}</p>
              </div>
            ))}
          </div>
          {m.buttons.length > 0 && (
            <div className="max-h-56 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    {['UTC day', 'Button', 'Metric', 'Count'].map((k) => (
                      <th key={k} className="p-2">
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.buttons.map((b, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2 whitespace-nowrap">{b.day}</td>
                      <td className="p-2 break-all">{b.label}</td>
                      <td className="p-2">
                        {
                          {
                            url_button: 'URL clicks',
                            unique_url_button: 'Unique URL clicks',
                            quick_reply_button: 'Quick replies',
                          }[b.type]
                        }
                      </td>
                      <td className="p-2">{b.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <p className="text-muted-foreground text-xs">
        Automatic daily template attribution. Unavailable metrics show a dash.
        Unique clicks are per button and day.{' '}
        {m.checked
          ? 'Oldest snapshot ' + new Date(m.checked).toLocaleString() + '. '
          : ''}
        {manual
          ? 'The saved invoice overrides Meta spend in the returns report.'
          : 'Returns use matched Meta spend when available.'}
      </p>
    </section>
  );
}
