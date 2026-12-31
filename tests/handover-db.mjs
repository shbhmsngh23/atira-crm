// Run against disposable in-memory PostgreSQL only. Set PGLITE_MODULE to an installed @electric-sql/pglite entry point.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const { PGlite } = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
);
const db = new PGlite();
const [a, b, agent, viewer, other] = Array.from({ length: 5 }, () =>
  randomUUID()
);
await db.exec(`
create role authenticated; create role anon; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$select null::uuid$$;
create function is_account_member(uuid,text) returns bool language sql as $$select $1='${a}'::uuid$$;
create table accounts(id uuid primary key);
create table account_memberships(account_id uuid,user_id uuid,role text);
create table conversations(id uuid primary key,account_id uuid,contact_id uuid,assigned_agent_id uuid,ai_handoff_summary text, ai_autoreply_disabled boolean default false,ai_reply_count int default 0,status text default 'open',channel text,updated_at timestamptz,last_message_at timestamptz);
create table notifications(account_id uuid,user_id uuid,type text check(type in ('conversation_assigned')),conversation_id uuid,contact_id uuid,title text,body text);
create table messages(conversation_id uuid,sender_type text,content_text text,created_at timestamptz default now());
insert into accounts values ('${a}'),('${b}');
insert into account_memberships values ('${a}','${agent}','agent'),('${a}','${viewer}','viewer'),('${b}','${other}','owner');`);
const migration = readFileSync(
  'supabase/migrations/055_inbox_handover.sql',
  'utf8'
);
await db.exec(migration);
await db.exec(migration);
for (const channel of ['whatsapp', 'instagram', 'messenger']) {
  const id = randomUUID();
  const get = async () =>
    (await db.query(`select * from conversations where id='${id}'`)).rows[0];
  const update = (values) =>
    db.exec(`update conversations set ${values} where id='${id}'`);
  const send = (text) =>
    db.query(
      'insert into messages(conversation_id,sender_type,content_text) values ($1,$2,$3)',
      [id, 'customer', text]
    );
  const claim = async () =>
    (await db.query('select claim_ai_reply_slot($1,5) as ok', [id])).rows[0].ok;
  await db.query(
    'insert into conversations(id,account_id,channel) values ($1,$2,$3)',
    [id, a, channel]
  );
  await send('Is this suitable for human use?');
  assert.equal(await claim(), true);
  await send('Can I talk to a human please?');
  await send('human');
  assert.equal(await claim(), false);
  assert.deepEqual(
    (
      await db.query(
        'select user_id from notifications where conversation_id=$1',
        [id]
      )
    ).rows,
    [{ user_id: agent }]
  );
  await assert.rejects(update(`assigned_agent_id='${other}'`));
  await update(
    `assigned_agent_id='${agent}',ai_handoff_summary=null,ai_resume_at=now()+interval '15 minutes'`
  );
  assert.ok((await get()).ai_resume_at);
  await send('live agent please');
  assert.equal((await get()).ai_resume_at, null);
  await update("status='closed'");
  assert.equal(await claim(), false);
  await send('Still need help');
  assert.equal((await get()).status, 'open');
  assert.equal(await claim(), false);
  await update(
    "ai_resume_at=now()-interval '1 minute',ai_handoff_summary=null"
  );
  await db.exec(
    "update conversations set ai_resume_at=null,assigned_agent_id=null,ai_autoreply_disabled=false,ai_reply_count=0 where ai_autoreply_disabled and ai_handoff_summary is null and status<>'closed' and ai_resume_at<=now()"
  );
  assert.equal(await claim(), true);
  assert.ok((await get()).ai_revision >= 6);
  const rev = (await get()).ai_revision;
  const routed = async (v) =>
    (await db.query('select claim_routed_ai_reply($1,5,$2) as ok', [id, v]))
      .rows[0].ok;
  assert.equal(await routed(rev - 1), false);
  assert.equal(await routed(rev), true);
  console.log(channel, 'passed');
}
await db.exec(
  `insert into conversations(id,account_id,channel) values ('${other}','${b}','messenger'); update conversations set status='closed' where account_id='${b}';set role authenticated`
);
assert.equal(
  (await db.query('select * from reply_history where account_id=$1', [b])).rows
    .length,
  0
);
await assert.rejects(db.exec('delete from reply_history'));
await db.exec(
  'reset role; grant select on public.messages,public.conversations to authenticated'
);
const adMigration = readFileSync(
  'supabase/migrations/056_ad_attribution.sql',
  'utf8'
);
await db.exec(adMigration);
await db.exec(adMigration);
await db.exec(`
 insert into messages(conversation_id,sender_type,content_text,ad_source_id)
 select id,'customer','question','12345678901234567890' from conversations where channel='whatsapp';
 insert into messages(conversation_id,sender_type,content_text,ad_source_id)
 select id,'customer','question two','12345678901234567890' from conversations where channel='whatsapp';
 set role authenticated;
`);
const ads = async (workspace, days) =>
  (await db.query('select * from inbox_ad_sources($1,$2)', [workspace, days]))
    .rows;
const [ad] = await ads(a, 7);
assert.equal(ad.ad_id, '12345678901234567890');
assert.equal(Number(ad.inbound_messages), 2);
assert.equal(Number(ad.distinct_chats), 1);
assert.ok(ad.recent_chat);
assert.deepEqual(await ads(a, 5), []);
assert.deepEqual(await ads(b, 30), []);
console.log('Ad reporting passed');

await db.exec('RESET ROLE');
const routing = readFileSync('supabase/migrations/057_automation_routing.sql','utf8');
await db.exec(routing);
await db.exec(routing);
const person = randomUUID(), second = randomUUID();
const chats = Array.from({length:6},()=>randomUUID());
await db.query("insert into account_memberships values ($1,$2,'admin')",[a,second]);
for (const chat of chats) {
  await db.query("insert into conversations(id,account_id,contact_id,channel) values ($1,$2,$3,'messenger')",[chat,a,person]);
}
const route = async (id, requested=null, workspace=a, contact=person) =>
  (await db.query('select route_automation_chat($1,$2,$3,$4) as agent',[workspace,contact,id,requested])).rows[0].agent;
const [first,next] = [agent,second].sort();
await db.exec('SET ROLE authenticated');
await assert.rejects(route(chats[0]), /permission denied/);
await db.exec('RESET ROLE; SET ROLE service_role');
assert.equal(await route(null),null);
assert.equal(await route(chats[0],null,b),null);
assert.equal(await route(chats[0],null,a,randomUUID()),null);
assert.equal(await route(chats[0],viewer),null);
assert.equal(await route(chats[0],other),null);
assert.equal(await route(chats[0]),first);
assert.equal(await route(chats[0]),null);
assert.equal(await route(chats[1]),next);
assert.equal(await route(chats[2],next),next);
assert.equal(await route(chats[2]),null);
assert.equal(await route(chats[3]),first);
await db.exec('RESET ROLE');
await db.query("update conversations set status='closed' where id=$1",[chats[4]]);
assert.equal(await route(chats[4]),null);
await db.query('delete from account_memberships where user_id=$1',[next]);
assert.equal(await route(chats[5]),first);
const sole = randomUUID();
await db.query("insert into conversations(id,account_id,contact_id,status) values ($1,$2,$3,'pending')",[randomUUID(),a,sole]);
assert.equal(await route(null,null,a,sole),first);
console.log('Round robin and scoped routing passed');
await db.close();
