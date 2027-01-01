import { afterEach, expect, it, vi } from 'vitest';
import { targets } from './connectors';
import { createRemote, mapped, person } from './records';
import { rule, selection } from './bulk';
const id = '01234567-0123-0123-0123-012345678901';
const value = person('Ada Sample', 'Ada+qa@example.invalid');
const token = {
  access: 'test',
  refresh: 'test',
  expires: 0,
  instance: 'https://qa.my.salesforce.com',
};
afterEach(() => {
  vi.unstubAllGlobals();
});
it('validates exact domains, mapping presets and batch sizes', () => {
  expect(rule(' Example.invalid ', 'alternate').auto_domain).toBe(
    'example.invalid'
  );
  expect(rule('', 'standard').auto_domain).toBeNull();
  for (const domain of [
    '*.invalid',
    'a@b.com',
    'https://example.com',
    '-foo.com',
  ])
    expect(() => rule(domain, 'standard')).toThrow();
  expect(() => rule('', 'raw')).toThrow();
  expect(selection([id])).toEqual([id]);
  for (const ids of [
    [],
    ['bad'],
    [id, id],
    Array.from(
      { length: 51 },
      (_, i) => id.slice(0, -2) + String(i).padStart(2, '0')
    ),
  ])
    expect(() => selection(ids)).toThrow();
});
it.each(targets)(
  'checks identity before creating and validates %s acknowledgement',
  async (p) => {
    const d =
      p === 'Zoho' ? 'in' : p === 'Google Sheets' ? 'qa-sheet-123456789' : '';
    const empty = () =>
      p === 'Zoho'
        ? new Response(null, { status: 204 })
        : p === 'HubSpot'
          ? new Response(null, { status: 404 })
          : Response.json({ totalSize: 0, values: [] });
    const rid =
      p === 'Salesforce'
        ? '003000000000123'
        : p === 'Google Sheets'
          ? id
          : '123';
    const f = vi
      .fn()
      .mockResolvedValueOnce(empty())
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          id: rid,
          data: [{ code: 'SUCCESS', details: { id: rid } }],
          updates: { updatedRows: 1 },
        })
      );
    vi.stubGlobal('fetch', f);
    const claim = vi.fn(async () => {
      expect(f).toHaveBeenCalledTimes(1);
    });
    expect(await createRemote(p, d, id, token, value, 'alternate', claim)).toBe(
      rid
    );
    expect(claim).toHaveBeenCalledOnce();
    const write = f.mock.calls[1][1];
    expect(write.method).toBe('POST');
    expect(write.redirect).toBe('error');
    expect(write.body).toContain(value.name);
    expect(write.body).toContain(value.email);
    expect(write.body).not.toMatch(/phone|refresh/);
    if (p === 'Google Sheets')
      expect(JSON.parse(write.body).values[0]).toEqual([
        id,
        value.email,
        value.name,
      ]);
    expect(mapped(p, value, 'standard')).not.toEqual(
      mapped(p, value, 'alternate')
    );
    f.mockResolvedValueOnce(Response.json({ values: [[id]], totalSize: 1 }));
    await expect(
      createRemote(p, d, id, token, value, 'standard', claim)
    ).rejects.toThrow();
    f.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(
      createRemote(p, d, id, token, value, 'standard', claim)
    ).rejects.toThrow();
    expect(claim).toHaveBeenCalledOnce();
    f.mockResolvedValueOnce(empty());
    await expect(
      createRemote(p, d, id, token, value, 'standard', async () => {
        throw Error();
      })
    ).rejects.toThrow();
    expect(f.mock.calls.filter((c) => c[1].method === 'POST')).toHaveLength(1);
  }
);
