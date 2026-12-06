begin;

drop index if exists public.staff_chat_latest_consultation_idx;
create unique index if not exists staff_chat_consultation_per_call_idx
  on public.chat_messages(thread_id, (operation_meta->>'call_id'))
  where kind='consultation';

-- Older calls were overwritten in the chat. Read them from their original
-- records without inserting messages, advancing read markers or sending alerts.
create or replace view public.staff_chat_message_history
with (security_invoker = true) as
  select m.id, m.thread_id, m.sender_worker_id, m.sender_display_name,
    m.body, m.created_at, m.updated_at, m.kind, m.client_message_id, m.operation_meta,
    false as recovered_consultation
  from public.chat_messages m
  union all
  select md5('staff-chat-call:'||r.id::text)::uuid, t.id, central.id,
    coalesce(central.display_name,'Central'), 'Consulta registrada',
    coalesce(r.created_at,r.fecha_hora), coalesce(r.created_at,r.fecha_hora),
    'consultation', null::text, jsonb_build_object('call_id',r.id),
    true
  from public.chat_threads t
  join public.workers central on central.id=t.central_worker_id and central.role in ('central','admin')
  join public.workers reader on reader.id=t.tarotist_worker_id and reader.role='tarotista'
  join public.rendimiento_llamadas r
    on r.telefonista_worker_id=t.central_worker_id::text and r.tarotista_worker_id=t.tarotist_worker_id::text
  where r.tiempo>0 and coalesce(r.created_at,r.fecha_hora) is not null
    and not exists (
      select 1 from public.chat_messages m
      where m.thread_id=t.id and m.kind='consultation' and m.operation_meta->>'call_id'=r.id::text
    );
revoke all on public.staff_chat_message_history from public, anon, authenticated;
grant select on public.staff_chat_message_history to service_role;

