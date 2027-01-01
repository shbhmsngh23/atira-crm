import { it, expect } from 'vitest';
import { matches, targetIds } from './retarget';
import type { BroadcastRecipient } from '@/types';
const row = (
  contact_id: string | null,
  status: BroadcastRecipient['status'],
  extra = {}
) => ({ contact_id, status, ...extra }) as BroadcastRecipient;
it('deduplicates, skips deleted contacts, opt outs and ambiguous duplicate histories', () => {
  const rows = [
    row('a', 'read'),
    row('a', 'read'),
    row('b', 'read'),
    row('b', 'replied'),
    row(null, 'read'),
    row('c', 'read', { error_message: 'Broadcast opt-out' }),
    row('d', 'failed', { read_at: 'now' }),
  ];
  expect(matches(rows, 'silent')).toEqual(['a']);
});
it('late reply receipts override older status values', () => {
  const rows = [
    row('a', 'delivered', { replied_at: 'now' }),
    row('b', 'delivered'),
    row('c', 'read'),
    row('d', 'sent'),
  ];
  expect(matches(rows, 'noReply')).toEqual(['b', 'c']);
  expect(matches(rows, 'unread')).toEqual(['b']);
  expect(matches(rows, 'responded')).toEqual(['a']);
});
it('rejects missing source or unsupported group before querying', async () => {
  await expect(targetIds({} as never)).rejects.toThrow();
  await expect(
    targetIds({} as never, { source: 'x', segment: 'all' } as never)
  ).rejects.toThrow();
});
