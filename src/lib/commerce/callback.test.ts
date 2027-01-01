import { it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { PostgrestClient } from '@supabase/postgrest-js';
import { POST } from '@/app/api/commerce/connections/route';
import { GET } from '@/app/api/commerce/connections/callback/route';
import { decrypt } from '@/lib/whatsapp/encryption';
const auth = vi.hoisted(() => ({
  accountId: 'workspace',
  userId: 'owner',
  db: vi.fn(),
}));
vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: auth.db }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => {
    expect(role).toBe('owner');
    return auth;
  },
  toErrorResponse: () => new Response(null, { status: 500 }),
}));
vi.mock('@/lib/billing/server', () => ({
  requireUsableSubscription: async () => {},
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('binds a real connect and callback to one workspace, browser and owner', async () => {
  const origin = 'https://crm.invalid';
  vi.stubEnv('APP_URL', origin);
  vi.stubEnv(
    'CONNECTOR_OAUTH_JSON',
    JSON.stringify({ HubSpot: { clientId: 'id', clientSecret: 'secret' } })
  );
  let state: Record<string, string> | undefined;
  let saved = '';
  auth.db.mockReturnValue(
    new PostgrestClient('https://db.invalid', {
      fetch: async (input, init) => {
        const path = new URL(String(input));
        if (path.pathname === '/connector_states') {
          if (init?.method === 'POST') state = JSON.parse(String(init.body));
          if (init?.method === 'DELETE') {
            const keys = ['owner_id', 'account_id', 'digest'];
            if (
              !state ||
              !keys.every(
                (k) => path.searchParams.get(k) === 'eq.' + state?.[k]
              ) ||
              !path.searchParams.has('expires_at')
            )
              return Response.json([]);
            state = undefined;
            const row = { provider: 'HubSpot', destination: '' };
            return Response.json(
              new Headers(init.headers)
                .get('accept')
                ?.includes('vnd.pgrst.object')
                ? row
                : [row]
            );
          }
        } else if (init?.method === 'POST')
          saved = JSON.parse(String(init.body)).credentials;
        return Response.json([]);
      },
    })
  );
  const exchange = vi
    .fn()
    .mockResolvedValue(
      Response.json({ access_token: 'access', refresh_token: 'refresh' })
    );
  vi.stubGlobal('fetch', exchange);
  const url = origin + '/api/commerce/connections';
  const start = (site: string) =>
    POST(
      new NextRequest(url, {
        method: 'POST',
        headers: { origin: site, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'connect', provider: 'HubSpot' }),
      })
    );
  expect((await start('https://other.invalid')).status).toBe(403);
  const res = await start(origin);
  const nonce = new URL((await res.json()).url).searchParams.get('state');
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const finish = (value: string) =>
    GET(
      new NextRequest(url + '/callback?code=test&state=' + nonce, {
        headers: { cookie: value },
      })
    );
  const result = async (value: string) =>
    (await finish(value)).headers.get('location');
  expect(await result('atira_connector=invalid')).toContain('failed');
  auth.accountId = 'wrong';
  expect(await result(cookie)).toContain('failed');
  auth.accountId = 'workspace';
  auth.userId = 'other';
  expect(await result(cookie)).toContain('failed');
  auth.userId = 'owner';
  expect(await result(cookie)).toContain(
    'connector=connected&provider=HubSpot'
  );
  expect(await result(cookie)).toContain('failed');
  expect(exchange).toHaveBeenCalledTimes(1);
  expect(saved).not.toContain('refresh');
  expect(JSON.parse(decrypt(saved)).refresh).toBe('refresh');
});

it('requires owner confirmation, validates mapping ownership and snapshots stored settings for full batches', async () => {
  const origin = 'https://crm.invalid';
  vi.stubEnv('APP_URL', origin);
  const field = '00000000-0000-0000-0000-000000000001';
  const saved: Record<string, unknown>[] = [];
  const db = new PostgrestClient('https://db.invalid', {
    fetch: async (input, init) => {
      const path = new URL(String(input));
      if (path.pathname === '/connector_accounts' && init?.method === 'GET') {
        expect(path.searchParams.get('account_id')).toBe('eq.workspace');
        return Response.json([
          {
            id: 'c',
            owner_id: 'owner',
            field_map: 'alternate',
            custom_map: { [field]: 'region' },
          },
        ]);
      }
      if (path.pathname === '/custom_fields') {
        expect(path.searchParams.get('account_id')).toBe('eq.workspace');
        return Response.json([{ id: field }]);
      }
      if (path.pathname === '/connector_batches') {
        saved.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 400 });
    },
  });
  auth.db.mockReturnValue(db);
  const run = (extra: object) =>
    POST(
      new NextRequest(origin + '/api/commerce/connections', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({
          provider: 'HubSpot',
          connection: 'c',
          ...extra,
        }),
      })
    );
  expect(
    (
      await run({
        action: 'rule',
        domain: '',
        mapping: 'standard',
        custom: { [field.replace(/1$/, '2')]: 'region' },
      })
    ).status
  ).toBe(400);
  expect((await run({ action: 'createAll', confirm: 'HubSpot' })).status).toBe(
    400
  );
  expect((await run({ action: 'syncAll', confirm: 'Zoho' })).status).toBe(400);
  expect(
    (
      await run({
        action: 'createAll',
        confirm: 'HubSpot',
        all: true,
        connection: 'foreign',
      })
    ).status
  ).toBe(409);
  expect(
    (
      await run({
        action: 'createAll',
        confirm: 'HubSpot',
        domain: 'EXAMPLE.invalid',
        custom_map: { bad: 'phone' },
      })
    ).status
  ).toBe(200);
  expect(saved).toEqual([
    {
      connection_id: 'c',
      operation: 'createAll',
      domain: 'example.invalid',
      field_map: 'alternate',
      custom_map: { [field]: 'region' },
    },
  ]);
});
