import { afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

vi.mock('@/lib/backend/cognito', () => ({
  authCookieNames: { access: 'access', id: 'id' },
  verifyCognitoAccessToken: async () => ({ claims: { sub: 'fixture' } }),
  verifyCognitoIdToken: async () => ({ claims: { sub: 'fixture' } }),
  issuePostgrestToken: async () => 'synthetic',
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const sample = [{ contact: { phone: '+15550001234' } }];
async function read(mask?: string, status = 200) {
  vi.stubEnv('ATIRA_TRUST_PROXY', 'alb-append');
  const headers = new Headers({
    'content-location': '/contacts',
    'content-range': '0-0/1',
  });
  if (mask) headers.set('x-atira-mask', mask);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(status === 403 ? { message: 'Denied' } : sample, {
        headers,
        status,
      })
    )
  );
  return GET(
    new NextRequest('https://example.invalid/api/db/contacts', {
      headers: { cookie: 'access=fixture; id=fixture', 'x-atira-mask': 'no' },
    }),
    { params: Promise.resolve({ path: ['contacts'] }) }
  );
}
it('redacts nested numbers at the browser boundary and preserves pagination', async () => {
  const res = await read('yes');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-range')).toBe('0-0/1');
  expect(res.headers.get('content-location')).toBeNull();
  expect(res.headers.get('x-atira-mask')).toBeNull();
  expect(await res.json()).toEqual([{ contact: { phone: '••••••1234' } }]);
});
it('preserves an authorized unmasked response', async () => {
  expect(await (await read('no')).json()).toEqual(sample);
});
it('refuses responses when required policy evidence is absent or invalid', async () => {
  expect((await read()).status).toBe(503);
  expect((await read('invalid')).status).toBe(503);
  expect((await read(undefined, 403)).status).toBe(403);
});
