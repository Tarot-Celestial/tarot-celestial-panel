begin;

alter table public.raffles
  add column purchase_starts_at timestamptz,
  add column purchase_ends_at timestamptz,
  add column purchase_activated_at timestamptz,
  add column purchase_tickets integer[] not null default array[1,1,1],
  add column purchase_config_revision integer not null default 0,
  add constraint raffles_purchase_window_check check (
    (purchase_starts_at is null and purchase_ends_at is null and purchase_activated_at is null)
    or (purchase_starts_at is not null and purchase_ends_at is not null and purchase_starts_at < purchase_ends_at)
  ),
  add constraint raffles_purchase_ticket_counts_check check (
    array_ndims(purchase_tickets) = 1 and cardinality(purchase_tickets) = 3
    and array_lower(purchase_tickets,1) = 1 and array_position(purchase_tickets,null) is null
    and 1 <= all(purchase_tickets) and 10000 >= all(purchase_tickets)
  );

-- This receipt keeps a purchase bound to its first raffle, including a full draw.
create table public.raffle_purchase_awards (
  payment_id uuid primary key,
  raffle_id uuid not null references public.raffles(id) on delete cascade,
  purchase_level smallint not null check (purchase_level between 1 and 3),
  ticket_count integer not null check (ticket_count between 1 and 10000),
  registered_at timestamptz not null,
  allocated_at timestamptz
);
alter table public.raffle_purchase_awards enable row level security;
revoke all on public.raffle_purchase_awards from public, anon, authenticated;
grant select on public.raffle_purchase_awards to service_role;
create index raffle_purchase_awards_pending_idx on public.raffle_purchase_awards(raffle_id)
  where allocated_at is null;

alter table public.raffle_entries add column purchase_payment_id uuid
  references public.raffle_purchase_awards(payment_id) on delete set null;
create index raffle_entries_purchase_payment_idx on public.raffle_entries(purchase_payment_id, raffle_number)
  where purchase_payment_id is not null;

