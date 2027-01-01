import { it, expect } from 'vitest';
import { campaignReport, campaignCsv } from './campaign-report';
import type { Broadcast } from '@/types';
const row = {
  name: '=link,"unsafe"',
  template_name: 'demo',
  created_at: '2026-01-01T01:00:00+05:30',
  status: 'sent',
  total_recipients: 10,
  sent_count: 9,
  delivered_count: 8,
  read_count: 7,
  replied_count: 5,
  failed_count: 1,
} as Broadcast;
it('aggregates UTC dates with inclusive filters and excludes unsent campaigns', () => {
  const result = campaignReport(
    [
      row,
      row,
      { ...row, status: 'scheduled' },
      { ...row, status: 'draft' },
      { ...row, template_name: 'other' },
    ],
    '2025-12-31',
    '2025-12-31',
    'demo'
  );
  expect(result.days).toEqual([
    {
      date: '2025-12-31',
      campaigns: 2,
      audience: 20,
      sent: 18,
      delivered: 16,
      read: 14,
      replied: 10,
      failed: 2,
    },
  ]);
  expect(result.all.audience).toBe(20);
  expect(campaignReport([row], '2026-01-01', '', '').matched).toHaveLength(0);
  expect(campaignCsv([row])).toContain('"\'=link,""unsafe"""');
});

import {
  previousRange,
  rates,
  templateStats,
  templateCsv,
} from './campaign-report';
it('compares inclusive UTC windows across leap days and year boundaries', () => {
  expect(previousRange('2024-03-01', '2024-03-02')).toEqual([
    '2024-02-28',
    '2024-02-29',
  ]);
  expect(previousRange('2026-01-01', '2026-01-01')).toEqual([
    '2025-12-31',
    '2025-12-31',
  ]);
  expect(previousRange('', '2026-01-01')).toBeNull();
  expect(previousRange('2026-02-01', '2026-01-01')).toBeNull();
});
it('calculates weighted language-specific rates and protects template exports', () => {
  const base = { ...row, template_language: 'en', template_name: '=malicious' };
  const groups = templateStats(
    [
      base,
      { ...base, read_count: 1, replied_count: 0, delivered_count: 2 },
      { ...base, template_language: 'hi' },
    ],
    'reply'
  );
  expect(groups.map((g) => g.language)).toEqual(['hi', 'en']);
  expect(groups[1].rates.reply).toBe(50);
  expect(groups[1].rates.read).toBe(80);
  expect(templateCsv(groups)).toContain('"\'=malicious"');
  expect(templateCsv(groups)).toContain('"50.00"');
});
it('displays no rate for missing denominators or impossible counts', () => {
  const all = campaignReport([], '', '', '').all;
  expect(rates(all)).toEqual({
    delivery: null,
    read: null,
    reply: null,
    failure: null,
  });
  expect(rates({ ...all, sent: 3, delivered: 4 }).delivery).toBeNull();
  expect(rates({ ...all, sent: 3 }).delivery).toBe(0);
});
