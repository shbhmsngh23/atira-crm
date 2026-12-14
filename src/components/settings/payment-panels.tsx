'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Wallet, CreditCard } from 'lucide-react';
import { toast } from 'sonner';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { formatInr } from '@/lib/billing/plans';

interface WalletDetails {
  available_credits: number;
  reserved_credits: number;
  payments_enabled: boolean;
  packages: Array<{
    id: string;
    name: string;
    amount_paise: number;
    credits: number;
  }>;
  models: ModelRate[];
  ledger: Array<{
    delta_credits: number;
    reason: string;
    created_at: string;
    description?: string;
  }>;
}
type ModelRate = {
  provider: string;
  model: string;
  input_credits_per_million: number;
  output_credits_per_million: number;
};

export function WalletPanel({ eligible }: { eligible: boolean }) {
  const [wallet, setWallet] = useState<WalletDetails | null>(null);
  const rates = wallet?.models ?? [];
  const [choice, setChoice] = useState('');
  const [buying, setBuying] = useState(false);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const result = await fetch('/api/ai/credits', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!result.ok) throw new Error();
        const next = await result.json();
        if (!controller.signal.aborted) {
          setWallet(next);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    void load();
    window.addEventListener('focus', load);
    return () => {
      controller.abort();
      window.removeEventListener('focus', load);
    };
  }, [retry]);

  const pack = wallet?.packages.find((p) => p.id === choice);
  async function buy() {
    if (
      !pack ||
      buying ||
      !eligible ||
      !wallet?.payments_enabled ||
      !rates.length
    )
      return;
    setBuying(true);
    try {
      const response = await fetch('/api/ai/credits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ package_id: pack.id, fromBilling: true }),
      });
      const result = await response.json();
      if (!response.ok || !result.checkout_url)
        throw new Error(result.error || 'Checkout unavailable');
      window.location.assign(result.checkout_url);
    } catch (err) {
      setBuying(false);
      toast.error(err instanceof Error ? err.message : 'Checkout unavailable');
    }
  }
  if (failed)
    return (
      <div role="alert">
        Wallet unavailable.{' '}
        <Button variant="outline" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </Button>
      </div>
    );
  if (!wallet) return <p role="status">Loading AI wallet…</p>;
  return (
    <div className="space-y-5">
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <div className="flex items-center justify-between gap-4">
          <h3 className="flex items-center gap-2 font-medium">
            <Wallet className="size-5" />
            Prepaid AI credits
          </h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRetry((n) => n + 1)}
          >
            <RefreshCw className="size-4" />
            Refresh
          </Button>
        </div>
        <div>
          <p className="text-3xl font-semibold tabular-nums">
            {wallet.available_credits.toLocaleString()}{' '}
            <span className="text-base font-normal">available</span>
          </p>
          <p className="text-muted-foreground text-xs">
            {wallet.reserved_credits.toLocaleString()} reserved for requests in
            progress
          </p>
        </div>
        <p className="text-muted-foreground text-sm">
          Atira AI uses credits based on model and token usage. When you use
          your own API key, your provider bills you directly.
        </p>
        {!eligible ? (
          <p>Choose a subscription with AI access to add credits.</p>
        ) : !rates.length ? (
          <p role="status">
            Top-ups will be available when an Atira AI model is enabled.
          </p>
        ) : !wallet.payments_enabled || !wallet.packages.length ? (
          <p>Credit checkout is currently unavailable.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <select
              className="bg-background h-10 min-w-0 flex-1 rounded-md border px-3 text-sm"
              aria-label="Credit package"
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">Choose a credit package</option>
              {wallet.packages.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name} · {p.credits.toLocaleString()} credits ·{' '}
                  {formatInr(p.amount_paise)}
                </option>
              ))}
            </select>
            <Button disabled={!pack || buying} onClick={buy}>
              {buying
                ? 'Opening checkout…'
                : pack
                  ? 'Pay ' + formatInr(pack.amount_paise)
                  : 'Add credits'}
            </Button>
          </div>
        )}
        <Link
          href="/agents"
          className="text-primary inline-block text-sm underline"
        >
          Manage AI agents
        </Link>
      </section>
      {rates.length > 0 && (
        <section className="rounded-xl border p-5">
          <h3 className="font-medium">Credits per million tokens</h3>
          {rates.map((r) => (
            <div
              key={r.provider + r.model}
              className="mt-3 flex flex-wrap justify-between gap-2 text-sm"
            >
              <span>
                {r.provider} · {r.model}
              </span>
              <span>
                {Number(r.input_credits_per_million).toLocaleString()} input ·{' '}
                {Number(r.output_credits_per_million).toLocaleString()} output
              </span>
            </div>
          ))}
        </section>
      )}
      <section className="rounded-xl border p-5">
        <h3 className="font-medium">Recent transactions</h3>
        {!wallet.ledger.length && (
          <p className="text-muted-foreground mt-3 text-sm">
            No transactions yet.
          </p>
        )}
        {wallet.ledger.map((item, i) => (
          <div
            key={i}
            className="flex items-center justify-between gap-3 border-b py-3 text-sm last:border-0"
          >
            <div>
              {item.description || item.reason.replaceAll('_', ' ')}
              <p className="text-muted-foreground text-xs">
                {new Date(item.created_at).toLocaleString()}
              </p>
            </div>
            <span className="font-medium tabular-nums">
              {item.delta_credits > 0 ? '+' : ''}
              {item.delta_credits.toLocaleString()}
            </span>
          </div>
        ))}
      </section>
    </div>
  );
}

export function MetaPaymentPanel({ wabaId }: { wabaId?: string | null }) {
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 text-sm">
      <h3 className="flex items-center gap-2 text-base font-medium">
        <CreditCard className="size-5" />
        WhatsApp payment method
      </h3>
      <p>
        Meta bills your business directly for chargeable WhatsApp messages. Your
        subscription and AI credits are separate.
      </p>
      {wabaId ? (
        <>
          <p className="bg-muted rounded-lg p-3">
            WhatsApp Business Account{' '}
            <strong className="tabular-nums select-all">{wabaId}</strong>
          </p>
          <ol className="text-muted-foreground list-decimal space-y-2 pl-5">
            <li>
              Open Meta Billing and payments and select the business portfolio
              that owns this account.
            </li>
            <li>Choose WhatsApp accounts and match the account ID above.</li>
            <li>
              Choose Add payment method or manage the existing card. Confirm the
              payment status in Meta.
            </li>
          </ol>
          <a
            className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-md px-4 py-2"
            href="https://business.facebook.com/billing_hub"
            target="_blank"
            rel="noopener noreferrer"
          >
            Manage payment method in Meta <ExternalLink className="size-4" />
          </a>
          <p className="text-muted-foreground text-xs">
            Meta manages card details and payment status. Sandbox numbers are
            for testing only.
          </p>
        </>
      ) : (
        <Link
          className="text-primary inline-block underline"
          href="/settings?tab=whatsapp"
        >
          Connect WhatsApp to set up billing
        </Link>
      )}
    </section>
  );
}
