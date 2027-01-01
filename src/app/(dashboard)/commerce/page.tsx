'use client';
import { useState, useEffect, useCallback } from 'react';
import {
  Tools,
  CartTools,
  useTools,
  type Connected,
} from '@/components/commerce/operations';
import Link from 'next/link';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { canRemind, type Product, type Cart } from '@/lib/commerce/cart';

type Thread = { id: string; contact: { name?: string } | null };
type Data = {
  store: Connected | null;
  threads?: Thread[];
  carts?: Cart[];
};
const blank = () => ({ sku: '', name: '', variant: '' });
const field = 'rounded-md border bg-background p-2 text-sm w-full min-w-0';
const states = {
  new: 'Ready for checkout',
  sending: 'Check checkout delivery',
  waiting: 'Awaiting order',
  reminding: 'Check reminder delivery',
  reminded: 'Reminder sent',
  ordered: 'Order received',
  closed: 'Closed',
};
export default function Commerce() {
  const { accountRole, accountId } = useAuth();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [thread, setThread] = useState('');
  const [index, setIndex] = useState(0);
  const [products, setProducts] = useState<Product[]>([blank()]);
  const [now, setNow] = useState(0);
  const [due, setDue] = useState(false);
  const [callback, setCallback] = useState('');
  const manager = accountRole === 'owner' || accountRole === 'admin';
  const { options, refreshContacts } = useTools(manager, accountId);
  const load = useCallback(async () => {
    const res = await fetch('/api/commerce', { cache: 'no-store' });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Could not load commerce.');
    setError('');
    setData(result);
    setNow(Date.now());
    setIndex(0);
    setProducts(result.store?.products ?? [blank()]);
  }, []);
  useEffect(() => {
    setCallback(
      location.origin + '/api/commerce/shopify?workspace=' + accountId
    );
    void load().catch((e) => setError(e.message));
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [load, accountId]);
  async function act(input: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch('/api/commerce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, revision: data?.store?.revision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Action failed');
      if (input.action === 'import') {
        const current = products.filter((p) => p.sku || p.name || p.variant);
        const added = result.products.filter(
          (p: Product) => !current.some((c) => c.variant === p.variant)
        );
        if (current.length + added.length > 200)
          throw new Error('Too many variants. Map up to 200 per workspace.');
        setProducts([...current, ...added]);
        toast.success(
          added.length + ' new variants. Check Meta retailer IDs before saving.'
        );
        return true;
      }
      toast.success(
        result.saved
          ? 'Catalogue saved'
          : result.closed
            ? 'Cart closed'
            : 'Sent to WhatsApp'
      );
      await load();
      return true;
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : 'Refresh and verify delivery before retrying.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function run(input: Record<string, unknown>) {
    if (busy) return false;
    setBusy(true);
    try {
      const response = await fetch('/api/commerce/tools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, revision: data?.store?.revision }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || 'Verify operation status.');
      toast.success(result.message);
      if (input.action !== 'export') await load();
      return true;
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : 'Verify provider status before retrying.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  const store = data?.store;
  const threads = data?.threads ?? [];
  const carts = data?.carts ?? [];
  const label = (t: Thread) =>
    [t.contact?.name || 'Contact', t.id.slice(0, 8)].join(' · ');
  const chosen = threads.find((t) => t.id === thread);
  const reminders = carts.filter((c) => canRemind(c, now));
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">WhatsApp commerce</h1>
          <p className="text-muted-foreground text-sm">
            Share Meta products and follow Shopify checkouts.
          </p>
        </div>
        <Button
          disabled={busy}
          variant="outline"
          onClick={() => void load().catch((e) => setError(e.message))}
        >
          Refresh
        </Button>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Loading store…</p>
      ) : (
        <>
          {manager && (
            <Tools
              refreshContacts={refreshContacts}
              options={options}
              store={store}
              run={run}
              busy={busy}
              owner={accountRole === 'owner'}
            />
          )}
          {manager ? (
            <details
              key={store?.revision || 'new'}
              open={!store}
              className="bg-card rounded-xl border p-5"
            >
              <summary className="cursor-pointer font-medium">
                {store
                  ? store.shop + ' · Manage catalogue'
                  : 'Connect Shopify and Meta catalogue'}
              </summary>
              <form
                className="mt-4 space-y-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  if (
                    await act({
                      action: 'setup',
                      shop: String(f.get('shop')).trim().toLowerCase(),
                      catalog: String(f.get('catalog')).trim(),
                      secret: f.get('secret'),
                      products,
                    })
                  )
                    form.reset();
                }}
              >
                <p className="text-muted-foreground text-sm">
                  Use a catalogue already linked to your WhatsApp number. In
                  Shopify, configure an Order creation webhook in JSON format
                  using this URL and save its signing secret below.
                </p>
                <code className="bg-muted block rounded p-3 text-xs break-all">
                  {callback}
                </code>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="text-sm">
                    Shopify domain
                    <input
                      className={field}
                      required
                      name="shop"
                      readOnly={!!store}
                      defaultValue={store?.shop}
                      placeholder="store.myshopify.com"
                    />
                  </label>
                  <label className="text-sm">
                    Meta catalogue ID
                    <input
                      className={field}
                      required
                      name="catalog"
                      defaultValue={store?.catalog}
                      inputMode="numeric"
                    />
                  </label>
                  <label className="text-sm">
                    Webhook signing secret
                    <input
                      className={field}
                      type="password"
                      autoComplete="new-password"
                      name="secret"
                      required={!store}
                      placeholder={
                        store ? 'Leave blank to keep current secret' : ''
                      }
                    />
                  </label>
                </div>
                <p className="text-muted-foreground text-xs">
                  Use the retailer ID from Meta and the numeric variant ID from
                  Shopify. Shopify determines availability, prices, shipping and
                  taxes at checkout.
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex-1 text-sm">
                    Shopify product handle
                    <input
                      className={field}
                      name="handle"
                      placeholder="blue-cup"
                    />
                  </label>
                  <Button
                    type="button"
                    disabled={busy}
                    variant="outline"
                    onClick={(e) => {
                      const form = e.currentTarget.closest('form');
                      if (!form) return;
                      const f = new FormData(form);
                      void act({
                        action: 'import',
                        shop: String(f.get('shop')).trim().toLowerCase(),
                        handle: String(f.get('handle')).trim(),
                      });
                    }}
                  >
                    Import variants
                  </Button>
                  <p className="text-muted-foreground basis-full text-xs">
                    Imports available public variants once. Shopify SKUs are
                    suggestions. Verify each Meta retailer ID, then save.
                  </p>
                </div>
                {products.map((product, i) => (
                  <div
                    key={i}
                    className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"
                  >
                    {(['name', 'sku', 'variant'] as const).map((k) => (
                      <label key={k} className="text-xs">
                        {
                          {
                            name: 'Product name',
                            sku: 'Meta retailer ID',
                            variant: 'Shopify variant ID',
                          }[k]
                        }
                        <input
                          className={field}
                          required
                          value={product[k]}
                          onChange={(e) =>
                            setProducts(
                              products.map((p, j) =>
                                j === i ? { ...p, [k]: e.target.value } : p
                              )
                            )
                          }
                        />
                      </label>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={products.length === 1}
                      onClick={() =>
                        setProducts(products.filter((_, j) => j !== i))
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={products.length >= 200}
                    onClick={() => setProducts([...products, blank()])}
                  >
                    Add product
                  </Button>
                  <Button type="submit" disabled={busy}>
                    Save catalogue
                  </Button>
                </div>
              </form>
            </details>
          ) : !store ? (
            <p>Ask a workspace admin to connect a Shopify store.</p>
          ) : null}
          {store && (
            <>
              <section className="bg-card space-y-3 rounded-xl border p-5">
                <h2 className="font-semibold">Share a product</h2>
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                  <select
                    className={field}
                    aria-label="WhatsApp conversation"
                    value={thread}
                    onChange={(e) => setThread(e.target.value)}
                  >
                    <option value="">Choose a chat</option>
                    {threads.map((t) => (
                      <option key={t.id} value={t.id}>
                        {label(t)}
                      </option>
                    ))}
                  </select>
                  <select
                    className={field}
                    aria-label="Catalogue product"
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                  >
                    {store.products.map((p, i) => (
                      <option value={i} key={i}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    disabled={busy || !chosen}
                    onClick={() => {
                      if (
                        chosen &&
                        confirm(
                          'Send ' +
                            store.products[index].name +
                            ' to ' +
                            label(chosen) +
                            ' on WhatsApp?'
                        )
                      )
                        void act({ action: 'product', thread, index });
                    }}
                  >
                    Send product card
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">
                  Messages require an active customer window and pass the
                  workspace opt-out check.
                </p>
              </section>
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">Customer carts</h2>
                  <Button
                    variant="outline"
                    aria-pressed={due}
                    onClick={() => setDue(!due)}
                  >
                    {due
                      ? 'Show all carts'
                      : 'Recovery review (' + reminders.length + ')'}
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">
                  Latest 200 carts from 100 recent open chats. Review after one
                  hour without a matched order. Check Shopify first. Order
                  received does not confirm payment.
                </p>
                {!(due ? reminders : carts).length && (
                  <p className="rounded-xl border border-dashed p-6 text-center text-sm">
                    {due
                      ? 'No carts due for review.'
                      : 'Customer orders with matching catalogue items will appear here.'}
                  </p>
                )}
                {(due ? reminders : carts).map((c) => {
                  const contact = threads.find(
                    (t) => t.id === c.conversation_id
                  );
                  const customer = contact ? label(contact) : 'Customer';
                  return (
                    <article
                      key={c.id}
                      className="bg-card space-y-2 rounded-xl border p-4 text-sm"
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <Link
                          className="text-primary font-medium underline"
                          href={'/inbox?c=' + c.conversation_id}
                        >
                          {customer}
                        </Link>
                        <span>{states[c.state]}</span>
                      </div>
                      <p>
                        {c.items
                          .map((l) => l.name + ' × ' + l.quantity)
                          .join(' · ')}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {new Date(c.created_at).toLocaleString()}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {manager && (
                          <CartTools
                            cart={c}
                            options={options}
                            run={run}
                            busy={busy}
                            connected={!!store.sync_due}
                            owner={accountRole === 'owner'}
                          />
                        )}
                        {c.state === 'new' && (
                          <Button
                            disabled={busy}
                            onClick={() => {
                              if (
                                confirm(
                                  'Send a Shopify checkout link to ' +
                                    customer +
                                    '?'
                                )
                              )
                                void act({
                                  action: 'checkout',
                                  cart: c.id,
                                  thread: c.conversation_id,
                                });
                            }}
                          >
                            Send checkout
                          </Button>
                        )}
                        {canRemind(c, now) && (
                          <Button
                            disabled={busy}
                            onClick={() => {
                              if (
                                confirm(
                                  'I verified ' +
                                    customer +
                                    ' consented to a WhatsApp reminder and has no completed order in Shopify. Send one reminder now?'
                                )
                              )
                                void act({
                                  action: 'remind',
                                  cart: c.id,
                                  thread: c.conversation_id,
                                  consent: true,
                                });
                            }}
                          >
                            Send one reminder
                          </Button>
                        )}
                        {!['ordered', 'closed'].includes(c.state) && (
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                              if (confirm('Close this cart and stop recovery?'))
                                void act({
                                  action: 'close',
                                  cart: c.id,
                                  thread: c.conversation_id,
                                });
                            }}
                          >
                            Close cart
                          </Button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
