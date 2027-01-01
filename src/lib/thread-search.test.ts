import { it, expect } from 'vitest';
import type { Message } from '@/types';
import { emptySearch, matchingMessages } from './thread-search';
const message = {
  id: 'a',
  conversation_id: 'thread',
  content_type: 'text',
  content_text: 'Café invoice',
  sender_type: 'customer',
  created_at: new Date(2026, 11, 20, 23, 59).toISOString(),
} as Message;
const rows = [
  message,
  { ...message, id: 'hidden', conversation_id: 'other' },
  {
    ...message,
    id: 'b',
    content_type: 'template',
    sender_type: 'bot',
    template_name: 'winter_offer',
    content_text: undefined,
  },
] as Message[];
const find = (q: Partial<typeof emptySearch>) =>
  matchingMessages(rows, 'thread', { ...emptySearch, ...q });
it('searches only the active thread and normalizes text', () => {
  expect(find({ text: ' CAFE\u0301 ' })).toEqual(['a']);
  expect(find({ text: 'INVOICE', sender: 'bot' })).toEqual([]);
  expect(find({})).toEqual([]);
});
it('matches template names and message types', () => {
  expect(find({ text: 'WINTER', kind: 'template' })).toEqual(['b']);
  expect(find({ sender: 'customer' })).toEqual(['a']);
});
it('includes the entire local calendar day', () => {
  expect(find({ from: '2026-12-20', through: '2026-12-20' })).toEqual([
    'a',
    'b',
  ]);
  expect(find({ from: '2026-12-21' })).toEqual([]);
});
