-- Outside the transaction so normal receipt writes can continue during indexing.
create index concurrently if not exists campaign_delivery_attribution
 on public.broadcast_recipients(contact_id,delivered_at desc,broadcast_id desc)
 where delivered_at is not null;
begin;
set local lock_timeout='3s';
create table if not exists public.campaign_spend(
 campaign uuid primary key references public.broadcasts(id) on delete cascade,
 workspace uuid not null references public.accounts(id) on delete cascade,
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 amount numeric(15,3) not null check(amount>=0),
 revision uuid not null default gen_random_uuid(),
 recorded_at timestamptz not null default now(),
 recorded_by uuid not null
);
alter table public.campaign_spend enable row level security;
revoke all on public.campaign_spend from public,anon,authenticated;
grant select,insert,update on public.campaign_spend to service_role;

-- Attribute cart creation, not order reconciliation time. Compare competing deliveries across the workspace.
create or replace function public.campaign_returns(tenant uuid,source_id uuid,lookback integer)
returns table(currency_code text,orders bigint,gross text,refunds text,oldest_check timestamptz)
language sql stable set search_path=pg_catalog,public as $$
 with attributed as (
 select c.finance f,c.refund_state
 from public.commerce_carts c
 join public.conversations v on v.id=c.conversation_id and v.account_id=tenant and v.channel='whatsapp'
 cross join lateral (
   select r.broadcast_id from public.broadcast_recipients r
   join public.broadcasts b on b.id=r.broadcast_id and b.account_id=tenant
   where r.contact_id=v.contact_id and r.delivered_at<=c.created_at
     and r.delivered_at>=c.created_at-lookback*interval '24 hours'
   order by r.delivered_at desc,r.broadcast_id desc limit 1
 ) winner
 where c.account_id=tenant and winner.broadcast_id=source_id and c.state='ordered'
 and c.shopify_order is not null and lookback in (1,7,30)
 ), checked as (
 select f,case when f->>'status' in ('PAID','PARTIALLY_REFUNDED','REFUNDED')
 and (refund_state is null or (refund_state='confirmed' and f->>'status'='REFUNDED'))
 and f->>'checked' is not null
 and f->>'currency' ~ '^[A-Z]{3}$'
 and f->>'total' ~ '^[0-9]{1,12}([.][0-9]{1,3})?$'
 and f->>'refunded' ~ '^[0-9]{1,12}([.][0-9]{1,3})?$'
 then case when (f->>'refunded')::numeric <= (f->>'total')::numeric
 and (f->>'status'<>'REFUNDED' or (f->>'refunded')::numeric=(f->>'total')::numeric)
 then f->>'currency' end end as code from attributed
 )
 select code,count(*),sum(case when code is not null then (f->>'total')::numeric end)::text,
 sum(case when code is not null then (f->>'refunded')::numeric end)::text,
 min(case when code is not null then (f->>'checked')::timestamptz end)
 from checked group by code order by code
$$;
revoke all on function public.campaign_returns(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.campaign_returns(uuid,uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
