import { isIP } from 'node:net';

// Only for an ALB-only task security group and append mode with client ports off.
export function trustedClientIp(
  forwarded: string | null,
  mode: string | undefined
) {
  if (mode !== 'alb-append' || !forwarded) return null;
  const peer = forwarded.split(',').at(-1)?.trim();
  return peer && !peer.includes('%') && isIP(peer) ? peer : null;
}

export function maskedNumber(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length > 6
    ? '••••••' + digits.slice(-4)
    : digits.length
      ? '••••••'
      : value;
}

// Redact API records before they reach the browser, including embedded contacts.
export function phoneAliases(selects: string[]) {
  const names = new Set<string>();
  for (const projection of selects) {
    for (const match of projection.matchAll(
      /(?:"([^"]+)"|([\w-]+))\s*:\s*"?(?:(?:[a-z]+_)*(?:phone(?:_?(?:number|normalized))?s?|mobile|wa_?id|msisdn|fax|telephone))"?(?=\s*[,):]|$)/gi
    )) {
      names.add(match[1] || match[2]);
    }
  }
  return names;
}

const phoneField =
  /(?:^|_)(?:phone(?:_?(?:number|normalized))?s?|mobile(?:_?number)?|wa_?id|msisdn|telephone|whatsapp_?number|cellphone|fax)$/i;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const timestamp =
  /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;
export function containsMask(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('••••••');
  return (
    !!value &&
    typeof value === 'object' &&
    Object.entries(value).some(
      ([key, v]) => key.includes('••••••') || containsMask(v)
    )
  );
}
const candidate =
  /(?:\+|%2b)?\d(?:(?:%20|%2[d89]|[\s().\-\u200b-\u200f]){0,5}\d){6,}/gi;

export function maskText(text: string) {
  if (uuid.test(text) || timestamp.test(text)) return text;
  // Normalize common international digit forms without rewriting other text.
  const normalized = text.replace(/[０-９٠-٩۰-۹०-९]/g, (c) =>
    String(
      c.charCodeAt(0) -
        (c >= '０' ? 0xff10 : c >= '०' ? 0x966 : c >= '۰' ? 0x6f0 : 0x660)
    )
  );
  return normalized.replace(candidate, (value) =>
    maskedNumber(value.replace(/%2[0bd89]/gi, ''))
  );
}

export function redactPhones(
  data: unknown,
  aliases = new Set<string>(),
  key = ''
): unknown {
  if (Array.isArray(data))
    return data.map((item) => redactPhones(item, aliases, key));
  const field = key.replace(/([a-z])([A-Z])/g, '$1_$2');
  const phone = aliases.has(key) || phoneField.test(field);
  if (typeof data === 'string' || typeof data === 'number') {
    const text = String(data);
    if (phone && !text.startsWith('••••••')) {
      const masked = maskedNumber(text);
      return masked === text ? maskText(text) : masked;
    }
    if (typeof data === 'number')
      return Number.isInteger(data) &&
        data >= 1000000 &&
        !/(?:amount|cost|credits|timestamp|bytes|count|price)/i.test(key)
        ? maskedNumber(text)
        : data;
    if (
      /^(?:id|phone_number_id|ad_id|waba_id|page_id|instagram_id|whatsapp_message_id|messenger_message_id|instagram_message_id)$/i.test(
        key
      ) &&
      !aliases.has(key) &&
      /^[\w.-]+$/.test(text)
    )
      return data;
    // Preserve opaque Meta CDN signatures and our UUID-based media routes.
    if (/^(avatar_url|profile_pic|profile_picture_url)$/.test(key) &&
      /^https:\/\/(?:[a-z0-9-]+\.)*(?:fbcdn\.net|cdninstagram\.com|facebook\.com)\//i.test(text)) return text;
    if (key==='media_url' && /^\/api\/whatsapp\/media\/\d+$/.test(text)) return text;
    return maskText(text);
  }
  if (!data || typeof data !== 'object') return data;
  return Object.fromEntries(
    Object.entries(data).map(([name, v]) => [
      maskText(name),
      redactPhones(v, aliases, name),
    ])
  );
}
