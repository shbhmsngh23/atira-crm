#!/usr/bin/env bash
# Run from repository root. No network, host mounts or real tenant data.
set -euo pipefail
container=$(docker run --pull=never -d --network none --rm --user postgres --entrypoint sh ghcr.io/supabase/postgres:17.6.1.158 -ec '
  initdb -D /tmp/rotation --auth-local=trust --auth-host=reject >/dev/null
  exec postgres -D /tmp/rotation -k /tmp -h ""')
trap 'docker stop -t 2 "$container" >/dev/null || true' EXIT
sql() {
  docker exec -i "$container" psql -h /tmp -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"
}
for i in {1..30}; do
  if sql -c 'select 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
sql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create table accounts(id uuid primary key);
create table account_memberships(account_id uuid,user_id uuid,role text);
create table conversations(id uuid primary key,account_id uuid,contact_id uuid,status text,assigned_agent_id uuid,updated_at timestamptz);
insert into accounts values(md5('workspace')::uuid);
insert into account_memberships select id,md5('agent'||n)::uuid,'agent' from accounts cross join generate_series(1,3)n;
insert into conversations select md5('chat'||n)::uuid,id,md5('person')::uuid,'open' from accounts cross join generate_series(1,12)n;
SQL
sql <supabase/migrations/057_automation_routing.sql
pids=()
for i in {1..12} 1 1 2 3; do
  sql -c "set role service_role; select route_automation_chat(md5('workspace')::uuid,md5('person')::uuid,md5('chat$i')::uuid,null)" >/dev/null &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
result=$(sql -c "select count(*) from conversations where assigned_agent_id is not null group by assigned_agent_id order by 1")
[[ "$result" == $'4\n4\n4' ]] || { echo "Unexpected distribution $result"; exit 1; }
echo 'PASS 16 concurrent requests, 12 chats, 4 assignments per agent'
sql <<'SQL'
create schema auth;
grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;
create function is_account_member(uuid,text) returns boolean language sql security definer stable as $$
 select exists (select from account_memberships m where m.account_id=$1 and m.user_id=auth.uid()
 and (m.role='admin' or ($2='agent' and m.role='agent'))) $$;
create table notifications(conversation_id uuid);
create table reply_history(conversation_id uuid);
create table messages(conversation_id uuid);
create table broadcast_recipients(broadcast_id uuid,created_at timestamptz,status text);
alter table conversations enable row level security;
create policy members on conversations for all to authenticated using(is_account_member(account_id,'agent'));
alter table messages enable row level security;
create policy messages_visible on messages for select to authenticated using(exists(select from conversations c where c.id=messages.conversation_id));
grant select,update on conversations to authenticated;
grant select on messages to authenticated;
insert into account_memberships values(md5('workspace')::uuid,md5('admin')::uuid,'admin');
insert into messages values(md5('chat1')::uuid);
SQL
for pass in 1 2; do
  sql <supabase/migrations/058_team_routing_privacy.sql
  sql <supabase/migrations/059_broadcast_retry.sql
done
sql <<'SQL'
do $$
declare
  admin_id uuid := md5('admin')::uuid;
  w uuid := md5('workspace')::uuid;
  p uuid := md5('person')::uuid;
  chat uuid := md5('chat1')::uuid;
  assignee uuid;
  peer uuid;
begin
  if route_team_chat(w,p,chat,null,'least_busy') is not null then raise exception 'stole owned chat'; end if;
  insert into conversations(id,account_id,contact_id,status) values(md5('new')::uuid,w,p,'pending');
  if route_team_chat(w,p,md5('new')::uuid,null,'least_busy') is distinct from admin_id then raise exception 'workload ignored'; end if;
  select assigned_agent_id into assignee from conversations where id=chat;
  select user_id into peer from account_memberships where role='agent' and user_id<>assignee limit 1;
  set local role authenticated;
  perform set_config('test.uid',admin_id::text,true);
  update conversations set restricted_chat=true where id=chat;
  if not found then raise exception 'admin denied'; end if;
  perform set_config('test.uid',peer::text,true);
  if exists(select from conversations where id=chat) or exists(select from messages) then raise exception 'peer leak'; end if;
  update conversations set assigned_agent_id=peer where id=chat;
  if found then raise exception 'peer claimed private chat'; end if;
  perform set_config('test.uid',assignee::text,true);
  if not exists(select from messages) then raise exception 'agent denied'; end if;
  begin
    update conversations set restricted_chat=false where id=chat;
    raise exception 'agent removed restriction';
  exception when insufficient_privilege then null; end;
  reset role;
  if route_automation_chat(w,p,chat,peer) is not null then raise exception 'automation changed private chat'; end if;
end $$;
SQL
echo 'PASS workload routing, privacy, legacy worker protection and repeat migrations'
sql <<'SQL'
alter role service_role bypassrls;
alter table messages add column sender_type text, add column content_type text, add column content_text text;
alter table conversations add column channel text default 'whatsapp';
create table contacts(id uuid,account_id uuid,phone text);
insert into contacts values(md5('person')::uuid,md5('workspace')::uuid,'+1 555-123-4567');
grant insert on messages to service_role;
grant select on contacts, conversations to service_role;
SQL
sql <supabase/migrations/060_broadcast_suppression.sql
sql <supabase/migrations/060_broadcast_suppression.sql
sql <<'SQL'
set role service_role;
do $$
declare
 w uuid:=md5('workspace')::uuid;
 chat uuid:=md5('chat2')::uuid;
begin
 insert into messages values(chat,'customer','text','stop by tomorrow');
 if broadcast_allowed(w,'15551234567') is not true then raise exception 'false positive'; end if;
 insert into messages values(chat,'customer','text',' stop '),(chat,'customer','text','STOP');
 if broadcast_allowed(w,'15551234567') is not false then raise exception 'opt-out failed'; end if;
 if broadcast_allowed(md5('different')::uuid,'15551234567') is not true then raise exception 'cross tenant'; end if;
end $$;
SQL
echo 'PASS exact WhatsApp opt-out and workspace isolation'
sql <<'SQL'
insert into contacts values(md5('historical')::uuid,md5('workspace')::uuid,'+1 555-222-3333');
insert into conversations(id,account_id,contact_id,status) values(md5('old')::uuid,md5('workspace')::uuid,md5('historical')::uuid,'closed');
alter table messages disable trigger broadcast_stop;
insert into messages values(md5('old')::uuid,'customer','text','Unsubscribe');
alter table messages enable trigger broadcast_stop;
insert into broadcast_recipients(broadcast_id,created_at,status) values(md5('send')::uuid,now(),'pending');
create table claims(id int);
SQL
sql <supabase/migrations/060_broadcast_suppression.sql
[[ "$(sql -c "select count(*) from broadcast_suppressions where phone='15552223333'")" == 1 ]]
pids=()
for i in {1..6}; do
  sql -c "with claimed as (update broadcast_recipients set dispatch_started_at=now() where dispatch_started_at is null and retry_after<=now() and status='pending' returning 1) insert into claims select $i from claimed" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ "$(sql -c 'select count(*) from claims')" == 1 ]]
