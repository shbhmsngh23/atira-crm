import { PostgrestClient } from '@supabase/postgrest-js';
import { it, expect, vi, afterEach } from 'vitest';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import type { SupabaseClient } from '@/lib/backend/db-types';
import { runPair } from './sync';
import { fingerprint } from './records';
vi.mock('@/lib/billing/server', () => ({
  loadBillingState: async () => ({ usable: true }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each(['Import', 'Export', 'Conflict', 'Paused'])(
  'runs a leased sync through PostgREST for %s',
  async (mode) => {
    vi.stubEnv(
      'CONNECTOR_OAUTH_JSON',
      JSON.stringify({ HubSpot: { clientId: 'test', clientSecret: 'private' } })
    );
    const name = mode === 'Import' ? 'Alex Test' : 'Pat Test';
    const email = 'test@example.invalid';
    const account = {
      id: 'a',
      provider: 'HubSpot',
      destination: '',
      owner_id: 'owner',
      account_id: 'tenant',
      credentials: encrypt(JSON.stringify({ refresh: 'old', expires: 0 })),
    };
    const pair = {
      contact_id: 'c',
      remote_id: '123',
      baseline: fingerprint({ name: 'Alex Test', email }),
    };
    const writes: string[] = [];
    let outcome = '',
      scope = '',
      cipher = '',
      requests = 0;
    const transport = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const row = (value: object) =>
        Response.json(
          new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object')
            ? value
            : [value]
        );
      switch (url.pathname) {
        case '/connector_accounts':
          if (body.credentials) cipher = body.credentials;
          return row(account);
        case '/connector_pairs':
          if (body.status) outcome = body.status;
          return row(pair);
        case '/profiles':
          return mode === 'Paused'
            ? Response.json([])
            : row({ user_id: 'owner' });
        case '/contacts':
          if (init?.method === 'PATCH') {
            scope = url.searchParams.get('account_id') || '';
            writes.push(body.name);
          }
          return row({ name, email, updated_at: '2026-01-01T00:00:00Z' });
        default:
          throw Error('unexpected request');
      }
    };
    const db = new PostgrestClient('https://db.invalid', {
      fetch: transport,
    }) as unknown as SupabaseClient;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      requests++;
      if (input.endsWith('/token'))
        return Response.json({
          refresh_token: 'rotated',
          access_token: 'access',
        });
      if (init.method === 'PATCH')
        writes.push(JSON.parse(String(init.body)).properties.firstname);
      return Response.json({
        properties: {
          firstname: mode === 'Export' ? 'Alex' : 'Robin',
          lastname: 'Test',
          email,
        },
      });
    });
    expect(await runPair(db, 'a', 'link')).toBe(true);
    expect(outcome).toBe(mode);
    if (mode === 'Paused') expect(requests).toBe(0);
    else {
      expect(cipher).not.toContain('rotated');
      expect(JSON.parse(decrypt(cipher)).refresh).toBe('rotated');
    }
    if (mode === 'Import') expect(scope).toBe('eq.tenant');
    expect(writes).toEqual(
      mode === 'Import' ? ['Robin Test'] : mode === 'Export' ? ['Pat'] : []
    );
  }
);

it.each([
  'created',
  'disabled',
  'changed domain',
  'lost response',
  'lost claim',
])('guards automatic creation when %s', async (mode) => {
  const id = '00000000-0000-0000-0000-000000000040';
  const link = {
    contact_id: id,
    status: 'Queued',
    automatic: true,
    field_map: 'alternate',
    remote_id: 'pending:' + id,
  };
  const c = {
    id: 'account',
    owner_id: 'owner',
    account_id: 'tenant',
    provider: 'HubSpot',
    destination: '',
    auto_domain: mode === 'disabled' ? null : 'example.invalid',
    credentials: encrypt(
      JSON.stringify({ access: 'dummy', expires: Date.now() + 120000 })
    ),
  };
  const db = new PostgrestClient('https://db.invalid', {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const row = (x: object) =>
        Response.json(
          new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object')
            ? x
            : [x]
        );
      switch (url.pathname) {
        case '/connector_accounts':
          return row(c);
        case '/profiles':
          return row({ user_id: 'owner' });
        case '/connector_pairs':
          if (body.status === 'Creating' && mode === 'lost claim')
            return Response.json(null, { status: 409 });
          Object.assign(link, body);
          return row(link);
        case '/contacts':
          return row({
            name: 'Test QA',
            email:
              mode === 'changed domain'
                ? 'a@other.invalid'
                : 'a@example.invalid',
          });
        default:
          throw Error('unexpected table');
      }
    },
  }) as unknown as SupabaseClient;
  const api = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'GET') return new Response(null, { status: 404 });
    if (mode === 'lost response') throw Error('timeout');
    return Response.json({ id: '401' });
  });
  vi.stubGlobal('fetch', api);
  await runPair(db, c.id, 'pair');
  expect(link.status).toBe(mode === 'created' ? 'Created' : 'Review creation');
  if (mode === 'created') expect(link.remote_id).toBe('401');
  else await runPair(db, c.id, 'pair');
  if (mode === 'disabled' || mode === 'changed domain')
    expect(api).not.toHaveBeenCalled();
  expect(
    api.mock.calls.filter(([, init]) => init.method === 'POST')
  ).toHaveLength(['created', 'lost response'].includes(mode) ? 1 : 0);
});
