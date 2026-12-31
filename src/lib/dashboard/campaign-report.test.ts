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
