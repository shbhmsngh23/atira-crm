import { it, expect } from 'vitest';
import { duration, receiptTimes } from './receipt-times';
it('uses independent timestamp pairs, excludes missing and negative values and includes the hour boundary', () => {
  const sent_at = '2026-06-16T08:00:00Z';
  const rows = [0, 60, 3600, 7200, -1].map((seconds) => ({
    sent_at,
    delivered_at: new Date(Date.parse(sent_at) + seconds * 1000).toISOString(),
  }));
  const [delivered, read, replied] = receiptTimes([
    ...rows,
    { sent_at, read_at: 'invalid', replied_at: '2026-06-16T14:30:00+05:30' },
    { read_at: sent_at },
  ]);
  expect(delivered).toEqual({
    label: 'Delivery',
    n: 4,
    median: 1830,
    p90: 7200,
    withinHour: 3,
  });
  expect(read.n).toBe(0);
  expect(duration(read.median)).toBe('—');
  expect(duration(replied.p90)).toBe('1.0 hr');
  expect(replied.withinHour).toBe(1);
});
