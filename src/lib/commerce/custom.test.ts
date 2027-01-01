import { it, expect, vi, afterEach } from 'vitest';
import { targets } from './connectors';
import { validateFields, remoteValues, textValue } from './custom';
import { direction, record, fingerprint, createRemote } from './records';
const id = '00000000-0000-0000-0000-000000000001',
  other = '00000000-0000-0000-0000-000000000002';
const props = {
  HubSpot: 'region',
  Zoho: 'Region',
  Salesforce: 'Region__c',
  'Google Sheets': 'F',
};
const token = {
  instance: 'https://org.my.salesforce.com',
  access: 'test',
  refresh: 'private',
  expires: 1,
};
const local = {
  name: 'QA Sample',
  email: 'qa@example.invalid',
  custom: { [id]: 'North' },
};
afterEach(() => vi.unstubAllGlobals());
it.each(targets)(
  'validates %s mapping, isolation, duplicates and protected fields',
  (p) => {
    expect(validateFields(p, { [id]: props[p] }, new Set([id]))).toEqual({
      [id]: props[p],
    });
    expect(() =>
      validateFields(p, { [id]: props[p] }, new Set([other]))
    ).toThrow();
    expect(() =>
      validateFields(p, { [id]: props[p], [other]: props[p] })
    ).toThrow();
    for (const name of [
      'Email',
      'phone',
      'id',
      'Owner',
      'constructor',
      '__proto__',
      'First_Name',
      'field,field',
      'a&b',
      'a.b',
    ])
      expect(() => validateFields(p, { [id]: name })).toThrow();
  }
);
it('prevents accidental field clearing and detects edits on either side', () => {
  expect(() => remoteValues({ [id]: 'region' }, {})).toThrow();
  expect(() => textValue({})).toThrow();
  expect(() => validateFields('Google Sheets', { [id]: 'C' })).toThrow();
  const next = { ...local, custom: { [id]: 'South' } };
  const both = { ...local, custom: { [id]: 'West' } };
  expect(direction(local, next, fingerprint(local))).toBe('Import');
  expect(direction(next, local, fingerprint(local))).toBe('Export');
  expect(direction(next, both, fingerprint(local))).toBe('Conflict');
  expect(
    fingerprint({ ...local, custom: { [id]: 'a', [other]: 'b' } })
  ).toEqual(fingerprint({ ...local, custom: { [other]: 'b', [id]: 'a' } }));
});
it.each(targets)(
  'round-trips mapped %s text without touching unrelated fields',
  async (p) => {
    const key = props[p],
      fields = { [id]: key };
    const destination =
      p === 'Google Sheets' ? 'qa-sheet-123456789' : p === 'Zoho' ? 'in' : '';
    const remote =
      p === 'Salesforce'
        ? '003000000000123'
        : p === 'Google Sheets'
          ? id
          : '123';
    const first = {
      HubSpot: {
        properties: {
          firstname: 'QA',
          lastname: 'Sample',
          email: local.email,
          region: 'North',
        },
      },
      Zoho: {
        data: [
          {
            First_Name: 'QA',
            Last_Name: 'Sample',
            Email: local.email,
            Region: 'North',
          },
        ],
      },
      Salesforce: {
        FirstName: 'QA',
        LastName: 'Sample',
        Email: local.email,
        Region__c: 'North',
      },
      'Google Sheets': {
        values: [[id, local.name, local.email, 'untouched', '', 'North']],
      },
    }[p];
    const f = vi.fn().mockResolvedValueOnce(Response.json(first));
    if (p === 'Google Sheets') f.mockResolvedValueOnce(Response.json(first));
    f.mockResolvedValueOnce(
      Response.json({ data: [{ code: 'SUCCESS' }], responses: [{}, {}] })
    );
    vi.stubGlobal('fetch', f);
    const result = await record(
      p,
      destination,
      remote,
      token,
      'standard',
      fields
    );
    expect(result.value).toEqual(local);
    await result.write({ ...local, custom: { [id]: '=South' } });
    const write = f.mock.calls.at(-1)![1].body;
    expect(write).toContain('=South');
    expect(write).not.toContain('untouched');
    if (p === 'Google Sheets') {
      expect(
        JSON.parse(write).data.map((x: { range: string }) => x.range)
      ).toEqual(['Atira!B1:C1', 'Atira!F1']);
      expect(JSON.parse(write).valueInputOption).toEqual('RAW');
    } else expect(write).toContain(key);
    f.mockResolvedValueOnce(
      p === 'HubSpot'
        ? new Response(null, { status: 404 })
        : p === 'Zoho'
          ? new Response(null, { status: 204 })
          : Response.json({ totalSize: 0, values: [] })
    );
    f.mockResolvedValueOnce(
      Response.json({
        id: remote,
        success: true,
        data: [{ code: 'SUCCESS', details: { id: remote } }],
        updates: { updatedRows: 1 },
      })
    );
    await expect(
      createRemote(
        p,
        destination,
        id,
        token,
        local,
        'standard',
        async () => {},
        fields
      )
    ).resolves.toBe(remote);
    expect(f.mock.calls.at(-1)![1].body).toContain('North');
  }
);
