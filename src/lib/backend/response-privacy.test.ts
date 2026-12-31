import { it, expect, vi, afterEach } from 'vitest';
import {
  observePolicy,
  privateResponse,
  integrationMask,
} from './response-privacy';
import type { SupabaseClient } from './db-types';

afterEach(() => {
  vi.unstubAllEnvs();
});
it('isolates concurrent requests and masks before serialization without mutating source data', async () => {
  const source = { phone: '15550001234', notes: 'call +1 (555) 000-1234' };
  const handler = privateResponse(async (mask: string) => {
    observePolicy(mask);
    await Promise.resolve();
    return Response.json(source, {
      status: 201,
      headers: { location: '/15550001234' },
    });
  });
  const [agent, owner] = await Promise.all([handler('yes'), handler('no')]);
  expect(await agent.json()).toEqual({
    phone: '••••••1234',
    notes: 'call ••••••1234',
  });
  expect(agent.status).toBe(201);
  expect(agent.headers.has('location')).toBe(false);
  expect(await owner.json()).toEqual(source);
  expect(source.phone).toBe('15550001234');
});
it('does not release records on missing policy or downgrade a masked response', async () => {
  vi.stubEnv('ATIRA_TRUST_PROXY', 'alb-append');
  expect(
    (
      await privateResponse(async () =>
        Response.json({ phone: '15550001234' })
      )()
    ).status
  ).toBe(503);
  const result = await privateResponse(async () => {
    observePolicy('yes');
    observePolicy('no');
    return Response.json({ phone: '15550001234' });
  })();
  expect(await result.text()).not.toContain('15550001234');
  await expect(
    integrationMask(
      { rpc: async () => ({ data: null }) } as unknown as SupabaseClient,
      'x'
    )
  ).rejects.toThrow('policy');
});
it('prevents masked drafts from replacing original stored data', async () => {
  const save = vi.fn(async (request: Request) =>
    Response.json(await request.json())
  );
  const request = new Request('https://example.invalid', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ steps: [{ text: 'Call ••••••1234' }] }),
  });
  expect((await privateResponse(save)(request)).status).toBe(422);
  expect(save).not.toHaveBeenCalled();
});
