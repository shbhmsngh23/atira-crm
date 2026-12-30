'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Clock3,
  History,
  UserRound,
  Sparkles,
  Check,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  delays,
  modeLabel,
  type Routing,
  type HistoryRow,
} from '@/lib/ai/reply-mode';

type Props = {
  conversationId: string;
  revision?: number;
  assigned?: string;
  status: string;
  currentUserId?: string;
  names: Record<string, string>;
  onChange: (row: Routing) => void;
};
type Snapshot = { row: Routing; agent: string | null; history: HistoryRow[] };
const button =
  'inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 font-medium hover:bg-muted disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary';
export function AiThreadBanner({
  conversationId,
  revision,
  assigned,
  status,
  currentUserId,
  names,
  onChange,
}: Props) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [minutes, setMinutes] = useState(0);
  const [history, setHistory] = useState(false);
  const pending = useRef(false);
  const url = '/api/ai/autoreply/' + conversationId;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const r = await fetch(url, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!r.ok) throw Error();
        const next: Snapshot = await r.json();
        if (!controller.signal.aborted && !pending.current) {
          setData((prev) =>
            prev && prev.row.ai_revision > next.row.ai_revision ? prev : next
          );
          setFailure(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailure(true);
      }
    }
    void load();
    window.addEventListener('focus', load);
    return () => {
      controller.abort();
      window.removeEventListener('focus', load);
    };
  }, [url, revision, assigned, status, refresh]);
  useEffect(() => {
    if (!data?.row.ai_resume_at) return;
    const tick = setTimeout(
      () => setRefresh((n) => n + 1),
      Math.max(15000, Date.parse(data.row.ai_resume_at) - Date.now() + 1000)
    );
    return () => clearTimeout(tick);
  }, [data, refresh]);
  async function change(action: string, duration = 0) {
    if (!data || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          revision: data.row.ai_revision,
          minutes: duration,
        }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Could not update conversation');
      setData({ ...data, row: result.row });
      onChange(result.row);
      setMinutes(0);
      toast.success(modeLabel(result.row, data.agent));
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : 'Unable to change reply mode'
      );
    } finally {
      pending.current = false;
      setBusy(false);
      setRefresh((n) => n + 1);
    }
  }
  if (failure)
    return (
      <button
        className="border-b p-2 text-xs"
        onClick={() => setRefresh((n) => n + 1)}
      >
        Reply controls unavailable · Retry
      </button>
    );
  if (!data)
    return (
      <div className="text-muted-foreground border-b p-2 text-xs">
        Loading reply controls…
      </div>
    );
  const { row, agent } = data;
  const human = !!row.assigned_agent_id || row.ai_autoreply_disabled;
  const mine = row.assigned_agent_id === currentUserId;
  const closed = row.status === 'closed';
  const owner = row.assigned_agent_id;
  const label = (id: string | null) =>
    id ? (id === currentUserId ? 'You' : names[id] || 'Teammate') : 'System';
  return (
    <section
      aria-label="Reply mode"
      className="bg-card border-y px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-36">
          <div role="status" className="flex items-center gap-1.5 font-medium">
            <span
              className={
                'size-2 shrink-0 rounded-full ' +
                (closed
                  ? 'bg-slate-400'
                  : owner
                    ? 'bg-blue-500'
                    : human
                      ? 'bg-amber-500'
                      : agent
                        ? 'bg-emerald-500'
                        : 'bg-slate-400')
              }
            />
            <span className="truncate">
              {modeLabel(row, agent)}
              {owner && !closed ? ' · ' + label(owner) : ''}
            </span>
          </div>
          {row.ai_resume_at && (
            <p className="text-muted-foreground mt-1">
              Auto-resume around{' '}
              {new Date(row.ai_resume_at).toLocaleString(undefined, {
                hour: 'numeric',
                minute: '2-digit',
                month: 'short',
                day: 'numeric',
              })}
            </p>
          )}
        </div>
        <button
          aria-label="Handover history"
          aria-expanded={history}
          className={button}
          onClick={() => setHistory(!history)}
        >
          <History size={14} /> History
        </button>
        <fieldset
          disabled={busy}
          className="flex w-full min-w-0 flex-wrap items-center gap-1"
        >
          {!closed && (
            <>
              <div className="bg-card inline-flex rounded-lg border p-0.5">
                <button
                  className={
                    button +
                    ' aria-pressed:bg-primary aria-pressed:text-primary-foreground'
                  }
                  aria-pressed={!!agent && !human}
                  disabled={!agent || !human}
                  title={
                    agent
                      ? 'Release assignment and resume on the next message'
                      : 'Enable an agent for this channel in AI Agents'
                  }
                  onClick={() => change('ai')}
                >
                  <Sparkles size={14} />
                  AI
                </button>
                <button
                  className={
                    button + ' aria-pressed:bg-blue-600 aria-pressed:text-white'
                  }
                  aria-pressed={!!owner}
                  disabled={mine && row.ai_autoreply_disabled}
                  onClick={() => change('human', minutes)}
                >
                  <UserRound size={14} />
                  {mine ? 'Human' : owner ? 'Take over' : 'Human'}
                </button>
              </div>
              {agent && !(mine && row.ai_resume_at) && (
                <label className="flex items-center gap-1">
                  <Clock3 size={13} />
                  <select
                    className="bg-card max-w-32 rounded border py-1"
                    aria-label="Resume AI after takeover"
                    value={minutes}
                    onChange={(e) => setMinutes(Number(e.target.value))}
                  >
                    {delays.map((n) => (
                      <option key={n} value={n}>
                        {n === 0
                          ? 'Until resumed'
                          : n < 60
                            ? n + ' min'
                            : n / 60 + ' hr'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {agent && mine && (minutes > 0 || row.ai_resume_at) && (
                <button
                  className={button}
                  onClick={() => change('human', minutes)}
                >
                  {minutes ? 'Set timer' : 'Cancel timer'}
                </button>
              )}
              <button
                className={button + ' ml-auto'}
                disabled={human && !owner}
                onClick={() => change('queue')}
              >
                <UsersRound size={14} />
                Queue
              </button>
            </>
          )}
          <button
            className={button}
            onClick={() => change(closed ? 'reopen' : 'resolve')}
          >
            <Check size={14} />
            {closed ? 'Reopen' : 'Resolve'}
          </button>
        </fieldset>
      </div>
      {!closed && row.ai_handoff_summary && (
        <p
          className="text-muted-foreground mt-1 line-clamp-2"
          title={row.ai_handoff_summary}
        >
          {row.ai_handoff_summary}
        </p>
      )}
      {!agent && !closed && (
        <p className="text-muted-foreground mt-1">
          No active auto-reply agent for this channel.
        </p>
      )}
      {history && (
        <div className="mt-2 max-h-36 overflow-auto border-t py-1">
          <strong>Recent handovers</strong>
          {!data.history.length && <p>No changes recorded yet.</p>}
          {data.history.map((e, i) => (
            <p key={i} className="py-1">
              {new Date(e.created_at).toLocaleString()} · {label(e.actor_id)} →{' '}
              {e.mode}
              {e.assigned_to ? ' · ' + label(e.assigned_to) : ''}
              {e.resume_at
                ? ' · until ' + new Date(e.resume_at).toLocaleString()
                : ''}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
