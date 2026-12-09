begin;

create or replace function public.tc_allocate_purchase_raffle(p public.crm_cliente_pagos)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  r public.raffles;
  tier integer;
  amount_of_tickets integer;
  occupied integer;
  capacity integer;
  award_id uuid;
begin
  if p.estado is distinct from 'completed' or p.benefits_processed_at is null or p.moneda is distinct from 'EUR'
    or (p.source_rendimiento_id is null and not (
      p.created_by_role is not distinct from 'cliente' and p.pack_id is not null
      and coalesce(p.benefits_context->>'purchase_kind','') <> 'oracle'
    ))
    or p.importe is null or p.importe not between 1 and 99 then return; end if;

  -- Manual tickets, rank rewards and reset all serialize on the same raffle row.
  select * into r from public.raffles
    where status='active' and purchase_activated_at is not null
      and p.benefits_processed_at >= greatest(purchase_starts_at,purchase_activated_at)
      and p.benefits_processed_at < purchase_ends_at
    for update;
  if not found or clock_timestamp() >= r.purchase_ends_at then return; end if;

  tier := case when p.importe>=49 then 3 when p.importe>=29 then 2 else 1 end;
  amount_of_tickets := r.purchase_tickets[tier];
  insert into public.raffle_purchase_awards(payment_id,raffle_id,purchase_level,ticket_count,registered_at)
    values(p.id,r.id,tier,amount_of_tickets,p.benefits_processed_at)
    on conflict(payment_id) do nothing returning payment_id into award_id;
  if award_id is null then return; end if;

  select count(*) into occupied from public.raffle_entries where raffle_id=r.id;
  if occupied + amount_of_tickets > 10000 then return; end if;
  capacity := greatest(r.max_number, ((occupied + amount_of_tickets + 39)/40)*40);
  if capacity > r.max_number then
    update public.raffles set max_number=capacity, updated_at=clock_timestamp() where id=r.id;
  end if;

  insert into public.raffle_entries(raffle_id,raffle_number,client_id,client_auth_user_id,benefit_origin,purchase_payment_id)
    select r.id, free.number, c.id, c.auth_user_id, 'purchase', award_id
    from public.crm_clientes c cross join lateral (
      select n as number from generate_series(1,capacity) n
      where not exists (select 1 from public.raffle_entries e where e.raffle_id=r.id and e.raffle_number=n)
      order by n limit amount_of_tickets
    ) free where c.id=p.cliente_id;

  update public.raffle_purchase_awards set allocated_at=clock_timestamp() where payment_id=award_id;
end;
$function$;
revoke all on function public.tc_allocate_purchase_raffle(public.crm_cliente_pagos) from public, anon, authenticated, service_role;

create or replace function public.tc_award_purchase_raffle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op='UPDATE' and old.benefits_processed_at is not distinct from new.benefits_processed_at then return new; end if;
  perform public.tc_allocate_purchase_raffle(new);
  return new;
end;
$function$;

-- Apply the corrected minimum to purchases already registered during the current raffle.
-- Reuse the purchase receipt so the original payment and CRM note retain their identity.
do $backfill$
declare
  p public.crm_cliente_pagos;
begin
  for p in
    select payment.*
    from public.raffles r join public.crm_cliente_pagos payment
      on payment.benefits_processed_at >= greatest(r.purchase_starts_at,r.purchase_activated_at)
      and payment.benefits_processed_at < r.purchase_ends_at
    where r.status='active' and r.purchase_activated_at is not null
      and clock_timestamp() >= greatest(r.purchase_starts_at,r.purchase_activated_at)
      and clock_timestamp() < r.purchase_ends_at
      and payment.importe >= 1 and payment.importe < 12
      and not exists (select 1 from public.raffle_purchase_awards a where a.payment_id=payment.id)
    order by payment.benefits_processed_at, payment.id
  loop
    perform public.tc_allocate_purchase_raffle(p);
  end loop;
end
$backfill$;

commit;