create or replace function public.staff_chat_sync_last_call()
returns trigger language plpgsql security invoker set search_path='' as $fn$
declare
  old_central text;
  old_tarotista text;
  same_pair boolean := false;
  valid_call boolean := false;
  central_id uuid;
  tarotista_id uuid;
  central_name text;
  tarotista_name text;
  v_thread_id uuid;
  pair_key text;
  first_name text;
  summary text;
  preview text;
  stamp timestamptz;
  changed record;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if tg_op <> 'INSERT' then
    old_central := old.telefonista_worker_id;
    old_tarotista := old.tarotista_worker_id;
  end if;
  if tg_op <> 'DELETE' then
    same_pair := (old_central,old_tarotista) is not distinct from (new.telefonista_worker_id,new.tarotista_worker_id);
    if new.tiempo>0 and new.telefonista_worker_id ~ uuid_pattern and new.tarotista_worker_id ~ uuid_pattern then
      central_id := new.telefonista_worker_id::uuid;
      tarotista_id := new.tarotista_worker_id::uuid;
      select display_name into central_name from public.workers where id=central_id and role in ('central','admin');
      if found then
        select display_name into tarotista_name from public.workers where id=tarotista_id and role='tarotista';
        valid_call := found;
      end if;
    end if;
  end if;

  -- Keep the lock order stable when a call moves between conversations.
  for pair_key in
    select distinct pair from (values (old_central||':'||old_tarotista), (central_id::text||':'||tarotista_id::text)) as pairs(pair)
    where pair is not null order by pair
  loop
    perform pg_advisory_xact_lock(hashtextextended('staff-call:'||pair_key,0));
  end loop;

  if tg_op <> 'INSERT' and (not same_pair or not valid_call) then
    -- Keep the message identity so clients with a cached card replace its contents.
    for changed in
      update public.chat_messages m
      set body='Consulta retirada', operation_meta=jsonb_build_object('call_id',old.id,'withdrawn',true),
        updated_at=clock_timestamp()
      where m.kind='consultation' and m.operation_meta->>'call_id'=old.id::text
        and m.thread_id in (
          select t.id from public.chat_threads t
          where t.central_worker_id::text=old_central and t.tarotist_worker_id::text=old_tarotista
        )
        and m.operation_meta->>'withdrawn' is distinct from 'true'
      returning m.thread_id, m.created_at
    loop
      update public.chat_threads t set last_message_preview='Consulta retirada'
      where t.id=changed.thread_id and t.last_message_at=changed.created_at;
    end loop;
  end if;
  if not valid_call then return null; end if;

  select t.id into v_thread_id from public.chat_threads t
  where t.central_worker_id=central_id and t.tarotist_worker_id=tarotista_id;
  if v_thread_id is null then
    -- Edits to previously unprojected records are visible in the history view.
    if same_pair and tg_op='UPDATE' and old.tiempo>0 then return null; end if;
    insert into public.chat_threads(central_worker_id,tarotist_worker_id,status,title)
      values(central_id,tarotista_id,'open',coalesce(central_name,'Central')||' · '||coalesce(tarotista_name,'Tarotista'))
      on conflict(central_worker_id,tarotist_worker_id) where central_worker_id is not null do nothing
      returning id into v_thread_id;
    if v_thread_id is null then
      select t.id into v_thread_id from public.chat_threads t
        where t.central_worker_id=central_id and t.tarotist_worker_id=tarotista_id;
    end if;
  end if;

  first_name := split_part(regexp_replace(btrim(coalesce(new.cliente_nombre,'')),'[[:space:]]+',' ','g'),' ',1);
  if first_name !~ '^[[:alpha:]][[:alpha:]''’-]{0,49}$' then first_name:='Clienta'; end if;
  if jsonb_typeof(new.code_blocks)='array' then
    select string_agg((value->>'minutes')||' '||(value->>'code'),' · ' order by ord)
      into summary from jsonb_array_elements(new.code_blocks) with ordinality a(value,ord)
      where value->>'code' in ('FREE','RUEDA','CLIENTE','REPITE','CALL','OTROS')
        and value->>'minutes' ~ '^[0-9]{1,10}([.][0-9]{1,4})?$';
  end if;
  if coalesce(summary,'')='' then
    summary := concat_ws(' · ',
      case when new.minutos_1>0 and upper(new.codigo_1) in ('FREE','RUEDA','CLIENTE','REPITE','CALL','OTROS') then trim_scale(new.minutos_1)::text||' '||upper(new.codigo_1) end,
      case when new.minutos_2>0 and upper(new.codigo_2) in ('FREE','RUEDA','CLIENTE','REPITE','CALL','OTROS') then trim_scale(new.minutos_2)::text||' '||upper(new.codigo_2) end);
  end if;
  preview := left(coalesce(nullif(summary,''),'Consulta registrada')||' · '||first_name,2000);
  stamp := clock_timestamp();

  if tg_op='UPDATE' and same_pair and old.tiempo>0 then
    for changed in
      update public.chat_messages m set body=preview, operation_meta=jsonb_build_object('call_id',new.id), updated_at=stamp
      where m.thread_id=v_thread_id and m.kind='consultation' and m.operation_meta->>'call_id'=new.id::text
      returning m.created_at
    loop
      update public.chat_threads t set last_message_preview=left(preview,120)
      where t.id=v_thread_id and t.last_message_at=changed.created_at;
    end loop;
    return null;
  end if;

  insert into public.chat_messages(thread_id,sender_worker_id,sender_display_name,body,kind,operation_meta,created_at,updated_at)
    values(v_thread_id,central_id,coalesce(central_name,'Central'),preview,'consultation',jsonb_build_object('call_id',new.id),stamp,stamp)
  on conflict(thread_id,(operation_meta->>'call_id')) where kind='consultation' do update set
    body=excluded.body, operation_meta=excluded.operation_meta, updated_at=excluded.updated_at;
  update public.chat_threads t set last_message_at=stamp,last_message_preview=left(preview,120)
    where t.id=v_thread_id and (t.last_message_at is null or t.last_message_at<=stamp)
      and exists (select 1 from public.chat_messages m where m.thread_id=t.id and m.kind='consultation'
        and m.operation_meta->>'call_id'=new.id::text and m.created_at=stamp);
  return null;
end;
$fn$;

drop function if exists public.staff_chat_refresh_last_call(uuid,uuid);

commit;