echo 'PASS historical opt-out and single claim across six workers'
sql -c 'alter table account_memberships add unique(user_id,account_id)'
sql <supabase/migrations/061_team_shifts.sql
sql <supabase/migrations/061_team_shifts.sql
sql <<'SQL'
do $$
declare
 w uuid:=md5('workspace')::uuid;
 p uuid:=md5('person')::uuid;
 agent uuid:=md5('agent1')::uuid;
 chat uuid:=md5('skill')::uuid;
begin
 if not on_shift('2026-01-05 01:00+00','UTC',array[7],1320,120)
  or on_shift('2026-01-05 02:00+00','UTC',array[7],1320,120)
  or not on_shift('2026-01-05 03:30+00','Asia/Kolkata',array[1],540,600)
  or on_shift('2026-01-05 03:29+00','Asia/Kolkata',array[1],540,600)
  or not on_shift('2026-01-05 12:00+00','UTC',array[1],0,0)
  then raise exception 'shift boundary'; end if;
 insert into conversations(id,account_id,contact_id,status) values(chat,w,p,'open');
 set local role authenticated;
 perform set_config('test.uid',md5('admin')::uuid::text,true);
 perform save_agent_schedule(w,agent,true,array[' Sales ','Hindi'],1,'Asia/Kolkata',array[1,2,3,4,5,6,7],0,0);
 reset role;
 if route_qualified_chat(w,p,chat,null,'round_robin','sales') is not null then raise exception 'over capacity'; end if;
 update agent_schedule set capacity=null;
 set local role authenticated;
 perform set_config('test.uid',agent::text,true);
 perform set_my_availability(w,false);
 begin
  perform save_agent_schedule(w,agent,true,array['any'],null,'UTC',array[1],0,0);
  raise exception 'self skill change';
 exception when insufficient_privilege then null; end;
 reset role;
 if route_team_chat(w,p,chat,agent,'specific') is not null then raise exception 'away'; end if;
 update agent_schedule set available=true;
 if route_qualified_chat(w,p,chat,null,'least_busy','billing') is not null then raise exception 'wrong skill'; end if;
 if route_qualified_chat(w,p,chat,null,'least_busy','SALES') is distinct from agent then raise exception 'skill match'; end if;
