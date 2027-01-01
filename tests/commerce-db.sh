#!/usr/bin/env bash
# Synthetic database, no network or published ports.
set -euo pipefail
pg=$(docker run --pull=never --network none --rm -d --user postgres --entrypoint sh ghcr.io/supabase/postgres:17.6.1.158 -ec '
  initdb -D /tmp/fixture --auth-local=trust --auth-host=trust >/dev/null
  exec postgres -D /tmp/fixture -h 127.0.0.1 -k /tmp')
cleanup() {
  docker stop -t 1 "$pg" >/dev/null || true
}
trap cleanup EXIT
sql(){ docker exec -i "$pg" psql -h /tmp -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
for i in {1..30}; do if sql -c 'select 1' >/dev/null 2>&1; then break; fi; sleep 1; done
sql <<'SQL'
create role authenticated;
create role anon;
create role service_role bypassrls;
create table accounts(id uuid primary key);
create table conversations(id uuid primary key);
insert into accounts values(md5('a')::uuid),(md5('b')::uuid);
insert into conversations values(md5('chat')::uuid);
SQL
for i in 1 2; do sql <supabase/migrations/064_commerce.sql; done
for i in 1 2; do sql <supabase/migrations/065_commerce_operations.sql; done
[[ $(sql -c "select has_table_privilege('authenticated','commerce_stores','select') or has_table_privilege('anon','commerce_carts','select')") == f ]]
sql <<'SQL'
set role service_role;
insert into commerce_stores(account_id,catalog,shop,signing_secret,products)
values(md5('a')::uuid,'123','test.myshopify.com','synthetic','[{}]');
insert into commerce_carts(account_id,conversation_id,source_message,shop,catalog,items)
select md5('a')::uuid,md5('chat')::uuid,'mid','test.myshopify.com','123','[{}]' from generate_series(1,2)
on conflict(account_id,source_message) do nothing;
SQL
[[ $(sql -c "select count(*) from commerce_carts") == 1 ]]
[[ $(sql -c "set role service_role; update commerce_carts set state='sending' where account_id=md5('b')::uuid and state='new' returning id") == '' ]]
claim(){ sql -c "set role service_role; update commerce_carts set state='reminding' where account_id=md5('a')::uuid and state='waiting' and shopify_order is null returning id"; }
sql -c "update commerce_carts set state='waiting',checkout_at=now()-interval '2 hours'"
claims=$(for i in {1..8}; do claim & done; wait)
[[ $(printf '%s\n' "$claims" | grep -cE '^[0-9a-f-]{36}$') == 1 ]]
sql -c "update commerce_carts set state='ordered',shopify_order='123' where shopify_order is null"
[[ $(sql -c "update commerce_carts set state='reminded' where state='reminding' returning id") == '' ]]
[[ $(sql -c 'select state from commerce_carts') == ordered ]]
echo 'PASS migration replay, role grants, webhook deduplication, claim and completion guards'

sql -c "update commerce_carts set refund_state=null, finance='{}' where state='ordered'"
refund(){ sql -c "set role service_role; update commerce_carts set refund_state='verifying' where account_id=md5('a')::uuid and refund_state is null and state='ordered' returning id"; }
claims=$(for i in {1..8}; do refund & done; wait)
[[ $(printf '%s\n' "$claims" | grep -cE '^[0-9a-f-]{36}$') == 1 ]]
echo 'PASS exactly one of eight concurrent refund claims'

sql -c "create table contacts(id uuid primary key); insert into contacts values(md5('contact')::uuid)"
sql <supabase/migrations/066_contact_sync.sql
[[ $(sql -c "select has_table_privilege('authenticated','connector_accounts','select') or has_table_privilege('anon','connector_states','select') or has_table_privilege('authenticated','connector_pairs','update')") == f ]]
sql <<'SQL'
set role service_role;
insert into connector_states(digest,account_id,owner_id,provider,destination) values('nonce',md5('a')::uuid,md5('owner')::uuid,'HubSpot','');
insert into connector_accounts(id,account_id,owner_id,provider,destination,credentials) values(md5('conn')::uuid,md5('a')::uuid,md5('owner')::uuid,'HubSpot','','cipher');
insert into connector_pairs(connection_id,contact_id,remote_id) values(md5('conn')::uuid,md5('contact')::uuid,'123');
SQL
consume(){ sql -c "set role service_role; delete from connector_states where account_id=md5('$1')::uuid and owner_id=md5('owner')::uuid and digest='nonce' and expires_at>now() returning digest"; }
[[ $(consume b) == '' ]]
[[ $(for i in {1..6}; do consume a & done; wait) == nonce ]]
lease(){ sql -c "set role service_role; update connector_accounts set locked_until=now()+interval '90 seconds' where locked_until<now() returning provider"; }
[[ $(for i in {1..6}; do lease & done; wait) == HubSpot ]]
sql -c "set role service_role; delete from connector_accounts"
[[ $(sql -c 'select count(*) from connector_pairs') == 0 ]]
echo 'PASS private credentials, single-use state, workspace isolation, refresh lock and unlink cascade'

sql -c 'alter table contacts add column account_id uuid, add column name text, add column email text'
for i in 1 2; do sql <supabase/migrations/067_connector_creation.sql; done
sql <<'SQL'
insert into connector_accounts(id,account_id,owner_id,provider,destination,credentials,auto_domain,field_map)
values(md5('a')::uuid,md5('a')::uuid,md5('owner')::uuid,'HubSpot','','cipher','example.invalid','alternate');
insert into contacts values
(md5('yes')::uuid,md5('a')::uuid,'QA','test@EXAMPLE.invalid'),
(md5('other')::uuid,md5('b')::uuid,'QA','test@example.invalid'),
(md5('sub')::uuid,md5('a')::uuid,'QA','test@sub.example.invalid'),
(md5('blank')::uuid,md5('a')::uuid,null,'test@example.invalid');
SQL
[[ $(sql -c "select count(*) from connector_pairs") == 1 ]]
[[ $(sql -c "select field_map from connector_pairs where automatic and contact_id=md5('yes')::uuid") == alternate ]]
echo 'PASS opt-in domain, mapping, account boundary and migration replay'

sql <<'SQL'
alter table contacts add column created_at timestamptz default now(), add column updated_at timestamptz default now();
create table custom_fields(id uuid primary key, account_id uuid, field_type text);
create table contact_custom_values(contact_id uuid, custom_field_id uuid, value text, unique(contact_id,custom_field_id));
grant select,update on contacts,custom_fields to service_role;
grant select,update,insert on contact_custom_values to service_role;
SQL
for i in 1 2; do sql <supabase/migrations/068_connector_bulk_fields.sql; done
sql <<'SQL'
insert into custom_fields values(md5('field')::uuid,md5('a')::uuid,'text');
update connector_accounts set custom_map=jsonb_build_object(md5('field')::uuid::text,'city');
insert into contacts(id,account_id,name,email) values(md5('auto')::uuid,md5('a')::uuid,'Auto','auto@example.invalid');
insert into contacts(id,account_id,name,email) select md5(i::text)::uuid,md5('a')::uuid,'User '||i,i||'@batch.invalid' from generate_series(1,1201)i;
insert into contacts(id,account_id,name,email) values(md5('foreign')::uuid,md5('b')::uuid,'Foreign','foreign@batch.invalid');
set role service_role;
insert into connector_batches(id,connection_id,operation,domain,field_map,custom_map)
select md5('create')::uuid,id,'createAll','batch.invalid',field_map,custom_map from connector_accounts;
SQL
[[ $(sql -c "select has_function_privilege('authenticated','advance_connector_batch(uuid)','execute') or has_table_privilege('anon','connector_batches','select')") == f ]]
advance(){ sql -c "set role service_role; select advance_connector_batch(md5('$1')::uuid)" >/dev/null; }
for i in {1..6}; do advance create & done; wait
for i in {1..6}; do advance create; done
[[ $(sql -c "select queued from connector_batches where state='Queued'") == 1201 ]]
[[ $(sql -c "select count(*) from connector_pairs where custom_map <> '{}'") == 1202 ]]
sql <<'SQL'
set role service_role;
update connector_pairs set remote_id=contact_id::text,due=now()+interval '1 hour' where bulk_domain='batch.invalid';
insert into connector_batches(id,connection_id,operation,field_map,custom_map)
select md5('sync')::uuid,id,'syncAll',field_map,custom_map from connector_accounts;
SQL
for i in {1..6}; do advance sync; done
[[ $(sql -c "select count(*) from connector_pairs where bulk_domain is not null and due<=now()") == 1201 ]]
[[ $(sql -c "select count(*) from due_connector_heads()") == 1 ]]
sql <<'SQL'
set role service_role;
do $$
declare
 p uuid; expected jsonb; incoming jsonb;
begin
 select l.id,to_jsonb(c)||jsonb_build_object('custom',jsonb_build_object(md5('field')::uuid::text,'')) into p,expected
 from connector_pairs l join contacts c on c.id=l.contact_id where c.id=md5('auto')::uuid;
 incoming:=jsonb_build_object('name','Edited','email','auto@example.invalid','custom',jsonb_build_object(md5('field')::uuid::text,'Mumbai'));
 if apply_connector_import(p,md5('b')::uuid,expected,incoming) then raise exception 'wrong tenant'; end if;
 if not apply_connector_import(p,md5('a')::uuid,expected,incoming) then raise exception 'update failed'; end if;
 if apply_connector_import(p,md5('a')::uuid,expected,incoming) then raise exception 'stale import'; end if;
end $$;
SQL
[[ $(sql -c "select value from contact_custom_values") == Mumbai ]]
echo 'PASS 1201 rows, concurrent page claims, queue replay, tenant isolation and atomic mapped imports'
sql <<'SQL'
set role service_role;
insert into connector_batches(id,connection_id,operation,field_map,custom_map)
select md5('stop')::uuid,id,'syncAll',field_map,custom_map from connector_accounts;
do $$
begin
 begin
  insert into connector_batches(connection_id,operation,field_map,custom_map)
  select id,'createAll',field_map,custom_map from connector_accounts;
  raise exception 'second concurrent scan permitted';
 exception when unique_violation then null;
 end;
end $$;
update connector_batches set state='Stopped' where id=md5('stop')::uuid;
SQL
advance stop
[[ $(sql -c "select scanned from connector_batches where id=md5('stop')::uuid") == 0 ]]
echo 'PASS single active batch and stop before next page'
