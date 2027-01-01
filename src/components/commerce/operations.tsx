'use client';
import { Connections } from './connections';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { targets, type Target } from '@/lib/commerce/connectors';
import type { Cart, Store } from '@/lib/commerce/cart';
import type { Stock } from '@/lib/commerce/admin';
export type Connected = Store & {
  revision: string;
  sync_due?: string;
  synced_at?: string;
  sync_failed?: boolean;
  inventory?: Stock;
};
export type Options = {
  contacts: { id: string; name: string; email: string }[];
  templates: { id: string; name: string; language: string; body: string }[];
};
export type Run = (
  input: Record<string, unknown>
) => Promise<boolean | undefined>;
export function useTools(enabled: boolean, account: string | null) {
  const [options, set] = useState<Options>();
  const [revision, bump] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch('/api/commerce/tools', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (r) => {
        if (r.ok) {
          const value = await r.json();
          if (!controller.signal.aborted) set(value);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [enabled, account, revision]);
  return { options, refreshContacts: () => bump((n) => n + 1) };
}
const field =
  'rounded-md border bg-background px-2 py-2 text-sm min-w-0 max-w-full';
export function Tools({
  store,
  options,
  refreshContacts,
  run,
  busy,
  owner,
}: {
  store?: Connected | null;
  options?: Options;
  refreshContacts: () => void;
  run: Run;
  busy: boolean;
  owner: boolean;
}) {
  const [target, setTarget] = useState<Target>('HubSpot');
  const [contact, setContact] = useState('');
  const detail = options?.contacts.find((c) => c.id === contact);
  return (
    <div className="space-y-3">
      {owner && (
        <Connections refreshContacts={refreshContacts} options={options} />
      )}
      <details className="bg-card rounded-xl border p-4">
        <summary className="cursor-pointer font-medium">
          Contact integrations
        </summary>
        <p className="text-muted-foreground my-3 text-sm">
          Send one contact’s name, email and phone using a temporary access
          token. Tokens are not saved. Sheets appends a row every time. The CRMs
          update or create a contact.
        </p>
        <form
          key={target}
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            if (
              !detail ||
              !confirm(
                'Send ' +
                  detail.email +
                  ' and contact details to ' +
                  target +
                  '?'
              )
            )
              return;
            const token = String(f.get('token') || '').trim();
            const password = form.elements.namedItem(
              'token'
            ) as HTMLInputElement;
            password.value = '';
            await run({
              action: 'export',
              target,
              contact,
              destination: String(f.get('destination') || '').trim(),
              token,
              confirm: true,
            });
          }}
        >
          <select
            aria-label="Destination service"
            className={field}
            value={target}
            onChange={(e) => setTarget(e.target.value as Target)}
          >
            {targets.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select
            aria-label="Export contact"
            className={field}
            required
            value={contact}
            onChange={(e) => setContact(e.target.value)}
          >
            <option value="">Choose a recent contact</option>
            {options?.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.email}
              </option>
            ))}
          </select>
          {target !== 'HubSpot' && (
            <input
              aria-label="Destination identifier"
              required
              name="destination"
              className={field}
              placeholder={
                target === 'Google Sheets'
                  ? 'Spreadsheet ID · tab named Atira'
                  : target === 'Salesforce'
                    ? 'org.my.salesforce.com'
                    : 'Zoho region · in, com, eu, com.au, jp, ca, sa'
              }
            />
          )}
          <input
            className={field}
            type="password"
            autoComplete="off"
            name="token"
            required
            aria-label="Connector access token"
            placeholder={target + ' access token'}
          />
          <Button type="submit" disabled={busy || !detail}>
            Export contact
          </Button>
        </form>
      </details>
      {store && (
        <details className="bg-card rounded-xl border p-4">
          <summary className="cursor-pointer font-medium">
            Shopify inventory and payments
          </summary>
          <p className="text-muted-foreground my-3 text-sm">
            Inventory refreshes approximately every 15 minutes while the
            scheduler is running. Orders can be reconciled below. Only the owner
            can connect credentials or request refunds.
          </p>
          {owner && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const token = String(
                  new FormData(form).get('token') || ''
                ).trim();
                if (
                  !confirm(
                    'Store the encrypted Admin API token for ' +
                      store.shop +
                      ' and enable automatic inventory checks?'
                  )
                )
                  return;
                form.reset();
                await run({ action: 'connect', token, confirm: true });
              }}
            >
              <input
                required
                type="password"
                autoComplete="off"
                name="token"
                aria-label="Shopify Admin API token"
                className={field + ' flex-1'}
                placeholder="Shopify Admin API access token"
              />
              <Button disabled={busy} type="submit">
                {store.sync_due ? 'Replace token' : 'Connect inventory'}
              </Button>
            </form>
          )}
          {store.sync_due && (
            <>
              <div className="my-3 flex flex-wrap items-center gap-2 text-xs">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run({ action: 'sync' })}
                >
                  Sync stock now
                </Button>
                {owner && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          'Remove the Admin API token and stop scheduled inventory checks and automated recovery?'
                        )
                      )
                        void run({ action: 'disconnect' });
                    }}
                  >
                    Disconnect API
                  </Button>
                )}
                {store.sync_failed
                  ? 'Sync incomplete'
                  : store.synced_at
                    ? 'Last synced ' +
                      new Date(store.synced_at).toLocaleString()
                    : 'Refresh after catalogue changes'}
              </div>
              <ul className="max-h-60 overflow-auto text-sm">
                {store.products.map((p) => {
                  const stock = store.inventory?.[p.variant];
                  return (
                    <li
                      key={p.sku}
                      className="flex justify-between border-t py-2"
                    >
                      <span>{p.name}</span>
                      <span>
                        {!stock
                          ? 'Unknown'
                          : !stock.available
                            ? 'Unavailable'
                            : stock.quantity === null
                              ? 'Available'
                              : stock.quantity + ' in stock'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </details>
      )}
    </div>
  );
}
export function CartTools({
  cart: c,
  options,
  run,
  busy,
  owner,
  connected,
}: {
  cart: Cart;
  options?: Options;
  run: Run;
  busy: boolean;
  owner: boolean;
  connected: boolean;
}) {
  const [id, set] = useState('');
  const t = options?.templates.find((v) => v.id === id);
  const f = c.finance;
  return (
    <div className="space-y-2">
      {c.recovery_result && (
        <p>
          Recovery · {c.recovery_result}
          {c.recovery_due
            ? ' · ' + new Date(c.recovery_due).toLocaleString()
            : ''}
        </p>
      )}
      {c.state === 'waiting' &&
        (c.recovery_due ? (
          <Button
            disabled={busy}
            onClick={() => void run({ action: 'cancel', cart: c.id })}
          >
            Cancel reminder
          </Button>
        ) : (
          connected && (
            <details>
              <summary className="cursor-pointer font-medium">
                Automate one reminder
              </summary>
              <p className="my-2 text-xs">
                Requires an approved marketing template with one checkout link
                variable and STOP instructions. Scheduled an hour after
                checkout, or in one minute if overdue. New customer replies and
                expired windows cancel delivery.
              </p>
              <select
                className={field}
                aria-label="Recovery template"
                value={id}
                onChange={(e) => set(e.target.value)}
              >
                <option value="">Select template</option>
                {options?.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.language}
                  </option>
                ))}
              </select>
              {t && <p className="my-2 whitespace-pre-wrap">{t.body}</p>}
              <Button
                disabled={!t || busy}
                onClick={() => {
                  if (
                    confirm(
                      'I verified marketing consent and no completed order. Schedule one WhatsApp reminder?'
                    )
                  )
                    void run({
                      action: 'schedule',
                      cart: c.id,
                      template: id,
                      consent: true,
                    });
                }}
              >
                Schedule reminder
              </Button>
            </details>
          )
        ))}
      {c.state === 'ordered' && (
        <>
          {f && (
            <p>
              {f.status} · {f.currency} {f.total} · Refunded {f.refunded} ·{' '}
              {new Date(f.checked).toLocaleString()}
            </p>
          )}
          {c.refund_state && <p>Refund · {c.refund_state}</p>}
          {connected && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run({ action: 'reconcile', cart: c.id })}
            >
              Reconcile payment
            </Button>
          )}
          {connected && owner && f?.refundable && !c.refund_state && (
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (
                  prompt(
                    'Full refund of ' +
                      f.currency +
                      ' ' +
                      f.total +
                      ' to the original payment method. No stock adjustment. Type the exact amount to authorize.'
                  ) === f.total
                )
                  void run({
                    action: 'refund',
                    cart: c.id,
                    amount: f.total,
                    currency: f.currency,
                    confirm: true,
                  });
              }}
            >
              Refund full payment
            </Button>
          )}
        </>
      )}
    </div>
  );
}
