import { it, expect } from 'vitest';
import { calculate, returnsCsv, validCost } from './returns';
const row = {
  currency_code: 'INR',
  orders: 2,
  gross: '11.10',
  refunds: '1.05',
  oldest_check: null,
};
const spend = { currency: 'INR', amount: 5, revision: 'v', recorded_at: 'now' };
const report = { connected: true, spend, rows: [row] };
it('accepts only non-negative amounts in valid currency units', () => {
  expect(validCost('0', 'INR')).toBe(true);
  expect(validCost('0.001', 'KWD')).toBe(true);
  expect(validCost('0.01', 'JPY')).toBe(false);
  for (const bad of ['', '-1', '0.001', 'NaN', '1e9', '1000000000000'])
    expect(validCost(bad, 'USD')).toBe(false);
  expect(validCost('2', 'XXX')).toBe(false);
});
it('uses refunds and keeps revenue separate by currency', () => {
  const r = calculate(
    { ...report, rows: [row, { ...row, currency_code: 'USD' }] },
    10,
    0
  );
  expect(r.perDelivery).toEqual(0.5);
  expect(r.perReply).toBeNull();
  expect(r.groups[0].net).toBe(10.05);
  expect(r.groups[0].ratio).toBeCloseTo(2.01);
  expect(r.groups[1].ratio).toBeNull();
  expect(r.groups[1].perOrder).toBeNull();
});
it('excludes unverified orders from revenue and suppresses multiples', () => {
  const r = { ...report, rows: [row, { ...row, currency_code: null }] };
  expect(calculate(r, 1, 1).groups[0].ratio).toBeNull();
  expect(returnsCsv(r, 30, 1, 1).split('\r\n')[1]).toBe(
    '30,INR,5,5.0000,5.0000,2,INR,2,11.10,1.05,10.05,,,,Manual,,,'
  );
});
it('distinguishes missing and zero costs', () => {
  expect(calculate({ ...report, spend: null }, 2, 2).perReply).toBeNull();
  const r = calculate({ ...report, spend: { ...spend, amount: 0 } }, 2, 2);
  expect(r.perReply).toBe(0);
  expect(r.groups[0].ratio).toBeNull();
});
