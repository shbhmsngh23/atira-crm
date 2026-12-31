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
