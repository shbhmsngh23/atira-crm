import type { BroadcastRecipient as Row } from '@/types';
import { readyForDelivery } from '@/lib/whatsapp/broadcast-retry';

export const segmentLabels = {
  all: 'All recipients',
  unread: 'Delivered without read receipt',
  silent: 'Read without reply',
  responded: 'Replied',
  optout: 'Opted out',
  delayed: 'Delayed retries',
  held: 'Awaiting confirmation',
  retry: 'Failed and retryable',
};
export function inSegment(r: Row, key: string, now: number) {
  const replied = !!r.replied_at || r.status === 'replied';
  const read = !!r.read_at || r.status === 'read';
  switch (key) {
    case 'all':
      return true;
    case 'unread':
      return (
        !read && !replied && (!!r.delivered_at || r.status === 'delivered')
      );
    case 'silent':
      return read && !replied;
    case 'responded':
      return replied;
    case 'optout':
      return r.error_message === 'Broadcast opt-out';
    case 'delayed':
      return (
        r.status === 'pending' &&
        !!r.retry_after &&
        Date.parse(r.retry_after) > now
      );
    case 'held':
      return (
        !!r.dispatch_started_at && ['pending', 'failed'].includes(r.status)
      );
    case 'retry':
      return r.status === 'failed' && readyForDelivery(r, now);
    default:
      return false;
  }
}
export async function collectPages<T extends { id: string }>(
  load: (offset: number, size: number) => Promise<T[]>
) {
  const rows: T[] = [];
  const ids = new Set<string>();
  const size = 500;
  while (true) {
    const page = await load(rows.length, size);
    for (const row of page) {
      if (ids.has(row.id))
        throw new Error('List changed. Refresh before exporting.');
      ids.add(row.id);
      rows.push(row);
    }
    if (page.length < size) return rows;
  }
}

export function failureReasons(rows:Row[]){
 const reasons=new Map<string,number>()
 for(const row of rows){
  if(row.status!=='failed')continue
  const reason=row.error_message?.trim()||'No reason recorded'
  reasons.set(reason,(reasons.get(reason)??0)+1)
 }
 return Array.from(reasons).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
}