end $$;
SQL
echo 'PASS overnight shifts, local time, capacity, role checks, availability and skills'
sql <<'SQL'
create table profiles(user_id uuid,account_id uuid);
insert into profiles select user_id,account_id from account_memberships;
create or replace function is_account_member(uuid,text) returns boolean language sql security definer stable as $$
 select exists(select from account_memberships where user_id=auth.uid() and account_id=$1
 and (role='owner' or ($2='agent' and role='agent'))) $$;
update account_memberships set role='owner' where role='admin';
SQL
sql <supabase/migrations/062_workspace_access.sql
sql <supabase/migrations/062_workspace_access.sql
sql <<'SQL'
set role authenticated;
do $$
declare w uuid:=md5('workspace')::uuid;
begin
 perform set_config('test.uid',md5('admin')::uuid::text,true);
 perform set_config('request.jwt.claims','{"atira_ip":"192.0.2.18"}',true);
 perform check_workspace_access();
 if read_workspace_access(w)->>'current_ip' is distinct from '192.0.2.18' then raise exception 'address missing'; end if;
 begin
  perform save_workspace_access(w,true,array['198.51.100.0/24']::cidr[]);
  raise exception 'lockout';
 exception when others then if sqlerrm <> 'Your current IP must be included' then raise; end if; end;
 perform save_workspace_access(w,true,array['192.0.2.0/24','2001:db8::/32']::cidr[]);
 perform check_workspace_access();
 if current_setting('response.headers')::jsonb->0->>'X-Atira-Mask' is distinct from 'no' then raise exception 'owner masked'; end if;
 perform set_config('test.uid',md5('agent1')::uuid::text,true);
 perform set_config('request.jwt.claims','{"atira_ip":"2001:db8::42"}',true);
 perform check_workspace_access();
 if current_setting('response.headers')::jsonb->0->>'X-Atira-Mask' is distinct from 'yes' then raise exception 'unmasked'; end if;
 begin
  perform save_workspace_access(w,false,'{}');
  raise exception 'agent changed policy';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims','{"atira_ip":"192.0.3.1"}',true);
 begin
  perform check_workspace_access();
  raise exception 'untrusted IP accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims','{}',true);
 begin
  perform check_workspace_access();
  raise exception 'missing IP accepted';
 exception when insufficient_privilege then null; end;
 reset role;
 set local role service_role;
 perform check_workspace_access();
end $$;
SQL
echo 'PASS owner lockout guard, masking policy, IPv4, IPv6, missing IP, service worker exemption'
