import { it, expect, vi } from 'vitest';
import { scheduleProblem, scheduleSteps } from './schedule';
import { scheduledJobs } from './scheduler';
import { runScheduledContact } from './engine';
import { loadBillingState } from '@/lib/billing/server';
vi.mock('./engine', () => ({ runScheduledContact: vi.fn() }));
vi.mock('@/lib/billing/server', () => ({
  loadBillingState: vi.fn(async (_: unknown, id: string) => ({
    usable: id === 'active',
  })),
}));
const c = {
  days: [0, 3],
  zone: 'Asia/Kolkata',
  schedule: '00:01',
  tag_id: '12345678-1234-1234-1234-123456789abc',
  audience_confirmed: true,
};
it('requires explicit schedules and audience consent', () => {
  expect(scheduleProblem(c)).toBeNull();
  for (const bad of [
    { days: [] },
    { days: [-1] },
    { zone: 'Mars/City' },
    { schedule: '0 9 * * *' },
    { schedule: '24:00' },
    { tag_id: '' },
    { audience_confirmed: 'true' },
  ])
    expect(scheduleProblem({ ...c, ...bad })).toBeTruthy();
});
it('rejects nested non-template sends and waits only for timed rules', () => {
  const branch = [
    {
      step_type: 'condition',
      branches: {
        yes: [{ step_type: 'send_message' }],
        no: [{ step_type: 'wait' }],
      },
    },
  ];
  expect(scheduleSteps('time_based', branch)).toHaveLength(2);
  expect(scheduleSteps('tag_added', branch)).toHaveLength(0);
  expect(
    scheduleSteps('time_based', [{ step_type: 'send_template' }])
  ).toHaveLength(0);
});
it('only dispatches eligible claims and caches plan per workspace', async () => {
  const jobs = ['expired', 'active', 'active'].map((tenant) => ({ tenant }));
  const db = {
    rpc: (fn: string) =>
      fn === 'prepare_schedules'
        ? {}
        : { maybeSingle: () => ({ data: jobs.shift() }) },
  };
  await scheduledJobs(db as never);
  expect(loadBillingState).toHaveBeenCalledTimes(2);
  expect(runScheduledContact).toHaveBeenCalledTimes(2);
  expect(runScheduledContact).not.toHaveBeenCalledWith({ tenant: 'expired' });
});
