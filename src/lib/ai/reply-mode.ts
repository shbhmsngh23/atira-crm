export const delays = [0, 15, 30, 60, 240, 1440] as const;
export type Routing = {
  ai_revision: number;
  ai_resume_at: string | null;
  ai_autoreply_disabled: boolean;
  ai_handoff_summary: string | null;
  assigned_agent_id: string | null;
  status: 'open' | 'pending' | 'closed';
};
export type HistoryRow = {
  mode: string;
  actor_id: string | null;
  assigned_to: string | null;
  created_at: string;
  resume_at: string | null;
};
export function transition(
  action: string,
  minutes: number,
  actor: string,
  now: number
) {
  if (!delays.some((v) => v === minutes) || (minutes && action !== 'human'))
    return null;
  if (action === 'resolve') return { status: 'closed', ai_resume_at: null };
  if (action === 'reopen') return { status: 'open' };
  if (action === 'queue')
    return {
      status: 'pending',
      ai_autoreply_disabled: true,
      assigned_agent_id: null,
      ai_handoff_summary: 'A teammate requested human support.',
      ai_resume_at: null,
    };
  if (action === 'human')
    return {
      status: 'open',
      ai_autoreply_disabled: true,
      assigned_agent_id: actor,
      ai_resume_at: minutes
        ? new Date(now + minutes * 60000).toISOString()
        : null,
      ai_handoff_summary: null,
    };
  if (action === 'ai')
    return {
      status: 'open',
      ai_autoreply_disabled: false,
      assigned_agent_id: null,
      ai_reply_count: 0,
      ai_handoff_summary: null,
      ai_resume_at: null,
    };
  return null;
}
export function modeLabel(row: Routing, agent: string | null) {
  if (row.status === 'closed') return 'Resolved';
  if (row.assigned_agent_id) return 'Human agent';
  if (row.ai_autoreply_disabled) return 'Awaiting human';
  return agent ? 'AI agent · ' + agent : 'Manual replies';
}
