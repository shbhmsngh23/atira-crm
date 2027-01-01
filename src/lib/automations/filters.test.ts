import { it, expect } from 'vitest';
import { evaluateFilters, invalidGroup } from './filters';
import { validateTriggerForActivation } from './validate';
const hours = {
  kind: 'hours',
  zone: 'Asia/Kolkata',
  days: [1],
  value: '22:00',
  end: '06:00',
};
const group = (...rules: unknown[]) => ({ mode: 'all', rules });
it('handles midnight crossings on the starting weekday and exclusive end', () => {
  for (const [time, pass] of [
    ['2026-01-05T16:29Z', false],
    ['2026-01-05T16:30Z', true],
    ['2026-01-06T00:29Z', true],
    ['2026-01-06T00:30Z', false],
    ['2026-01-06T16:30Z', false],
  ] as const) {
    expect(evaluateFilters(group(hours), {}, new Date(time)).pass).toBe(pass);
    expect(
      evaluateFilters(group({ ...hours, kind: 'outside' }), {}, new Date(time))
        .pass
    ).toBe(!pass);
  }
});
it('uses local daylight saving offsets for a working-hours window', () => {
  const rule = group({
    ...hours,
    zone: 'America/New_York',
    value: '09:00',
    end: '10:00',
  });
  expect(evaluateFilters(rule, {}, new Date('2026-07-06T13:05Z')).pass).toBe(
    true
  );
  expect(evaluateFilters(rule, {}, new Date('2026-01-05T13:05Z')).pass).toBe(
    false
  );
});
it('combines exact email domain, company and case insensitive message checks', () => {
  const g = group(
    { kind: 'company', value: 'Atira' },
    { kind: 'domain', value: 'example.com' },
    { kind: 'starts', value: 'price' },
    { kind: 'contains', value: 'plan' },
    { kind: 'excludes', value: 'cancel' }
  );
  const sample = {
    message: 'Price for a plan?',
    company: 'ATIRA',
    email: 'owner@EXAMPLE.com',
  };
  expect(evaluateFilters(g, sample).pass).toBe(true);
  expect(
    evaluateFilters(g, { ...sample, email: 'owner@other.example.com' }).pass
  ).toBe(false);
  expect(evaluateFilters({ ...g, mode: 'any' }, { message: 'Plan' }).pass).toBe(
    true
  );
  expect(
    evaluateFilters(group({ kind: 'excludes', value: 'cancel' }), {}).pass
  ).toBe(false);
  expect(evaluateFilters(undefined, {}).pass).toBe(true);
});
it('invalid rules block activation and dispatch even in an OR group', () => {
  for (const invalid of [
    null,
    group(),
    group({ ...hours, zone: 'Mars/Base' }),
    group({ ...hours, days: [] }),
    group({ ...hours, end: '22:00' }),
    group({ ...hours, end: '25:00' }),
    group({ kind: 'domain', value: '@bad' }),
    group(...Array(11).fill(hours)),
    {
      mode: 'any',
      rules: [
        { kind: 'equals', value: 'yes' },
        { kind: 'unknown', value: 'ok' },
      ],
    },
  ]) {
    expect(invalidGroup(invalid)).toBeTruthy();
    expect(
      validateTriggerForActivation('new_message_received', { filters: invalid })
    ).toHaveLength(1);
    expect(evaluateFilters(invalid, { message: 'yes' }).pass).toBe(false);
  }
});
