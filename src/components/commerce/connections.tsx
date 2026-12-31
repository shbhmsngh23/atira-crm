'use client';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { targets, type Target } from '@/lib/commerce/connectors';
import type { Options } from './operations';
type Pair = {
  id: string;
  contact_id: string;
  remote_id: string;
  status: string;
  checked_at: string | null;
};
type State = {
  available: Target[];
  connections: {
    id: string;
    provider: Target;
    destination: string;
    pairs: Pair[];
  }[];
};
const url = '/api/commerce/connections';
async function read(): Promise<State> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw Error();
  return res.json();
}
export function Connections({ options }: { options?: Options }) {
  const [state, set] = useState<State>(),
    [message, say] = useState(''),
    [busy, wait] = useState(false);
  const [provider, select] = useState<Target>('HubSpot');
  const c = state?.connections.find((x) => x.provider === provider);
  const sheets = provider === 'Google Sheets';
  useEffect(() => {
    let active = true;
    const result = new URLSearchParams(location.search).get('connector');
    read()
      .then((data) => {
        if (active) {
          set(data);
          if (result)
            say(
              result === 'connected'
                ? 'Connected successfully.'
                : 'Authorization failed. Check access and try again.'
            );
        }
      })
      .catch(() => {
        if (active) say('Connections unavailable. Refresh to retry.');
      });
    return () => {
      active = false;
    };
  }, []);
  async function run(action: string, extra: Record<string, unknown> = {}) {
    wait(true);
    say('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...extra, action, provider, connection: c?.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        say(data.error || 'Request failed.');
        return;
      }
      if (data.url) {
        location.assign(data.url);
        return;
      }
      set(await read());
    } catch {
      say('Refresh to check the latest status.');
    } finally {
      wait(false);
    }
  }
  const field = 'bg-background rounded-md border p-2 max-w-full';
  return (
    <section className="bg-card space-y-3 rounded-xl border p-4 text-sm">
      <h2 className="text-base font-medium">Two-way contact sync</h2>
      <p className="text-muted-foreground">
        Only linked contacts sync. Start with matching names and emails. Later
        changes to either field flow both ways. Phone numbers stay unchanged.
      </p>
      <div className="flex flex-wrap gap-2">
        {targets.map((p) => (
          <Button
            key={p}
            type="button"
            size="sm"
            variant={provider === p ? 'default' : 'outline'}
            disabled={busy}
            aria-pressed={provider === p}
            onClick={() => {
              select(p);
              say('');
            }}
          >
            {p}
            {state?.connections.some((x) => x.provider === p) ? ' ✓' : ''}
          </Button>
        ))}
      </div>
      {message && <p role="status">{message}</p>}
      {state && (
        <fieldset key={provider} disabled={busy} className="min-w-0 space-y-3">
          {!c ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  'connect',
                  Object.fromEntries(new FormData(e.currentTarget))
                );
              }}
            >
              {sheets && (
                <input
                  required
                  name="destination"
                  className={field}
                  aria-label="Spreadsheet ID"
                  placeholder="Spreadsheet ID"
                />
              )}
              {provider === 'Zoho' && (
                <select
                  name="destination"
                  aria-label="Zoho region"
                  className={field}
                >
                  <option value="in">India</option>
                  <option value="com">US</option>
                  <option value="eu">EU</option>
                </select>
              )}
              {state.available.includes(provider) ? (
                <Button type="submit">Connect {provider}</Button>
              ) : (
                <span>OAuth setup required for {provider}</span>
              )}
            </form>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all">
                  Connected to {provider} {c.destination}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (
                      confirm(
                        'Remove all links and saved credentials? Revoke access separately in the provider account.'
                      )
                    )
                      void run('disconnect');
                  }}
                >
                  Disconnect
                </Button>
              </div>
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    'link',
                    Object.fromEntries(new FormData(e.currentTarget))
                  );
                }}
              >
                <select
                  name="contact"
                  required
                  className={field}
                  aria-label="Atira sync contact"
                >
                  <option value="">Choose Atira contact</option>
                  {options?.contacts.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} · {o.email}
                    </option>
                  ))}
                </select>
                {sheets ? (
                  <span>Atira tab · A contact ID, B name, C email</span>
                ) : (
                  <input
                    required
                    className={field}
                    name="remote"
                    aria-label="External contact ID"
                    placeholder={provider + ' contact ID'}
                  />
                )}
                <Button type="submit">Link and sync</Button>
              </form>
              {c.pairs.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-3 border-t pt-3"
                >
                  <div className="min-w-0 flex-1 break-all">
                    <strong>
                      {options?.contacts.find((x) => x.id === p.contact_id)
                        ?.name || p.contact_id}
                    </strong>{' '}
                    · {p.remote_id}
                    <p>
                      {p.status}{' '}
                      {p.checked_at &&
                        ' · ' + new Date(p.checked_at).toLocaleString()}
                    </p>
                    {p.status === 'Conflict' && (
                      <p>
                        Sync paused. Match both names and emails manually, then
                        sync again.
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    onClick={() => run('sync', { pair: p.id })}
                  >
                    Sync now
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => run('unlink', { pair: p.id })}
                  >
                    Unlink
                  </Button>
                </div>
              ))}
              <p className="text-muted-foreground">
                The scheduler checks linked records after 15 minutes. Unlinking
                keeps both records.
              </p>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}
