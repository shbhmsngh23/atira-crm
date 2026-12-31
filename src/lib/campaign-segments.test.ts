import { it, expect } from 'vitest';
import { inSegment, collectPages } from './campaign-segments';
import type { BroadcastRecipient } from '@/types';
const row = (partial: Partial<BroadcastRecipient>) =>
  ({
    id: 'row',
    broadcast_id: 'bc',
    contact_id: null,
    status: 'failed',
    created_at: '2026-04-01',
    ...partial,
  }) as BroadcastRecipient;
it('keeps opt-outs and uncertain sends outside retryable failures', () => {
  for (const data of [
    { dispatch_started_at: 'now' },
    { error_message: 'Broadcast opt-out' },
    { whatsapp_message_id: 'accepted' },
    { error_message: 'Spam restriction' },
  ])
    expect(inSegment(row(data), 'retry', 0)).toBe(false);
  expect(inSegment(row({}), 'retry', 0)).toBe(true);
  expect(
    inSegment(
      row({ status: 'pending', retry_after: '2026-04-02' }),
      'delayed',
      0
    )
  ).toBe(true);
});
it('counts replies even when a delayed status event arrives', () => {
  const r = row({ status: 'delivered', read_at: 'now', replied_at: 'now' });
  expect(inSegment(r, 'silent', 0)).toBe(false);
  expect(inSegment(r, 'unread', 0)).toBe(false);
  expect(inSegment(r, 'responded', 0)).toBe(true);
  expect(inSegment(row({ status: 'read' }), 'silent', 0)).toBe(true);
});
it('loads complete pages and rejects overlapping pages', async () => {
  const rows = Array.from({ length: 1012 }, (_, i) => row({ id: String(i) }));
  expect(
    await collectPages(async (offset, size) =>
      rows.slice(offset, offset + size)
    )
  ).toEqual(rows);
  await expect(
    collectPages(async () => rows.slice(0, 500))
  ).rejects.toThrow('changed');
});
it('groups recorded failure reasons and excludes successful sends', async()=>{
 const {failureReasons}=await import('./campaign-segments')
 expect(failureReasons([row({error_message:'blocked'}),row({error_message:' blocked '}),row({}),row({status:'read'})])).toEqual([['blocked',2],['No reason recorded',1]])
})
