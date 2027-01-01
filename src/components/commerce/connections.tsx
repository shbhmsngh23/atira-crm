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
  field_map?: string;
  checked_at: string | null;
};
type State = {
  available: Target[];
  connections: {
    id: string;
    provider: Target;
    destination: string;
    pairs: Pair[];
    field_map?: string;
    auto_domain?: string;
  }[];
};
const url = '/api/commerce/connections';
async function read(): Promise<State> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw Error();
  return res.json();
}
export function Connections({
  options,
  refreshContacts,
}: {
  options?: Options;
  refreshContacts: () => void;
}) {
  const [state, set] = useState<State>(),
    [message, say] = useState(''),
    [busy, wait] = useState(false);
  const [provider, select] = useState<Target>('HubSpot');
  const [query, search] = useState('');
  const [conflicts, filterConflicts] = useState(false);
  const contacts = new Map(options?.contacts.map((x) => [x.id, x]));
  const c = state?.connections.find((x) => x.provider === provider);
  const visible = c?.pairs.filter((p) => {
    const contact = contacts.get(p.contact_id);
    return (
      (!conflicts || p.status === 'Conflict') &&
      [contact?.name, contact?.email, p.remote_id].some((v) =>
        v?.toLowerCase().includes(query.trim().toLowerCase())
      )
    );
  });
  const sheets = provider === 'Google Sheets';
  useEffect(() => {
    let active = true;
    const result = new URLSearchParams(location.search).get('connector');
    read()
      .then((data) => {
        if (active) {
          set(data);
          const requested = new URLSearchParams(location.search).get(
            'provider'
          );
          const match = data.connections.find((x) => x.provider === requested);
          if (result === 'connected' && match) select(match.provider);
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
      if (action === 'refresh') {
        refreshContacts();
        set(await read());
        return;
      }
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
      if (data.queued !== undefined)
        say('Queued ' + data.queued + ' contacts. Refresh links for progress.');
      if (action === 'rule') say('Sync rules saved.');
      if (data.url) {
        location.assign(data.url);
        return;
      }
      if (action === 'sync' || action === 'link') refreshContacts();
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
              search('');
              filterConflicts(false);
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
              <details className="rounded-lg border p-3">
                <summary className="cursor-pointer font-medium">
                  Automatic creation & field mapping
                </summary>
                <form
                  key={JSON.stringify([c.field_map, c.auto_domain])}
                  className="mt-3 grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fields = Object.fromEntries(
                      new FormData(e.currentTarget)
                    );
                    if (
                      !fields.domain ||
                      confirm(
                        'Automatically send future contacts at ' +
                          fields.domain +
                          ' to ' +
                          provider +
                          '? This shares names and email addresses.'
                      )
                    )
                      void run('rule', fields);
                  }}
                >
                  <label>
                    Field mapping for new links
                    <select
                      className={field + ' block'}
                      name="mapping"
                      defaultValue={c.field_map || 'standard'}
                    >
                      <option value="standard">
                        {sheets
                          ? 'A ID · B name · C email'
                          : 'Split name → first and last · Email → email'}
                      </option>
                      <option value="alternate">
                        {sheets
                          ? 'A ID · B email · C name'
                          : 'Full name → last name · Email → email'}
                      </option>
                    </select>
                  </label>
                  <label>
                    Automatic creation domain
                    <input
                      className={field + ' block'}
                      name="domain"
                      placeholder="example.com"
                      defaultValue={c.auto_domain || ''}
                    />
                  </label>
                  <p>
                    Only new Atira contacts with a name and this exact email
                    domain are queued. Leave blank to disable. Existing links
                    keep their mapping and continue syncing.
                  </p>
                  <div>
                    <Button type="submit">Save sync rules</Button>
                  </div>
                </form>
                {provider === 'Zoho' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void run('renew')}
                  >
                    Renew Zoho access for creation
                  </Button>
                )}
              </details>
              <details className="rounded-lg border p-3">
                <summary className="cursor-pointer font-medium">
                  Bulk contact sync
                </summary>
                <form
                  className="mt-3 grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const ids = new FormData(e.currentTarget).getAll(
                      'contacts'
                    );
                    if (
                      ids.length &&
                      ids.length <= 50 &&
                      confirm(
                        'Queue ' +
                          ids.length +
                          ' new contacts in ' +
                          provider +
                          '? Names and emails will be shared. Existing matches require review.'
                      )
                    )
                      void run('create', { ids });
                  }}
                >
                  <p>
                    Select up to 50 unlinked contacts from the latest 200 with
                    email. Check consent before sharing. The scheduler processes
                    queued contacts in the background.
                  </p>
                  <div className="max-h-44 overflow-auto">
                    {options?.contacts
                      .filter(
                        (o) => !c.pairs.some((p) => p.contact_id === o.id)
                      )
                      .map((o) => (
                        <label key={o.id} className="block py-1">
                          <input type="checkbox" name="contacts" value={o.id} />{' '}
                          {o.name} · {o.email}
                        </label>
                      ))}
                  </div>
                  <div>
                    <Button type="submit">Create selected contacts</Button>
                  </div>
                </form>
              </details>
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
                  <span>
                    Atira tab · A contact ID,{' '}
                    {c.field_map === 'alternate'
                      ? 'B email, C name'
                      : 'B name, C email'}
                  </span>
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
              {c.pairs.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    className={field}
                    type="search"
                    aria-label="Search linked contacts"
                    placeholder="Name, email or external ID"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <label>
                    <input
                      type="checkbox"
                      checked={conflicts}
                      onChange={(e) => filterConflicts(e.target.checked)}
                    />{' '}
                    Conflicts only (
                    {c.pairs.filter((p) => p.status === 'Conflict').length})
                  </label>
                  <span aria-live="polite">
                    {visible?.length} of {c.pairs.length} links
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => run('refresh')}
                  >
                    Refresh links
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      !visible?.some((p) => !p.remote_id.startsWith('pending:'))
                    }
                    onClick={() => {
                      const ids = visible
                        ?.filter((p) => !p.remote_id.startsWith('pending:'))
                        .slice(0, 50)
                        .map((p) => p.id);
                      if (
                        ids?.length &&
                        confirm(
                          'Queue two-way sync of ' +
                            ids.length +
                            ' visible links in ' +
                            provider +
                            '?'
                        )
                      )
                        void run('bulk', { ids });
                    }}
                  >
                    Sync visible links (up to 50)
                  </Button>
                </div>
              )}
              {visible?.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-3 border-t pt-3"
                >
                  <div className="min-w-0 flex-1 break-all">
                    <strong>
                      {contacts.get(p.contact_id)?.name || p.contact_id}
                    </strong>{' '}
                    ·{' '}
                    {p.remote_id.startsWith('pending:')
                      ? 'Awaiting provider ID'
                      : p.remote_id}{' '}
                    {p.field_map === 'alternate' ? '· Alternate mapping' : ''}
                    {p.status === 'Review creation' && (
                      <p>
                        Check provider access and look for an existing email
                        match. Unlink this request before manually linking an
                        existing record or retrying.
                      </p>
                    )}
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
                    disabled={
                      p.remote_id.startsWith('pending:') &&
                      p.status !== 'Queued'
                    }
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