create or replace function public.tc_raffle_purchase_manage(
  p_raffle uuid, p_worker uuid, p_action text, p_revision integer, p_data jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  r public.raffles;
  start_local timestamp;
  end_local timestamp;
  starts timestamptz;
  ends timestamptz;
  tickets integer[];
begin
  perform 1 from public.workers
    where id=p_worker and role in ('central','admin') and is_active is distinct from false
    for share;
  if not found then raise exception using errcode='42501', message='Acceso reservado a Central y administración.'; end if;

  select * into r from public.raffles where id=p_raffle and status='active' for update;
  if not found then raise exception 'El sorteo ha cambiado. Actualiza el panel.'; end if;
  if p_action='activate' and r.purchase_activated_at is not null then return to_jsonb(r); end if;
  if r.purchase_config_revision is distinct from p_revision then
    raise exception 'La configuración ha cambiado. Actualiza el panel.';
  end if;
  if r.purchase_activated_at is not null then raise exception 'La configuración se fija al activar el sorteo.'; end if;
  if exists (select 1 from public.raffle_prizes where raffle_id=r.id and selected_at is not null and simulation_only is not true) then
    raise exception 'Este sorteo ya tiene una selección de ganadores. Prepara un sorteo nuevo para programar compras.';
  end if;

  if p_action='configure' then
    if jsonb_typeof(p_data->'tickets') is distinct from 'array' then raise exception 'Indica los números de los tres niveles.'; end if;
    if jsonb_array_length(p_data->'tickets') <> 3 or exists (
      select 1 from jsonb_array_elements(p_data->'tickets') j
      where jsonb_typeof(j) <> 'number' or j::text !~ '^[1-9][0-9]{0,4}$' or (j::text)::numeric > 10000
    ) then raise exception 'Cada nivel debe entregar entre 1 y 10.000 números.'; end if;
    select array_agg(value::integer order by position) into tickets
      from jsonb_array_elements_text(p_data->'tickets') with ordinality t(value,position);
    if coalesce(p_data->>'starts_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'
      or coalesce(p_data->>'ends_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$' then
      raise exception 'Indica la fecha y hora de inicio y fin.';
    end if;
    start_local := (p_data->>'starts_at')::timestamp;
    end_local := (p_data->>'ends_at')::timestamp;
    starts := start_local at time zone 'Europe/Madrid';
    ends := end_local at time zone 'Europe/Madrid';
    if (starts at time zone 'Europe/Madrid') <> start_local or (ends at time zone 'Europe/Madrid') <> end_local then
      raise exception 'Esa hora no existe en el horario de Madrid. Elige otra.';
    end if;
    if starts >= ends or ends <= clock_timestamp() then raise exception 'El cierre debe ser posterior al inicio y estar en el futuro.'; end if;
    update public.raffles set purchase_starts_at=starts, purchase_ends_at=ends, purchase_tickets=tickets,
      purchase_config_revision=purchase_config_revision+1, updated_at=clock_timestamp()
    where id=r.id returning * into r;
  elsif p_action='activate' then
    if r.purchase_starts_at is null or r.purchase_ends_at <= clock_timestamp() then
      raise exception 'Guarda primero las fechas y la cantidad de números de cada nivel.';
    end if;
    update public.raffles set purchase_activated_at=clock_timestamp(),
      purchase_config_revision=purchase_config_revision+1, updated_at=clock_timestamp()
    where id=r.id returning * into r;
  else raise exception 'Acción de sorteo inválida.';
  end if;
  return to_jsonb(r);
end;
$function$;
revoke all on function public.tc_raffle_purchase_manage(uuid,uuid,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.tc_raffle_purchase_manage(uuid,uuid,text,integer,jsonb) to service_role;

create or replace function public.tc_award_purchase_raffle()
returns trigger
language plpgsql
security definer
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
  -- The purchase engine sets benefits_processed_at on a registered purchase.
  -- A collection alone and minutes/Oráculo purchases without a consultation pack are excluded.
  if new.estado <> 'completed' or new.benefits_processed_at is null or new.moneda <> 'EUR'
    or (new.source_rendimiento_id is null and not (
      new.created_by_role is not distinct from 'cliente' and new.pack_id is not null
      and coalesce(new.benefits_context->>'purchase_kind','') <> 'oracle'
    ))
    or new.importe not between 12 and 99 then return new; end if;
  if tg_op='UPDATE' and old.benefits_processed_at is not distinct from new.benefits_processed_at then return new; end if;

  -- Manual tickets, rank rewards and reset all serialize on the same raffle row.
  select * into r from public.raffles
    where status='active' and purchase_activated_at is not null
      and new.benefits_processed_at >= greatest(purchase_starts_at,purchase_activated_at)
      and new.benefits_processed_at < purchase_ends_at
    for update;
  if not found or clock_timestamp() >= r.purchase_ends_at then return new; end if;

  tier := case when new.importe>=49 then 3 when new.importe>=29 then 2 else 1 end;
  amount_of_tickets := r.purchase_tickets[tier];
  insert into public.raffle_purchase_awards(payment_id,raffle_id,purchase_level,ticket_count,registered_at)
    values(new.id,r.id,tier,amount_of_tickets,new.benefits_processed_at)
    on conflict(payment_id) do nothing returning payment_id into award_id;
  if award_id is null then return new; end if;

  select count(*) into occupied from public.raffle_entries where raffle_id=r.id;
  -- Log a purchase that cannot fit without failing or partially fulfilling the purchase.
  if occupied + amount_of_tickets > 10000 then return new; end if;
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
    ) free where c.id=new.cliente_id;

  update public.raffle_purchase_awards set allocated_at=clock_timestamp() where payment_id=award_id;
  return new;
end;
$function$;
revoke all on function public.tc_award_purchase_raffle() from public, anon, authenticated;
create trigger tc_award_purchase_raffle after insert or update of benefits_processed_at on public.crm_cliente_pagos
  for each row execute function public.tc_award_purchase_raffle();

create or replace function public.tc_guard_scheduled_raffle_entries()
returns trigger language plpgsql security invoker set search_path = ''
as $function$
declare r public.raffles;
begin
  select * into r from public.raffles where id=new.raffle_id for update;
  if r.purchase_starts_at is null or new.benefit_origin='purchase' then return new; end if;
  if new.benefit_origin='rank' and (
    r.purchase_activated_at is null or statement_timestamp() < r.purchase_starts_at or statement_timestamp() >= r.purchase_ends_at
  ) then return null; end if;
  if r.purchase_activated_at is not null and statement_timestamp() >= r.purchase_ends_at then
    raise exception 'El sorteo ha cerrado sus inscripciones.';
  end if;
  return new;
end;
$function$;
revoke all on function public.tc_guard_scheduled_raffle_entries() from public, anon, authenticated;
create trigger tc_guard_scheduled_raffle_entries before insert on public.raffle_entries
  for each row execute function public.tc_guard_scheduled_raffle_entries();

create or replace function public.tc_guard_scheduled_raffle_prizes()
returns trigger language plpgsql security invoker set search_path = ''
as $function$
declare r public.raffles;
begin
  if new.simulation_only is true or (new.selected_at is null and new.confirmed_at is null) then return new; end if;
  select * into r from public.raffles where id=new.raffle_id for update;
  if r.purchase_starts_at is not null and (r.purchase_activated_at is null or statement_timestamp() < r.purchase_ends_at) then
    raise exception 'La selección de ganadores se abre al cerrar las inscripciones.';
  end if;
  return new;
end;
$function$;
revoke all on function public.tc_guard_scheduled_raffle_prizes() from public, anon, authenticated;
create trigger tc_guard_scheduled_raffle_prizes before insert or update of selected_at,confirmed_at on public.raffle_prizes
  for each row execute function public.tc_guard_scheduled_raffle_prizes();

commit;
