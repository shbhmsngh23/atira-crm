import { it, expect } from 'vitest';
import { preferenceKey, readPreferences, orderInbox } from './personal-views';
import type { Conversation } from '@/types';
it('keeps preferences separate and rejects stale data', () => {
  expect(preferenceKey('a', 'x')).not.toEqual(preferenceKey('b', 'x'));
  expect(preferenceKey('a', 'x')).not.toEqual(preferenceKey('a', 'y'));
  expect(preferenceKey(null, 'x')).toBeNull();
  expect(readPreferences('{')).toEqual({ favorites: [], views: [] });
  expect(readPreferences('{"views":[null,{}],"favorites":["c"]}')).toEqual({
    favorites: ['c'],
    views: [],
  });
});
it('orders by latest activity and unread count including local end of day', () => {
  const rows = [
    { created_at: '2026-03-02T23:59:59.999', unread_count: 1 },
    { created_at: '2026-03-01T00:00:00', unread_count: 4 },
  ] as Conversation[];
  expect(orderInbox(rows, 'oldest', '', '')[0]).toBe(rows[1]);
  expect(orderInbox(rows, 'unread', '', '')[0]).toBe(rows[1]);
  expect(orderInbox(rows, 'latest', '2026-03-02', '2026-03-02')).toEqual([
    rows[0],
  ]);
  expect(orderInbox(rows, 'latest', '2026-03-03', '2026-03-02')).toEqual([]);
});
