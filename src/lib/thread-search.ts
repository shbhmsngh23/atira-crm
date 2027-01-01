import type { Message } from '@/types';
export const emptySearch = {
  text: '',
  sender: '',
  kind: '',
  from: '',
  through: '',
};
export function matchingMessages(
  messages: Message[],
  thread: string,
  query: typeof emptySearch
) {
  const term = query.text.trim().normalize('NFKC').toLowerCase();
  if (!term && !query.sender && !query.kind && !query.from && !query.through)
    return [];
  return messages
    .filter((m) => {
      if (
        m.conversation_id !== thread ||
        (query.sender && query.sender !== m.sender_type) ||
        (query.kind && m.content_type !== query.kind)
      )
        return false;
      if (query.from || query.through) {
        const d = new Date(m.created_at);
        if (!Number.isFinite(d.getTime())) return false;
        const local = [
          d.getFullYear(),
          String(d.getMonth() + 1).padStart(2, '0'),
          String(d.getDate()).padStart(2, '0'),
        ].join('-');
        if (
          (query.from && local < query.from) ||
          (query.through && local > query.through)
        )
          return false;
      }
      return (
        !term ||
        [m.content_text, m.template_name].some((v) =>
          v?.normalize('NFKC').toLowerCase().includes(term)
        )
      );
    })
    .map((m) => m.id);
}
