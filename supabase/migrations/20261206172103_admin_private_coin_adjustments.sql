begin;

alter table public.tc_admin_coin_adjustments
  alter column movement_id drop not null,
  alter column note_id drop not null,
  drop constraint tc_admin_coin_adjustments_amount_check,
  add constraint tc_admin_coin_adjustments_amount_check check (
    abs(amount::bigint) between 1 and 1000000 and (
      (movement_id is null and note_id is null and after_balance >= 0)
      or (amount > 0 and movement_id is not null and note_id is not null)
    )
  );

create or replace function public.tc_admin_adjust_private_coins(
  p_operation_id uuid,
  p_cliente_id uuid,
  p_actor_user_id uuid,
  p_delta numeric,
  p_reason text,
  p_expected_balance numeric
) returns jsonb
language plpgsql
security invoker
set search_path to 'public','pg_temp'
as $function$
declare
  prior public.tc_admin_coin_adjustments%rowtype;
  actor public.workers%rowtype;
  before_coins integer;
  after_coins bigint;
  clean_reason text := btrim(coalesce(p_reason,''));
begin
  if p_operation_id is null or p_cliente_id is null or p_actor_user_id is null
    or p_expected_balance is null or p_expected_balance::text in ('NaN','Infinity','-Infinity')
    or p_expected_balance <> trunc(p_expected_balance)
    or p_expected_balance not between 0 and 2147483647 then
    raise exception 'INVALID_ADJUSTMENT';
  end if;
  if p_delta is null or p_delta::text in ('NaN','Infinity','-Infinity')
    or p_delta <> trunc(p_delta) or abs(p_delta) not between 1 and 1000000 then
    raise exception 'INVALID_AMOUNT';
  end if;
  if char_length(clean_reason) not between 3 and 500 then
    raise exception 'INVALID_REASON';
  end if;

  select * into actor from public.workers
    where user_id = p_actor_user_id
      and (role = 'admin' or public.tc_has_admin_access(p_actor_user_id))
      and is_active is distinct from false
    for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if actor.role is distinct from 'admin' then
    perform 1 from public.worker_admin_access
      where worker_id = actor.id and user_id = p_actor_user_id
        and is_active and revoked_at is null
      for share;
    if not found then raise exception 'FORBIDDEN'; end if;
  end if;

  -- Share the operation lock with the existing gift and removal flows.
  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
  select * into prior from public.tc_admin_coin_adjustments where operation_id = p_operation_id;
  if found then
    if prior.cliente_id <> p_cliente_id or prior.actor_user_id <> p_actor_user_id
      or prior.actor_worker_id <> actor.id or prior.amount <> p_delta
      or prior.reason <> clean_reason or prior.before_balance <> p_expected_balance
      or prior.movement_id is not null or prior.note_id is not null then
      raise exception 'OPERATION_CONFLICT';
    end if;
    return to_jsonb(prior) || jsonb_build_object('replayed',true);
  end if;
  if exists (select 1 from public.cliente_puntos_historial where operation_id = p_operation_id) then
    raise exception 'OPERATION_CONFLICT';
  end if;

  select coalesce(puntos,0) into before_coins
    from public.crm_clientes where id = p_cliente_id for update;
  if not found then raise exception 'CLIENT_NOT_FOUND'; end if;
  after_coins := before_coins::bigint + p_delta::integer;
  if after_coins < 0 then raise exception 'INSUFFICIENT_COINS'; end if;
  if before_coins <> p_expected_balance then raise exception 'COIN_BALANCE_CHANGED'; end if;
  if after_coins > 2147483647 then raise exception 'COIN_BALANCE_LIMIT'; end if;

  -- The installed balance trigger refreshes the customer's wallet.
  update public.crm_clientes set puntos = after_coins::integer where id = p_cliente_id;
  insert into public.tc_admin_coin_adjustments (
    operation_id, cliente_id, actor_user_id, actor_worker_id,
    amount, reason, before_balance, after_balance
  ) values (
    p_operation_id, p_cliente_id, p_actor_user_id, actor.id,
    p_delta::integer, clean_reason, before_coins, after_coins::integer
  ) returning * into prior;
  return to_jsonb(prior) || jsonb_build_object('replayed',false);
end;
$function$;

create or replace function public.tc_admin_remove_coins(
  p_operation_id uuid,
  p_cliente_id uuid,
  p_actor_user_id uuid,
  p_amount numeric,
  p_reason text,
  p_expected_balance numeric
) returns jsonb
language sql
security invoker
set search_path to 'public','pg_temp'
as $function$
  select public.tc_admin_adjust_private_coins(
    p_operation_id, p_cliente_id, p_actor_user_id,
    case when p_amount > 0 then -p_amount else 0 end,
    p_reason, p_expected_balance
  );
$function$;

revoke all on function public.tc_admin_adjust_private_coins(uuid,uuid,uuid,numeric,text,numeric) from public,anon,authenticated;
grant execute on function public.tc_admin_adjust_private_coins(uuid,uuid,uuid,numeric,text,numeric) to service_role;
revoke all on function public.tc_admin_remove_coins(uuid,uuid,uuid,numeric,text,numeric) from public,anon,authenticated;
grant execute on function public.tc_admin_remove_coins(uuid,uuid,uuid,numeric,text,numeric) to service_role;

comment on table public.tc_admin_coin_adjustments is
  'Append-only administrative audit for manual Coins adjustments, including changes visible only as a new wallet balance.';
comment on function public.tc_admin_adjust_private_coins(uuid,uuid,uuid,numeric,text,numeric) is
  'Service-only, admin-authorized signed Coins adjustment with a checked balance and private audit.';

commit;
