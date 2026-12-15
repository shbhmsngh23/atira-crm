'use client';
import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatInr, type Plan, type BillingCycle } from '@/lib/billing/plans';
type Catalog = { mode: 'live' | 'test' | 'disabled'; plans: Plan[] };
export function PlanSetup() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch('/api/admin/subscription-plans', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted) {
          setError(false);
          setCatalog(data);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [reload]);
  async function linkPlan(id: string, cycle: BillingCycle, planId: string) {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/subscription-plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, cycle, planId }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not verify this plan');
      toast.success('Subscription plan linked');
      setReload((n) => n + 1);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to link this plan'
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <details className="bg-card rounded-xl border p-5">
      <summary className="cursor-pointer font-semibold">
        Subscription checkout ·{' '}
        {error ? 'Unavailable' : (catalog?.mode ?? 'Checking')}
      </summary>
      {error ? (
        <Button onClick={() => setReload((n) => n + 1)}>Retry</Button>
      ) : (
        catalog && (
          <>
            <p className="text-muted-foreground my-4 text-sm">
              {catalog.mode === 'disabled'
                ? 'In AWS, configure the Razorpay key ID, key secret and webhook secret before linking plans.'
                : 'Link an existing Razorpay plan to enable checkout. The price and billing cycle must match. Existing subscriptions stay unchanged.'}
            </p>
            <p className="text-muted-foreground mb-4 text-xs break-all">
              Webhook URL{' '}
              <code>{window.location.origin}/api/billing/webhook</code>
            </p>
            {catalog.plans.flatMap((plan) =>
              (['monthly', 'yearly'] as const).map((cycle) => {
                const id =
                  cycle === 'monthly'
                    ? plan.razorpay_plan_id_monthly
                    : plan.razorpay_plan_id_yearly;
                const amount =
                  cycle === 'monthly'
                    ? plan.price_monthly_paise
                    : plan.price_yearly_paise;
                const label =
                  plan.name + ' · ' + cycle + ' · ' + formatInr(amount);
                return (
                  <form
                    key={plan.id + cycle}
                    className="flex flex-wrap items-center gap-3 border-t py-3 text-sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void linkPlan(
                        plan.id,
                        cycle,
                        String(new FormData(e.currentTarget).get('planId'))
                      );
                    }}
                  >
                    <span className="min-w-48 flex-1">{label}</span>
                    {id ? (
                      <span>Linked · {id}</span>
                    ) : (
                      <>
                        <input
                          name="planId"
                          pattern="plan_[a-zA-Z0-9]+"
                          required
                          disabled={catalog.mode === 'disabled' || saving}
                          className="rounded-md border px-3 py-2"
                          aria-label={label + ' Razorpay plan ID'}
                          placeholder="Razorpay plan ID"
                        />
                        <Button
                          size="sm"
                          type="submit"
                          disabled={catalog.mode === 'disabled' || saving}
                        >
                          Verify and link
                        </Button>
                      </>
                    )}
                  </form>
                );
              })
            )}
          </>
        )
      )}
    </details>
  );
}
