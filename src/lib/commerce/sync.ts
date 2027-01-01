import type { SupabaseClient } from '@/lib/backend/db-types';
import { loadBillingState } from '@/lib/billing/server';
import { encrypt, decrypt } from '@/lib/whatsapp/encryption';
import { exchange, type Tokens } from './oauth';
import {
  createRemote,
  type Mapping,
  direction,
  fingerprint,
  person,
  record,
} from './records';
import type { Target } from './connectors';
const time = (seconds = 0) =>
  new Date(Date.now() + 1000 * seconds).toISOString();
type Connection = {
  id: string;
  account_id: string;
  owner_id: string;
  provider: Target;
  destination: string;
  credentials: string;
  auto_domain?: string;
};
type Pair = {
  id: string;
  contact_id: string;
  remote_id: string;
  baseline: string | null;
  field_map?: Mapping;
  automatic?: boolean;
  status: string;
};
export async function runPair(db: SupabaseClient, id: string, pairId: string) {
  const lease = time(90);
  const { data } = await db
    .from('connector_accounts')
    .update({ locked_until: lease })
    .eq('id', id)
    .lt('locked_until', time())
    .select('*')
    .maybeSingle();
  if (!data) return false;
  const c: Connection = data;
  const scoped = () =>
    db
      .from('connector_accounts')
      .update({ locked_until: time() })
      .eq('id', id)
      .eq('locked_until', lease);
  const update = (status: string, baseline?: string) =>
    db
      .from('connector_pairs')
      .update({ status, baseline, checked_at: time(), due: time(900) })
      .eq('connection_id', id)
      .eq('id', pairId);
  let creating = false;
  try {
    const { data: pair } = await db
      .from('connector_pairs')
      .select('*')
      .eq('connection_id', id)
      .eq('id', pairId)
      .maybeSingle();
    if (!pair) return false;
    const link: Pair = pair;
    creating = link.remote_id.startsWith('pending:');
    if (creating && link.status !== 'Queued') return false;
    const owner = await db
      .from('profiles')
      .select('user_id')
      .eq('account_id', c.account_id)
      .eq('user_id', c.owner_id)
      .eq('account_role', 'owner')
      .maybeSingle();
    if (!owner.data || !(await loadBillingState(db, c.account_id)).usable) {
      if (creating) throw Error();
      await update('Paused');
      return true;
    }
    const contact = await db
      .from('contacts')
      .select('name,email,updated_at')
      .eq('id', link.contact_id)
      .eq('account_id', c.account_id)
      .single();
    if (!contact.data) throw Error();
    const local = person(contact.data.name, contact.data.email);
    let token: Tokens = JSON.parse(decrypt(c.credentials));
    if (token.expires < Date.now() + 60000) {
      token = await exchange(c.provider, c.destination, token);
      const saved = await db
        .from('connector_accounts')
        .update({ credentials: encrypt(JSON.stringify(token)) })
        .eq('id', id)
        .eq('locked_until', lease)
        .select('id')
        .single();
      if (!saved.data) throw Error();
    }
    if (creating) {
      if (
        link.automatic &&
        (!c.auto_domain || local.email.split('@')[1] !== c.auto_domain)
      )
        throw Error();
      const remote_id = await createRemote(
        c.provider,
        c.destination,
        link.contact_id,
        token,
        local,
        link.field_map ?? 'standard',
        async () => {
          const claim = await db
            .from('connector_pairs')
            .update({ status: 'Creating', due: '2099-01-01T00:00:00Z' })
            .eq('connection_id', id)
            .eq('id', pairId)
            .eq('status', 'Queued')
            .select('id')
            .single();
          if (!claim.data) throw Error();
        }
      );
      const saved = await db
        .from('connector_pairs')
        .update({
          remote_id,
          status: 'Created',
          baseline: fingerprint(local),
          checked_at: time(),
          due: time(900),
        })
        .eq('connection_id', id)
        .eq('id', pairId)
        .eq('status', 'Creating')
        .select('id')
        .single();
      if (!saved.data) throw Error();
      return true;
    }
    const remote = await record(
      c.provider,
      c.destination,
      link.remote_id,
      token,
      link.field_map
    );
    const action = direction(local, remote.value, link.baseline);
    if (action === 'Conflict') {
      await update('Conflict');
      return true;
    }
    if (action === 'Import') {
      const saved = await db
        .from('contacts')
        .update({ ...remote.value, updated_at: time() })
        .eq('id', link.contact_id)
        .eq('account_id', c.account_id)
        .eq('updated_at', contact.data.updated_at)
        .eq('name', contact.data.name)
        .eq('email', contact.data.email)
        .select('id')
        .single();
      if (!saved.data) throw Error();
    }
    if (action === 'Export') await remote.write(local);
    const saved = await update(
      action,
      fingerprint(action === 'Import' ? remote.value : local)
    );
    if (saved.error) throw Error();
    return true;
  } catch {
    if (creating)
      await db
        .from('connector_pairs')
        .update({
          status: 'Review creation',
          checked_at: time(),
          due: '2099-01-01T00:00:00Z',
        })
        .eq('connection_id', id)
        .eq('id', pairId)
        .like('remote_id', 'pending:%');
    else await update('Check access or record');
    return true;
  } finally {
    await scoped();
  }
}
export async function syncDue(db: SupabaseClient) {
  await db.from('connector_states').delete().lt('expires_at', time());
  const jobs = await db
    .from('connector_pairs')
    .select('id,connection_id')
    .lt('due', time())
    .order('due')
    .limit(40);
  if (jobs.error) throw Error();
  const seen = new Set<string>();
  const batch = (jobs.data || [])
    .filter((j) => !seen.has(j.connection_id) && seen.add(j.connection_id))
    .slice(0, 4);
  await Promise.allSettled(
    batch.map((j) => runPair(db, j.connection_id, j.id))
  );
}
