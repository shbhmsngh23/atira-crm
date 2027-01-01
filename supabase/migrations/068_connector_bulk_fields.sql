begin;
set local lock_timeout='5s';
alter table public.connector_accounts add column if not exists custom_map jsonb not null default '{}';
alter table public.connector_pairs add column if not exists custom_map jsonb not null default '{}',
 add column if not exists bulk_domain text;
create index if not exists connector_queue_order on public.connector_pairs(connection_id,due,id);
create index if not exists connector_contact_cursor on public.contacts(account_id,id);
create table if not exists public.connector_batches(
 id uuid primary key default gen_random_uuid(), connection_id uuid not null references public.connector_accounts on delete cascade,
 operation text not null check(operation in ('createAll','syncAll')), domain text,
 cursor_id uuid, started_at timestamptz not null default now(), touched_at timestamptz not null default now(),
 state text not null default 'Running' check(state in ('Running','Stopped','Queued')),
 scanned bigint not null default 0, queued bigint not null default 0,
 field_map text not null,custom_map jsonb not null
);
create unique index if not exists connector_one_batch on public.connector_batches(connection_id) where state='Running';
create index if not exists connector_batch_latest on public.connector_batches(connection_id,started_at desc);
alter table public.connector_batches enable row level security;
revoke all on public.connector_batches from public,anon,authenticated;
grant select,insert,update,delete on public.connector_batches to service_role;
-- The automatic trigger in 067 uses the connection's current defaults. Snapshot additional fields too.
create or replace function public.snapshot_connector_fields() returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
 if new.automatic then
  select custom_map into strict new.custom_map from public.connector_accounts where id=new.connection_id;
 end if;
 return new;
end $$;
drop trigger if exists snapshot_connector_fields on public.connector_pairs;
create trigger snapshot_connector_fields before insert on public.connector_pairs for each row execute function public.snapshot_connector_fields();

-- Cursor and enqueued rows commit together. An interrupted page can safely be replayed.
create or replace function public.advance_connector_batch(batch_id uuid) returns integer
language plpgsql set search_path=pg_catalog,public as $$
declare
 job public.connector_batches%rowtype;
 tenant uuid;
 page_ids uuid[];
 added integer;
begin
 select * into job from public.connector_batches where id=batch_id and state='Running' for update skip locked;
 if not found then return 0; end if;
 select account_id into strict tenant from public.connector_accounts where id=job.connection_id;
 if job.operation='createAll' then
  page_ids:=array(select id from public.contacts where account_id=tenant and created_at<=job.started_at
    and (job.cursor_id is null or id>job.cursor_id) order by id limit 250);
  insert into public.connector_pairs(connection_id,contact_id,remote_id,status,field_map,custom_map,bulk_domain)
   select job.connection_id,id,'pending:'||id,'Queued',job.field_map,job.custom_map,job.domain
   from public.contacts where id=any(page_ids) and account_id=tenant and length(trim(name)) between 1 and 160
   and length(email)<=254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
   and (job.domain is null or lower(split_part(email,'@',2))=job.domain)
   on conflict do nothing;
 else
  page_ids:=array(select id from public.connector_pairs where connection_id=job.connection_id
    and (job.cursor_id is null or id>job.cursor_id) order by id limit 250);
  update public.connector_pairs set due=least(due,now()) where id=any(page_ids)
    and connection_id=job.connection_id and remote_id not like 'pending:%';
 end if;
 get diagnostics added=row_count;
 update public.connector_batches set scanned=scanned+cardinality(page_ids),queued=queued+added,
  cursor_id=coalesce(page_ids[cardinality(page_ids)],cursor_id),touched_at=clock_timestamp(),
  state=case when cardinality(page_ids)<250 then 'Queued' else 'Running' end where id=job.id;
 return added;
end $$;

-- Compare all local fields in one transaction before applying an inbound edit.
create or replace function public.apply_connector_import(pair_id uuid,tenant uuid,expected jsonb,incoming jsonb)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare
 link public.connector_pairs%rowtype;
 current_contact public.contacts%rowtype;
 k text;
 actual text;
begin
 select p.* into link from public.connector_pairs p join public.connector_accounts a on a.id=p.connection_id
 where p.id=pair_id and a.account_id=tenant for update of p;
 if not found then return false; end if;
 select * into current_contact from public.contacts where account_id=tenant and id=link.contact_id for update;
 if not found or current_contact.name is distinct from expected->>'name'
 or current_contact.email is distinct from expected->>'email'
 or current_contact.updated_at is distinct from (expected->>'updated_at')::timestamptz then return false; end if;
 for k in select jsonb_object_keys(link.custom_map) order by 1 loop
  perform 1 from public.custom_fields where id=k::uuid and account_id=tenant and field_type='text' for share;
  if not found then return false; end if;
  select value into actual from public.contact_custom_values where contact_id=link.contact_id and custom_field_id=k::uuid for update;
  if coalesce(actual,'') is distinct from expected->'custom'->>k or incoming->'custom'->>k is null then return false; end if;
 end loop;
 update public.contacts set name=incoming->>'name',email=incoming->>'email',updated_at=now() where id=link.contact_id and account_id=tenant;
 insert into public.contact_custom_values(contact_id,custom_field_id,value)
 select link.contact_id,f::uuid,incoming->'custom'->>f from jsonb_object_keys(link.custom_map) f
 on conflict(contact_id,custom_field_id) do update set value=excluded.value;
 return true;
end $$;
-- Choose different connections before taking additional work for a large workspace.
create or replace function public.due_connector_heads() returns table(connection_id uuid)
language sql stable set search_path=pg_catalog,public as $$
 select a.id from public.connector_accounts a cross join lateral
 (select due from public.connector_pairs p where p.connection_id=a.id and p.due<now() order by due limit 1) q
 where a.locked_until<now() order by a.locked_until,q.due,a.id limit 4
$$;
revoke all on function public.advance_connector_batch(uuid), public.apply_connector_import(uuid,uuid,jsonb,jsonb), public.due_connector_heads() from public,anon,authenticated;
grant execute on function public.advance_connector_batch(uuid), public.apply_connector_import(uuid,uuid,jsonb,jsonb), public.due_connector_heads() to service_role;
notify pgrst,'reload schema';
commit;
