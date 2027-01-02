import { it, expect } from 'vitest';
import { summarizeDays, clickCsv, type Day } from './meta-days';
import { calculate, returnsCsv } from './returns';
const metrics = {
  sent: 30,
  delivered: 25,
  amount: 10.05,
  currency: 'INR',
  clicks: [
    { type: 'url_button' as const, count: 10, label: 'Shop' },
    { type: 'unique_url_button' as const, count: 7, label: 'Shop' },
    { type: 'quick_reply_button' as const, count: 4, label: '=cmd' },
  ],
};
const day: Day = {
  day: '2026-10-01',
  sent: 30,
  delivered: 25,
  issue: null,
  checked: '2026-10-02',
  shared: false,
  metrics,
};
it('combines only complete daily snapshots without adding quick or unique clicks to total URL clicks', () => {
  const r = summarizeDays([day, { ...day, day: '2026-10-02' }], 60, 50);
  expect(r.spend?.amount).toBe(20.1);
  expect(r.url).toBe(20);
  expect(r.quick).toBe(8);
  expect(r.rate).toBe(40);
  expect(r.perClick).toBeCloseTo(1.005);
  expect(clickCsv(r)).toContain(`"'=cmd",quick_reply_button,4`);
});
it('withholds attribution for collisions, pending days, failures and counts that diverge', () => {
  for (const change of [
    { shared: true },
    { metrics: null },
    { issue: 'permission' },
    { sent: 31 },
    { metrics: { ...metrics, delivered: 24 } },
  ]) {
    const result = summarizeDays([{ ...day, ...change }], 30, 25);
    expect(result.complete).toBe(false);
    expect(result.spend).toBeNull();
    expect(result.buttons).toEqual([]);
    expect(result.url).toBeNull();
  }
  expect(summarizeDays([day, day], 60, 50).complete).toBe(false);
  expect(summarizeDays([day], 31, 25).complete).toBe(false);
});
it('keeps absent metrics unknown and refuses mixed currency totals', () => {
  const r = summarizeDays(
    [
      day,
      {
        ...day,
        day: '2026-10-02',
        metrics: { ...metrics, currency: 'USD', clicks: null },
      },
    ],
    60,
    50
  );
  expect(r.url).toBeNull();
  expect(r.spend).toBeNull();
  const empty = summarizeDays(
    [{ ...day, metrics: { ...metrics, amount: 0, clicks: [] } }],
    30,
    25
  );
  expect(empty.spend?.amount).toBe(0);
  expect(empty.url).toBeNull();
});
it('uses matched spend unless a manual invoice overrides it', () => {
  const report = {
    meta: { ...summarizeDays([day], 30, 25), checked: null },
    spend: null,
    rows: [],
    connected: false,
  };
  expect(calculate(report, 25, 5).perReply).toBeCloseTo(2.01);
  expect(returnsCsv(report, 7, 25, 5)).toContain('Meta,10,4,1.0050');
  expect(
    calculate(
      {
        ...report,
        spend: {
          amount: 5,
          currency: 'INR',
          revision: '1',
          recorded_at: 'today',
        },
      },
      25,
      5
    ).perReply
  ).toBe(1);
});
