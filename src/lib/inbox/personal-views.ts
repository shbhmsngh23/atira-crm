import type { Conversation, ConversationStatus } from '@/types';

export type View = {
  name: string;
  channel: string;
  assignee: string;
  filter: ConversationStatus | 'all' | 'unread';
  order: string;
  starred: boolean;
  tags: string[];
  since: string;
  until: string;
};
export type Preferences = { favorites: string[]; views: View[] };
export function preferenceKey(account?: string | null, user?: string) {
  return account && user
    ? 'atira:personal-inbox:v1:' + account + ':' + user
    : null;
}
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');
export function readPreferences(raw: string | null): Preferences {
  try {
    const data = JSON.parse(raw || '{}');
    if (strings(data.favorites) && Array.isArray(data.views)) {
      return {
        favorites: data.favorites,
        views: data.views
          .filter(
            (v: View) =>
              v &&
              typeof v.name === 'string' &&
              strings(v.tags) &&
              typeof v.starred === 'boolean' &&
              typeof v.since === 'string' &&
              typeof v.until === 'string' &&
              ['all', 'whatsapp', 'instagram', 'messenger'].includes(
                v.channel
              ) &&
              ['all', 'mine', 'unassigned', 'queue'].includes(v.assignee) &&
              ['all', 'unread', 'open', 'pending', 'closed'].includes(
                v.filter
              ) &&
              ['latest', 'oldest', 'unread'].includes(v.order)
          )
          .slice(0, 20),
      };
    }
  } catch {}
  return { favorites: [], views: [] };
}
export function orderInbox(
  rows: Conversation[],
  order: string,
  since: string,
  until: string
) {
  const time = (row: Conversation) =>
    Date.parse(row.last_message_at || row.created_at);
  const start = since ? Date.parse(since + 'T00:00:00') : -Infinity;
  const end = until ? Date.parse(until + 'T23:59:59.999') : Infinity;
  return rows
    .filter((r) => time(r) >= start && time(r) <= end)
    .sort((a, b) => {
      if (order === 'unread' && a.unread_count !== b.unread_count)
        return b.unread_count - a.unread_count;
      return order === 'oldest' ? time(a) - time(b) : time(b) - time(a);
    });
}
