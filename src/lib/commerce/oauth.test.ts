import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { targets } from './connectors';
import { authorize, exchange, instance, hash } from './oauth';
import { direction, record, person, fingerprint } from './records';
const id = '00000000-0000-0000-0000-000000000001';
const sheet = 'test-sheet-12345678';
const token = {
  access: 'old',
  refresh: 'persist',
  expires: 1,
  instance: 'https://tenant.my.salesforce.com',
};
const base = person('Alex Test', 'a@test.invalid');
const next = person('Kim Test', 'b@test.invalid');
const domain = (p: string) =>
  p === 'Zoho' ? 'in' : p === 'Google Sheets' ? sheet : '';
beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://test.invalid');
  vi.stubEnv(
    'CONNECTOR_OAUTH_JSON',
    JSON.stringify(
      Object.fromEntries(
        targets.map((p) => [p, { clientId: 'client', clientSecret: 'private' }])
      )
    )
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each(targets)(
  'requests offline authorization and keeps secrets private for %s',
  async (p) => {
    const u = new URL(authorize(p, domain(p), 'state', 'verify'));
    expect(u.searchParams.get('state')).toBe('state');
    expect(u.href).not.toContain('private');
    expect(u.searchParams.get('redirect_uri')).toBe(
      'https://test.invalid/api/commerce/connections/callback'
    );
    if (p === 'Google Sheets' || p === 'Salesforce')
      expect(u.searchParams.get('code_challenge')).toBe(hash('verify'));
    const f = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'a' }))
      .mockResolvedValueOnce(
        Response.json({
          access_token: 'b',
          refresh_token: 'new',
          instance_url: token.instance,
        })
      )
      .mockResolvedValueOnce(Response.json({ access_token: 'c' }));
    vi.stubGlobal('fetch', f);
    await expect(
      exchange(p, domain(p), { code: 'abc', verifier: 'verify' })
    ).rejects.toThrow();
    const rotated = await exchange(p, domain(p), token);
    expect(rotated.refresh).toBe('new');
    expect((await exchange(p, domain(p), rotated)).refresh).toBe('new');
    expect(f.mock.calls[2][1].body.get('refresh_token')).toBe('new');
  }
);
it('refuses unsafe destinations and ambiguous edits', () => {
  for (const s of [
    'https://a.develop.my.salesforce.com.evil.invalid',
    'https://a.develop.my.salesforce.com@evil.invalid',
    'https://a.other.my.salesforce.com',
    'http://a.my.salesforce.com',
    'https://a.my.salesforce.com@attacker.invalid',
    'https://attacker.invalid',
  ])
    expect(() => instance(s)).toThrow();
  expect(() => authorize('Zoho', 'in.example', 'x', 'y')).toThrow();
  expect(() => authorize('Google Sheets', '../', 'x', 'y')).toThrow();
  expect(() => person('Alex', 'bad')).toThrow();
  expect(direction(base, next, null)).toBe('Conflict');
  expect(direction(base, base, null)).toBe('Matched');
  expect(direction(next, base, fingerprint(base))).toBe('Export');
  expect(direction(base, next, fingerprint(base))).toBe('Import');
  expect(direction(next, person('Pat', base.email), fingerprint(base))).toBe(
    'Conflict'
  );
});
it.each(targets)('reads and updates only name and email for %s', async (p) => {
  const row = [id, base.name, base.email];
  const result = {
    HubSpot: {
      properties: { firstname: 'Alex', lastname: 'Test', email: base.email },
    },
    Salesforce: { FirstName: 'Alex', LastName: 'Test', Email: base.email },
    Zoho: {
      data: [{ First_Name: 'Alex', Last_Name: 'Test', Email: base.email }],
    },
    'Google Sheets': { values: [row] },
  }[p];
  const f = vi.fn().mockResolvedValueOnce(Response.json(result));
  if (p === 'Google Sheets') f.mockResolvedValueOnce(Response.json(result));
  f.mockResolvedValueOnce(
    Response.json({ updatedRows: 1, data: [{ code: 'SUCCESS' }] })
  );
  vi.stubGlobal('fetch', f);
  const r = await record(
    p,
    domain(p),
    p === 'Salesforce' ? '003000000000123' : p === 'Google Sheets' ? id : '123',
    token
  );
  expect(r.value).toEqual(base);
  await r.write(next);
  const opts = f.mock.calls.at(-1)![1];
  expect(opts.body).toContain(next.email);
  expect(opts.body).not.toMatch(/phone/i);
  expect(opts.redirect).toBe('error');
  expect(opts.method).toBe(
    ['Zoho', 'Google Sheets'].includes(p) ? 'PUT' : 'PATCH'
  );
});
it('never writes a moved or duplicate sheet row', async () => {
  const row = [id, base.name, base.email];
  const f = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ values: [row, row] }))
    .mockResolvedValueOnce(Response.json({ values: [row] }))
    .mockResolvedValueOnce(Response.json({ values: [] }));
  vi.stubGlobal('fetch', f);
  await expect(record('Google Sheets', sheet, id, token)).rejects.toThrow();
  const r = await record('Google Sheets', sheet, id, token);
  await expect(r.write(next)).rejects.toThrow();
  expect(f.mock.calls.every((c) => c[1].method === 'GET')).toBe(true);
});

it('accepts Salesforce Developer Edition instances', () => {
  const url = 'https://orgfarm-test-dev-ed.develop.my.salesforce.com';
  expect(instance(url)).toBe(url);
});

it('keeps HubSpot authorization aligned with the deployed project', async () => {
  const { default: manifest } =
    await import('../../../integrations/hubspot/src/app/app-hsmeta.json');
  vi.stubEnv('APP_URL', 'https://chat.atiralabs.com');
  const url = new URL(authorize('HubSpot', '', 'state', 'nonce'));
  expect(manifest.config.auth.redirectUrls).toEqual([
    url.searchParams.get('redirect_uri'),
  ]);
  expect(manifest.config.auth.requiredScopes.slice().sort()).toEqual(
    url.searchParams.get('scope')!.split(' ').sort()
  );
});

it('keeps the Salesforce Developer Edition endpoint when the refresh response omits it', async () => {
  const host = 'https://qa-dev-ed.develop.my.salesforce.com';
  const requests = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        access_token: 'first',
        refresh_token: 'r1',
        instance_url: host,
      })
    )
    .mockResolvedValueOnce(
      Response.json({ access_token: 'second', refresh_token: 'r2' })
    )
    .mockResolvedValueOnce(
      Response.json({ FirstName: 'Alex', LastName: 'Test', Email: base.email })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', requests);
  const auth = await exchange('Salesforce', '', {
    code: 'test',
    verifier: 'challenge',
  });
  expect(requests.mock.calls[0][1].body.get('code_verifier')).toBe('challenge');
  const renewed = await exchange('Salesforce', '', auth);
  expect(renewed.refresh).toBe('r2');
  const contact = await record('Salesforce', '', '003000000000123', renewed);
  await contact.write(next);
  for (const [url, opts] of requests.mock.calls.slice(2)) {
    expect(new URL(url).origin).toBe(host);
    expect(opts.headers.Authorization).toBe('Bearer second');
  }
});
