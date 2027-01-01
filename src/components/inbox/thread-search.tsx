import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { emptySearch } from '@/lib/thread-search';
const field = 'min-w-0 rounded-md border bg-background p-1.5 text-xs';
export function ThreadSearch({
  query,
  change,
  position,
  total,
  move,
  close,
}: {
  query: typeof emptySearch;
  change: (q: typeof emptySearch) => void;
  position: number;
  total: number;
  move: (delta: number) => void;
  close: () => void;
}) {
  const update =
    (key: keyof typeof emptySearch) => (e: { target: { value: string } }) =>
      change({ ...query, [key]: e.target.value });
  return (
    <section
      aria-label="Conversation search"
      className="space-y-2 border-b p-2"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (
          e.key === 'Enter' &&
          e.target instanceof HTMLInputElement &&
          e.target.type === 'search'
        ) {
          e.preventDefault();
          move(e.shiftKey ? -1 : 1);
        }
      }}
    >
      <div className="flex items-center gap-2">
        <input
          autoFocus
          type="search"
          aria-label="Find message"
          className={field + ' flex-1'}
          placeholder="Search loaded messages"
          value={query.text}
          onChange={update('text')}
        />
        <span role="status" className="text-xs tabular-nums">
          {total
            ? position + 1 + ' of ' + total
            : Object.values(query).some(Boolean)
              ? 'No matches'
              : 'Filter'}
        </span>
        <button
          aria-label="Previous match"
          disabled={total < 2}
          onClick={() => move(-1)}
        >
          <ChevronUp size={18} />
        </button>
        <button
          aria-label="Next match"
          disabled={total < 2}
          onClick={() => move(1)}
        >
          <ChevronDown size={18} />
        </button>
        <button aria-label="Close message search" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select
          aria-label="Message sender"
          className={field}
          value={query.sender}
          onChange={update('sender')}
        >
          <option value="">All senders</option>
          <option value="customer">Customer</option>
          <option value="agent">Agent</option>
          <option value="bot">Bot</option>
        </select>
        <select
          aria-label="Message type"
          className={field}
          value={query.kind}
          onChange={update('kind')}
        >
          <option value="">All types</option>
          {[
            'text',
            'image',
            'video',
            'audio',
            'document',
            'interactive',
            'template',
            'location',
          ].map((k) => (
            <option key={k} value={k}>
              {k[0].toUpperCase() + k.slice(1)}
            </option>
          ))}
        </select>
        <label>
          From{' '}
          <input
            type="date"
            className={field}
            max={query.through}
            value={query.from}
            onChange={update('from')}
          />
        </label>
        <label>
          Through{' '}
          <input
            type="date"
            className={field}
            min={query.from}
            value={query.through}
            onChange={update('through')}
          />
        </label>
        <button onClick={() => change(emptySearch)} className="text-primary">
          Clear filters
        </button>
      </div>
    </section>
  );
}
