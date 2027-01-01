import type { SupabaseClient } from '@/lib/backend/db-types';
import { loadBillingState } from '@/lib/billing/server';
import { runScheduledContact } from './engine';
export async function scheduledJobs(db: SupabaseClient) {
  const start = Date.now();
  const ready = await db.rpc('prepare_schedules');
  if (ready.error) throw ready.error;
  const plans = new Map<string, boolean>();
  for (let i = 0; i < 50 && Date.now() - start < 20000; i++) {
    const { data: job, error } = await db
      .rpc('claim_scheduled_contact')
      .maybeSingle<Parameters<typeof runScheduledContact>[0]>();
    if (error) throw error;
    if (!job) return;
    try {
      if (!plans.has(job.tenant))
        plans.set(job.tenant, (await loadBillingState(db, job.tenant)).usable);
      if (plans.get(job.tenant)) await runScheduledContact(job);
    } catch {
      console.error('[schedules] claimed target failed', job.rule_id);
    }
  }
}
