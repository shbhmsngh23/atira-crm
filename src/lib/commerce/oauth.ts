import { createHash } from 'node:crypto';
import { targets, type Target } from './connectors';
export const hash = (s: string) =>
  createHash('sha256').update(s).digest('base64url');
export function config(p: Target) {
  if (!targets.includes(p)) throw Error();
  const c = JSON.parse(process.env.CONNECTOR_OAUTH_JSON || '{}')[p];
  if (!c?.clientId || !c.clientSecret) throw Error();
  return {
    client_id: String(c.clientId),
    client_secret: String(c.clientSecret),
  };
}
export function destination(p: Target, d: string) {
  if (p === 'Google Sheets') {
    if (!/^[\w-]{15,150}$/.test(d)) throw Error();
    return d;
  }
  if (p === 'Zoho') {
    if (!['com', 'in', 'eu'].includes(d)) throw Error();
    return d;
  }
  return '';
}
function settings(p: Target, d: string) {
  destination(p, d);
  const z = 'https://accounts.zoho.' + d + '/oauth/v2/';
  return {
    HubSpot: [
      'https://app.hubspot.com/oauth/authorize',
      'https://api.hubapi.com/oauth/v3/token',
      'oauth crm.objects.contacts.read crm.objects.contacts.write',
    ],
    Salesforce: [
      'https://login.salesforce.com/services/oauth2/authorize',
      'https://login.salesforce.com/services/oauth2/token',
      'api refresh_token',
    ],
    Zoho: [
      z + 'auth',
      z + 'token',
      'ZohoCRM.modules.contacts.READ,ZohoCRM.modules.contacts.UPDATE,ZohoCRM.modules.contacts.CREATE,ZohoSearch.securesearch.READ',
    ],
    'Google Sheets': [
      'https://accounts.google.com/o/oauth2/v2/auth',
      'https://oauth2.googleapis.com/token',
      'https://www.googleapis.com/auth/spreadsheets',
    ],
  }[p];
}
export function callback() {
  const u = new URL(process.env.APP_URL!);
  if (
    u.protocol !== 'https:' &&
    !(
      process.env.NODE_ENV !== 'production' &&
      ['localhost', '127.0.0.1'].includes(u.hostname)
    )
  )
    throw Error();
  return u.origin + '/api/commerce/connections/callback';
}
const pkce = (p: Target) => p === 'Salesforce' || p === 'Google Sheets';
export function authorize(
  p: Target,
  d: string,
  state: string,
  verifier: string
) {
  const [url, , scope] = settings(p, d);
  const params = new URLSearchParams({
    client_id: config(p).client_id,
    redirect_uri: callback(),
    response_type: 'code',
    state,
    scope,
  });
  if (pkce(p)) {
    params.set('code_challenge', hash(verifier));
    params.set('code_challenge_method', 'S256');
  }
  if (p === 'Google Sheets' || p === 'Zoho') {
    params.set('access_type', 'offline');
    params.set('prompt', 'consent');
  }
  return url + '?' + params;
}
export type Tokens = {
  access: string;
  refresh: string;
  expires: number;
  instance: string;
};
export function instance(s: string) {
  if (!/^https:\/\/[a-z0-9-]+(?:\.develop)?\.my\.salesforce\.com$/i.test(s))
    throw Error();
  return s;
}
export async function exchange(
  p: Target,
  d: string,
  grant: { code: string; verifier: string } | Tokens
): Promise<Tokens> {
  const body = new URLSearchParams(config(p));
  const prev = 'refresh' in grant ? grant : null;
  if ('code' in grant) {
    body.set('grant_type', 'authorization_code');
    body.set('code', grant.code);
    body.set('redirect_uri', callback());
    if (pkce(p)) body.set('code_verifier', grant.verifier);
  } else {
    body.set('grant_type', 'refresh_token');
    body.set('refresh_token', grant.refresh);
  }
  const res = await fetch(settings(p, d)[1], {
    method: 'POST',
    body,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw Error();
  const t = await res.json();
  const refresh = t.refresh_token || prev?.refresh;
  if (!refresh || !t.access_token) throw Error();
  return {
    access: t.access_token,
    refresh,
    expires: Date.now() + 1000 * Math.min(3600, Number(t.expires_in) || 900),
    instance:
      p === 'Salesforce' ? instance(t.instance_url || prev?.instance) : '',
  };
}
