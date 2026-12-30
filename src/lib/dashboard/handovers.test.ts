import { it, expect } from 'vitest';
import { handovers } from './handovers';
const change = (conversation_id: string, mode: string, min: number) => ({
  conversation_id,
  mode,
  created_at: new Date(min * 60000).toISOString(),
});
it('counts queue entries rather than repeated updates, separating assignment from resolution', () => {
  expect(
    handovers([
      change('a', 'Awaiting human', 0),
      change('b', 'Awaiting human', 1),
      change('a', 'Awaiting human', 2),
      change('a', 'Human agent', 4),
      change('b', 'Human agent', 9),
      change('a', 'Resolved', 10),
    ])
  ).toEqual({ requests: 2, assigned: 2, resolutions: 1, medianMinutes: 6 });
});
it('does not attribute an abandoned queue wait to a later takeover', () => {
  expect(
    handovers([
      change('a', 'Awaiting human', 0),
      change('a', 'Automatic routing', 3),
      change('a', 'Human agent', 10),
    ])
  ).toMatchObject({ assigned: 0, medianMinutes: null });
});
