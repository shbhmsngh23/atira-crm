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
      /(?:"([^"]+)"|([\w-]+))\s*:\s*"?(?:phone|phone_number|mobile|wa_id|contact_phone|recipient_phone|display_phone_number)"?(?=\s*[,):]|$)/gi
    )) {
      names.add(match[1] || match[2]);
    }
  }
  return names;
}

export function redactPhones(
  data: unknown,
  aliases = new Set<string>()
): unknown {
  if (Array.isArray(data))
    return data.map((item) => redactPhones(item, aliases));
  if (!data || typeof data !== 'object') return data;
  return Object.fromEntries(
    Object.entries(data).map(([key, v]) => {
      if (
        typeof v === 'string' &&
        (aliases.has(key) ||
          /^(?:phone|phone_number|mobile|wa_id|contact_phone|recipient_phone|display_phone_number)$/i.test(
            key
          ) ||
          (/^(?:name|full_name|contact_name|title)$/i.test(key) &&
            /^\+?[\d .()-]{7,}$/.test(v.trim())))
      )
        return [key, maskedNumber(v)];
      return [key, redactPhones(v, aliases)];
    })
  );
}
