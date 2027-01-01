import type { BroadcastRecipient, Contact } from '@/types';
import type { SupabaseClient } from '@/lib/backend/db-types';
import { collectPages, inSegment } from './campaign-segments';
export const segments = {
  unread: 'Delivered without read receipt',
  silent: 'Read without reply',
  responded: 'Replied',
  noReply: 'Delivered without reply',
};
export type Target = { source: string; segment: keyof typeof segments };
export function matches(
  rows: BroadcastRecipient[],
  segment: Target['segment']
) {
  const include = new Set<string>(),
    exclude = new Set<string>();
  for (const r of rows) {
    if (!r.contact_id) continue;
    const ok =
      segment === 'noReply'
        ? inSegment(r, 'silent', 0) || inSegment(r, 'unread', 0)
        : Object.hasOwn(segments, segment) && inSegment(r, segment, 0);
    if (
      !ok ||
      r.error_message === 'Broadcast opt-out' ||
      r.status === 'failed' ||
      r.status === 'pending'
    )
      exclude.add(r.contact_id);
    else include.add(r.contact_id);
  }
  return [...include].filter((id) => !exclude.has(id));
}
export async function targetIds(
  db: SupabaseClient,
  target?: Target,
  exclude: string[] = []
) {
  if (!target?.source || !Object.hasOwn(segments, target.segment))
    throw Error('Select a campaign and segment');
  const { data: source, error } = await db
    .from('broadcasts')
    .select('id,status')
    .eq('id', target.source)
    .single();
  if (error || source?.status !== 'sent')
    throw Error('Source campaign unavailable');
  const rows = await collectPages<BroadcastRecipient>(async (offset, size) => {
    const { data, error } = await db
      .from('broadcast_recipients')
      .select(
        'id,created_at,broadcast_id,contact_id,status,delivered_at,read_at,replied_at,error_message'
      )
      .eq('broadcast_id', target.source)
      .order('id')
      .range(offset, offset + size - 1);
    if (error) throw Error('Could not load campaign recipients');
    return data ?? [];
  });
  const ids = new Set(matches(rows, target.segment));
  if (exclude.length) {
    const tags = await collectPages(async (offset, size) => {
      const { data, error } = await db
        .from('contact_tags')
        .select('tag_id,contact_id')
        .in('tag_id', exclude)
        .order('contact_id')
        .order('tag_id')
        .range(offset, offset + size - 1);
      if (error) throw Error('Could not verify exclusions');
      return (data ?? []).map((r) => ({
        ...r,
        id: r.contact_id + ':' + r.tag_id,
      }));
    });
    for (const r of tags) ids.delete(r.contact_id);
  }
  return [...ids];
}
export async function targetContacts(
  db: SupabaseClient,
  target?: Target,
  exclude?: string[]
) {
  const ids = await targetIds(db, target, exclude),
    out: Contact[] = [];
  for (let i = 0; i < ids.length; i += 75) {
    const { data, error } = await db
      .from('contacts')
      .select('*')
      .in('id', ids.slice(i, i + 75));
    if (error) throw Error('Unable to load retargeting contacts');
    out.push(...(data ?? []));
  }
  return out;
}
