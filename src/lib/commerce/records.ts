import type { Target } from './connectors';
import { hash, instance, destination, type Tokens } from './oauth';
type Person = { name: string; email: string };
export function person(name: unknown, email: unknown): Person {
  if (
    typeof name !== 'string' ||
    typeof email !== 'string' ||
    !name.trim() ||
    name.length > 160 ||
    email.length > 254 ||
    !/^\S+@[^@\s]+\.[^@\s]+$/.test(email.trim()) ||
    /[\x00-\x1f]/.test(name)
  )
    throw Error();
  return {
    name: name.trim().replace(/\s+/g, ' '),
    email: email.trim().toLowerCase(),
  };
}
export const fingerprint = (p: Person) =>
  hash(JSON.stringify([p.name, p.email]));
export function direction(local: Person, remote: Person, base: string | null) {
  const a = fingerprint(local),
    b = fingerprint(remote);
  if (a === b) return 'Matched';
  if (!base || (a !== base && b !== base)) return 'Conflict';
  return a === base ? 'Import' : 'Export';
}
export function validId(p: Target, id: string) {
  return p === 'Salesforce'
    ? /^003[a-zA-Z0-9]{12}([a-zA-Z0-9]{3})?$/.test(id)
    : p === 'Google Sheets'
      ? /^[a-f0-9-]{36}$/.test(id)
      : /^[1-9]\d{0,24}$/.test(id);
}
export async function record(
  p: Target,
  d: string,
  id: string,
  t: Tokens,
  map: Mapping = 'standard'
) {
  destination(p, d);
  if (!validId(p, id)) throw Error();
  const google = p === 'Google Sheets',
    hub = p === 'HubSpot',
    zoho = p === 'Zoho';
  const url = google
    ? 'https://sheets.googleapis.com/v4/spreadsheets/' + d + '/values/Atira!'
    : hub
      ? 'https://api.hubapi.com/crm/v3/objects/contacts/' + id
      : zoho
        ? 'https://www.zohoapis.' + d + '/crm/v8/Contacts/' + id
        : instance(t.instance) + '/services/data/v63.0/sobjects/Contact/' + id;
  async function request(suffix: string, body?: unknown) {
    const r = await fetch(url + suffix, {
      headers: {
        Authorization: (zoho ? 'Zoho-oauthtoken ' : 'Bearer ') + t.access,
        'Content-Type': 'application/json',
      },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
      method: body ? (google || zoho ? 'PUT' : 'PATCH') : 'GET',
      body: JSON.stringify(body),
    });
    if (!r.ok) throw Error();
    return r.status === 204 ? {} : r.json();
  }
  const result = await request(
    google
      ? 'A:C'
      : hub
        ? '?properties=firstname,lastname,email'
        : zoho
          ? '?fields=First_Name,Last_Name,Email'
          : '?fields=FirstName,LastName,Email'
  );
  const data = hub ? result.properties : zoho ? result.data[0] : result;
  const rows: unknown[][] = google ? result.values : [];
  const row = rows.findIndex((v) => v[0] === id);
  if (google && rows.filter((v) => v[0] === id).length !== 1) throw Error();
  const first = hub ? data.firstname : zoho ? data.First_Name : data.FirstName;
  const last = hub ? data.lastname : zoho ? data.Last_Name : data.LastName;
  const value = google
    ? person(
        rows[row][map === 'alternate' ? 2 : 1],
        rows[row][map === 'alternate' ? 1 : 2]
      )
    : person(
        [first, last].filter(Boolean).join(' '),
        hub ? data.email : data.Email
      );
  return {
    value,
    async write(v: Person) {
      const fields = mapped(p, v, map);
      if (google) {
        const check = await request('A' + (row + 1) + ':C' + (row + 1));
        if (JSON.stringify(check.values?.[0]) !== JSON.stringify(rows[row]))
          throw Error();
        const saved = await request(
          'B' + (row + 1) + ':C' + (row + 1) + '?valueInputOption=RAW',
          { values: [fields] }
        );
        if (saved.updatedRows !== 1) throw Error();
      } else if (zoho) {
        const saved = await request('', fields);
        if (saved.data?.[0]?.code !== 'SUCCESS') throw Error();
      } else await request('', fields);
    },
  };
}

