begin;
alter table public.connector_states add column if not exists renew_id uuid references public.connector_accounts on delete cascade;
set local lock_timeout='5s';
alter table public.connector_accounts add column if not exists auto_domain text,
 add column if not exists field_map text not null default 'standard' check(field_map in ('standard','alternate'));
alter table public.connector_pairs add column if not exists field_map text not null default 'standard' check(field_map in ('standard','alternate')),
 add column if not exists automatic boolean not null default false;
create or replace function public.enqueue_connector_contact() returns trigger
language plpgsql security definer set search_path = pg_catalog,public as $$
begin
 if new.name is not null and trim(new.name) <> '' and new.email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
  insert into public.connector_pairs(connection_id,contact_id,remote_id,field_map,automatic,status)
   select a.id,new.id,'pending:'||new.id,a.field_map,true,'Queued'
   from public.connector_accounts a where a.account_id=new.account_id and a.auto_domain=lower(split_part(new.email,'@',2))
   on conflict do nothing;
 end if;
 return new;
end $$;
revoke all on function public.enqueue_connector_contact() from public,anon,authenticated;
drop trigger if exists enqueue_connector_contact on public.contacts;
create trigger enqueue_connector_contact after insert on public.contacts for each row execute function public.enqueue_connector_contact();
notify pgrst,'reload schema';
commit;
