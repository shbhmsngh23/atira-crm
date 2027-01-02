'use client';
import { MetaTracking } from './meta-tracking';
import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  calculate,
  returnsCsv,
  validCost,
  type Report,
} from '@/lib/dashboard/returns';
import type { Broadcast } from '@/types';
const field = 'rounded-md border bg-background px-3 py-2 text-sm';
function money(v: number | null, code: string) {
  return v === null
    ? '—'
    : new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: code,
        maximumFractionDigits: 3,
      }).format(v);
}
export function CampaignReturns({ campaign }: { campaign: Broadcast }) {
  const { canManageMembers } = useAuth();
  const [open, setOpen] = useState(false);
  if (!canManageMembers || ['draft', 'scheduled'].includes(campaign.status))
    return null;
  return (
    <section
      aria-label="Campaign returns"
      className="bg-card rounded-xl border p-4"
    >
      <button
        type="button"
        aria-label="Spend and Shopify conversions"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between text-left font-semibold"
      >
        Spend and Shopify conversions
        <span className="text-muted-foreground text-xs">
          {open ? 'Collapse' : 'View report'}
        </span>
      </button>
      {open && <Details campaign={campaign} />}
    </section>
  );
}
function Details({ campaign: c }: { campaign: Broadcast }) {
  const [days, windowDays] = useState(7),
    [version, reload] = useState(0);
  const [report, set] = useState<Report | null>(null),
    [amount, input] = useState(''),
    [currency, code] = useState('INR'),
    [busy, saving] = useState(false),
    [error, warn] = useState(''),
    [notice, say] = useState('');
  const url =
    '/api/broadcasts/returns?campaign=' +
    encodeURIComponent(c.id) +
    '&days=' +
    days;
  const delivered = c.delivered_count ?? 0,
    replied = c.replied_count ?? 0;
  useEffect(() => {
    let active = true;
    fetch(url, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: Report = await r.json();
        if (!active) return;
        set(data);
        input(data.spend ? String(data.spend.amount) : '');
        code(data.spend?.currency ?? 'INR');
      })
      .catch(() => {
        if (active) warn('Unable to load this campaign. Try again.');
      });
    return () => {
      active = false;
    };
  }, [url, version]);
  function refresh() {
    warn('');
    set(null);
    reload((x) => x + 1);
  }
  async function save() {
    if (!report || busy) return;
    saving(true);
    warn('');
    say('');
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          currency,
          amount,
          revision: report.spend?.revision ?? null,
        }),
      });
      if (r.status === 409) {
        warn('Another manager changed this cost. Refresh before saving.');
        return;
      }
      if (!r.ok) throw Error();
      say('Campaign spend saved.');
      refresh();
    } catch {
      warn(
        'Save could not be confirmed. Refresh to check the recorded amount.'
      );
    } finally {
      saving(false);
    }
  }
  function download() {
    if (!report) return;
    const a = document.createElement('a');
    const link = URL.createObjectURL(
      new Blob([returnsCsv(report, days, delivered, replied)], {
        type: 'text/csv',
      })
    );
    a.href = link;
    a.download = 'campaign-returns-' + c.id + '-' + days + 'd.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(link), 1000);
  }
  const results = report ? calculate(report, delivered, replied) : null;
  const cur = report?.spend?.currency ?? report?.meta?.spend?.currency ?? 'INR';
  const changed =
    report &&
    (amount !== String(report.spend?.amount ?? '') ||
      currency !== (report.spend?.currency ?? 'INR'));
  return (
    <div className="space-y-4 pt-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label>
          Attribution window{' '}
          <select
            disabled={busy || !!changed}
            className={field}
            value={days}
            onChange={(e) => {
              say('');
              windowDays(Number(e.target.value));
              refresh();
            }}
          >
            {[1, 7, 30].map((d) => (
              <option key={d} value={d}>
                {d} day{d === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            say('');
            refresh();
          }}
        >
          Refresh report
        </Button>
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={!report || busy || !!changed}
          onClick={download}
        >
          Export returns
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!report && !error && <p>Loading campaign returns…</p>}
      {report && results && (
        <>
          {report.meta && (
            <MetaTracking meta={report.meta} manual={!!report.spend} />
          )}
          <div className="bg-muted/40 space-y-2 rounded-lg p-3">
            <div className="flex flex-wrap items-end gap-3">
              <label>
                Manual campaign spend
                <input
                  aria-label="Manual campaign spend"
                  className={'block ' + field}
                  disabled={busy}
                  inputMode="decimal"
                  value={amount}
                  placeholder="Enter total"
                  onChange={(e) => {
                    say('');
                    input(e.target.value);
                  }}
                />
              </label>
              <label>
                Currency
                <select
                  aria-label="Spend currency"
                  className={'block ' + field}
                  disabled={busy}
                  value={currency}
                  onChange={(e) => {
                    say('');
                    code(e.target.value);
                  }}
                >
                  {Intl.supportedValuesOf('currency').map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <Button
                disabled={!changed || busy || !validCost(amount, currency)}
                onClick={save}
              >
                Save spend
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              Use your invoice total. Saving only updates this report.{' '}
              {changed
                ? 'Save or refresh to discard edits before switching windows. Figures use saved spend.'
                : ''}
            </p>
            {amount && !validCost(amount, currency) && (
              <p role="alert">
                Use a nonnegative amount with the correct decimal places for{' '}
                {currency}.
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              [
                report.spend ? 'Manual spend' : 'Meta spend',
                money(
                  report.spend?.amount ?? report.meta?.spend?.amount ?? null,
                  cur
                ),
              ],
              ['Cost per delivery', money(results.perDelivery, cur)],
              ['Cost per reply', money(results.perReply, cur)],
            ].map(([k, v]) => (
              <div className="rounded-lg border p-3" key={k}>
                {k}
                <p className="text-xl font-semibold tabular-nums">{v}</p>
              </div>
            ))}
          </div>
          {!report.connected ? (
            <p>Connect Shopify in Commerce to attribute orders.</p>
          ) : !report.rows.length ? (
            <p>No linked Shopify orders in this window.</p>
          ) : (
            <>
              {results.pending > 0 && (
                <p role="status">
                  {results.pending} orders await payment or refund verification.
                  Cost per order and revenue multiples are hidden.
                </p>
              )}
              {results.groups.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead>
                      <tr>
                        {[
                          'Currency',
                          'Orders',
                          'Gross',
                          'Refunds',
                          'Net revenue',
                          'Net / spend',
                          'Cost per order',
                        ].map((h) => (
                          <th className="p-2" key={h}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {results.groups.map((g) => (
                        <tr
                          className="border-t tabular-nums"
                          key={g.currency_code}
                        >
                          {[
                            g.currency_code,
                            g.orders,
                            money(Number(g.gross), g.currency_code!),
                            money(Number(g.refunds), g.currency_code!),
                            money(g.net, g.currency_code!),
                            g.ratio == null ? '—' : g.ratio.toFixed(2) + '×',
                            money(g.perOrder, g.currency_code!),
                          ].map((v, i) => (
                            <td className="p-2" key={i}>
                              {v}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          <p className="text-muted-foreground text-xs">
            Each ordered cart is attributed to the last WhatsApp delivery before
            cart creation within this window. Revenue uses stored Shopify
            payment checks less refunds. Refresh payments in Commerce. Only
            matching currencies are compared. This estimate does not establish
            causation.
          </p>
        </>
      )}
    </div>
  );
}
