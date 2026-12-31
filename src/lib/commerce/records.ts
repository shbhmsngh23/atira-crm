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
export async function record(p: Target, d: string, id: string, t: Tokens) {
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
    ? person(rows[row][1], rows[row][2])
    : person(
        [first, last].filter(Boolean).join(' '),
        hub ? data.email : data.Email
      );
  return {
    value,
    async write(v: Person) {
      const parts = v.name.split(' '),
        last = parts.pop()!,
        first = parts.join(' ');
      if (google) {
        const check = await request('A' + (row + 1) + ':C' + (row + 1));
        if (JSON.stringify(check.values?.[0]) !== JSON.stringify(rows[row]))
          throw Error();
        const saved = await request(
          'B' + (row + 1) + ':C' + (row + 1) + '?valueInputOption=RAW',
          { values: [[v.name, v.email]] }
        );
        if (saved.updatedRows !== 1) throw Error();
      } else if (zoho) {
        const saved = await request('', {
          data: [{ First_Name: first, Last_Name: last, Email: v.email }],
          trigger: [],
        });
        if (saved.data?.[0]?.code !== 'SUCCESS') throw Error();
      } else
        await request(
          '',
          hub
            ? {
                properties: {
                  firstname: first,
                  lastname: last,
                  email: v.email,
                },
              }
            : { FirstName: first, LastName: last, Email: v.email }
        );
    },
  };
}
