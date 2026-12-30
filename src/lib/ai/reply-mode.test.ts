import { it, expect } from 'vitest';
import { transition, delays, modeLabel, type Routing } from './reply-mode';
const base: Routing = {
  ai_revision: 1,
  status: 'open',
  ai_autoreply_disabled: false,
  assigned_agent_id: null,
  ai_handoff_summary: null,
  ai_resume_at: null,
};
it.each([...delays])('uses a server-side %i minute deadline', (minutes) => {
  expect(transition('human', minutes, 'owner', 0)).toMatchObject({
    assigned_agent_id: 'owner',
    ai_autoreply_disabled: true,
    ai_resume_at: minutes ? new Date(minutes * 60000).toISOString() : null,
  });
});
it('rejects unrecognised modes and durations', () => {
  for (const n of [-1, 0.1, 99999, NaN])
    expect(transition('human', n, 'a', 1)).toBeNull();
  expect(transition('queue', 15, 'a', 1)).toBeNull();
  expect(transition('override', 0, 'a', 1)).toBeNull();
});
it('shows the correct state and explicitly releases ownership on resume', () => {
  expect(modeLabel(base, null)).toBe('Manual replies');
  expect(modeLabel(base, 'Ada')).toBe('AI agent · Ada');
  expect(modeLabel({ ...base, ai_autoreply_disabled: true }, 'Ada')).toBe(
    'Awaiting human'
  );
  expect(modeLabel({ ...base, assigned_agent_id: 'a' }, 'Ada')).toBe(
    'Human agent'
  );
  expect(modeLabel({ ...base, status: 'closed' }, 'Ada')).toBe('Resolved');
  expect(transition('ai', 0, 'a', 1)).toMatchObject({
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_resume_at: null,
    ai_handoff_summary: null,
  });
});
