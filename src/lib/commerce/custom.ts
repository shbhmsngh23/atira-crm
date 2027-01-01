import type { Target } from './connectors';

export type Fields = Record<string, string>;
const reserved =
  /^(?:id|owner|ownerid|firstname|lastname|first_name|last_name|email|phone|mobile|mobilephone|fax|accountid|contactid|recordtypeid|name|createdbyid|lastmodifiedbyid|constructor|prototype|toString|valueOf|lifecycle_stage|lifecyclestage|opt_out|email_opt_out|unsubscribed)$/i;
export function validateFields(
  provider: Target,
  input: unknown,
  allowed?: Set<string>
): Fields {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Invalid mappings');
  const result: Fields = {},
    seen = new Set<string>();
  for (const [id, raw] of Object.entries(input)) {
    if (
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
      (allowed && !allowed.has(id)) ||
      typeof raw !== 'string'
    )
      throw Error('Unknown field');
    const target = raw.trim();
    const valid =
      provider === 'Google Sheets'
        ? /^[D-Z]$/.test(target)
        : provider === 'Salesforce'
          ? /^(?:[A-Za-z][A-Za-z0-9_]{0,36}__c|Title|Department|Description|MailingCity)$/.test(
              target
            )
          : provider === 'HubSpot'
            ? /^[a-z][a-z0-9_]{0,78}$/.test(target) &&
              !/^(hs_|hubspot_)/.test(target)
            : /^[A-Za-z][A-Za-z0-9_]{0,78}$/.test(target);
    if (
      !valid ||
      reserved.test(target) ||
      seen.has(target.toLowerCase()) ||
      seen.size >= 20
    )
      throw Error('Invalid or repeated destination');
    result[id] = target;
    seen.add(target.toLowerCase());
  }
  return result;
}
export function textValue(value: unknown) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > 4096 || value.includes('\0'))
    throw Error('Expected a text property');
  return value;
}
export const columns = (fields: Fields) =>
  Object.values(fields).sort().at(-1) || 'C';
export function remoteValues(
  fields: Fields,
  data: Record<string, unknown> | unknown[]
) {
  const values: Fields = {};
  for (const [id, key] of Object.entries(fields)) {
    if (!Array.isArray(data) && !Object.hasOwn(data, key))
      throw Error('Missing remote property');
    values[id] = textValue(
      Array.isArray(data) ? data[key.charCodeAt(0) - 65] : data[key]
    );
  }
  return values;
}
export function outgoing(fields: Fields, values: Fields = {}) {
  return Object.fromEntries(
    Object.entries(fields).map(([id, key]) => [key, textValue(values[id])])
  );
}