export type Mapping = 'standard' | 'alternate';
export function mapped(p: Target, v: Person, map: Mapping) {
  if (p === 'Google Sheets')
    return map === 'alternate' ? [v.email, v.name] : [v.name, v.email];
  const parts = map === 'alternate' ? [v.name] : v.name.split(' ');
  const last = parts.pop()!,
    first = parts.join(' ');
  if (p === 'HubSpot')
    return { properties: { firstname: first, lastname: last, email: v.email } };
  if (p === 'Zoho')
    return {
      data: [{ First_Name: first || null, Last_Name: last, Email: v.email }],
      trigger: [],
    };
  return { FirstName: first || null, LastName: last, Email: v.email };
}

// Never infer identity from an email match. The owner must explicitly link an existing record.
export async function createRemote(
  p: Target,
  d: string,
  id: string,
  t: Tokens,
  v: Person,
  map: Mapping,
  reserve: () => Promise<void>
) {
  destination(p, d);
  if (
    !validId('Google Sheets', id) ||
    !/^[a-z0-9._+%-]+@[a-z0-9.-]+$/.test(v.email)
  )
    throw Error();
  const sheet = p === 'Google Sheets',
    zoho = p === 'Zoho',
    hub = p === 'HubSpot';
  const root = sheet
    ? 'https://sheets.googleapis.com/v4/spreadsheets/' + d + '/values/Atira!A:C'
    : hub
      ? 'https://api.hubapi.com/crm/v3/objects/contacts'
      : zoho
        ? 'https://www.zohoapis.' + d + '/crm/v8/Contacts'
        : instance(t.instance) + '/services/data/v63.0';
  const call = (suffix: string, body?: unknown) =>
    fetch(root + suffix, {
      headers: {
        Authorization: (zoho ? 'Zoho-oauthtoken ' : 'Bearer ') + t.access,
        'Content-Type': 'application/json',
      },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    });
  const email = encodeURIComponent(v.email);
  const found = await call(
    sheet
      ? ''
      : hub
        ? '/' + email + '?idProperty=email'
        : zoho
          ? '/search?email=' + email
          : '/query?q=' +
            encodeURIComponent(
              "SELECT Id FROM Contact WHERE Email = '" + v.email + "' LIMIT 1"
            )
  );
  if (sheet) {
    if (!found.ok) throw Error();
    const rows = (await found.json()).values ?? [];
    if (
      !Array.isArray(rows) ||
      rows.some(
        (row: unknown[]) =>
          row[0] === id ||
          row
            .slice(1, 3)
            .some((x) => String(x).trim().toLowerCase() === v.email)
      )
    )
      throw Error();
  } else if (
    hub
      ? found.status !== 404
      : zoho
        ? found.status !== 204
        : !found.ok || (await found.json()).totalSize !== 0
  )
    throw Error();
  const fields = mapped(p, v, map);
  await reserve();
  const result = await call(
    sheet
      ? ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS'
      : hub || zoho
        ? ''
        : '/sobjects/Contact',
    sheet ? { values: [[id, ...(fields as string[])]] } : fields
  );
  if (!result.ok) throw Error();
  const saved = await result.json();
  const remote = sheet
    ? saved.updates?.updatedRows === 1 && id
    : zoho
      ? saved.data?.[0]?.code === 'SUCCESS' && saved.data[0].details?.id
      : hub || saved.success === true
        ? saved.id
        : null;
  if (typeof remote !== 'string' || !validId(p, remote)) throw Error();
  return remote;
}
