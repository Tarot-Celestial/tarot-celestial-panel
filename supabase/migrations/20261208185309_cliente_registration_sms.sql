begin;

-- Account aliases for verified SMS are internal. Apply the same phone budget
-- across both delivery channels, including attempts already in progress.
create index if not exists tc_client_registration_phone_idx
  on public.tc_client_registration_challenges ((profile->>'phone'), created_at);

create or replace function public.tc_client_registration_start(p_id uuid,p_profile jsonb,p_code_hash text,p_ip_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_phone text := p_profile->>'phone'; v_email text := p_profile->>'email'; v_channel text := coalesce(p_profile->>'channel','email'); v_previous_sms_sid text;
begin
  if v_phone is null or v_phone !~ '^[1-9][0-9]{6,14}$' or length(coalesce(v_email,'')) < 5
     or v_channel not in ('email','sms')
     or (v_channel='sms' and v_email is distinct from ('cliente-'||v_phone||'@auth.tarotcelestial.local'))
     or length(coalesce(p_profile->>'name','')) < 2 or length(p_code_hash) <> 64 then
    return jsonb_build_object('ok',false,'error','DATOS_INCOMPLETOS');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('registration-ip:'||p_ip_hash,0));
  perform pg_advisory_xact_lock(hashtextextended('registration-email:'||v_email,0));
  perform pg_advisory_xact_lock(hashtextextended('registration-phone:'||v_phone,0));
  if (select count(*) from public.tc_client_registration_challenges where ip_hash=p_ip_hash and created_at>now()-interval '1 hour')>=10
     or (select count(*) from public.tc_client_registration_challenges where profile->>'email'=v_email and created_at>now()-interval '1 hour')>=3
     or (select count(*) from public.tc_client_registration_challenges where profile->>'phone'=v_phone and created_at>now()-interval '1 hour')>=3
     or exists(select 1 from public.tc_client_registration_challenges
       where (profile->>'phone'=v_phone or profile->>'email'=v_email)
         and coalesce(profile->>'channel','email')=v_channel and state<>'failed' and created_at>now()-interval '1 minute') then
    return jsonb_build_object('ok',false,'error','REGISTRATION_RATE_LIMIT');
  end if;
  if exists(select 1 from public.crm_clientes c where lower(btrim(c.email))=v_email
      or regexp_replace(c.telefono_normalizado,'[^0-9]','','g')=v_phone
      or regexp_replace(c.telefono,'[^0-9]','','g')=v_phone
      or (left(v_phone,2)='34' and length(v_phone)=11 and (regexp_replace(c.telefono,'[^0-9]','','g')=right(v_phone,9) or regexp_replace(c.telefono_normalizado,'[^0-9]','','g')=right(v_phone,9)))) then
    return jsonb_build_object('ok',false,'error','REGISTRATION_ACCOUNT_EXISTS');
  end if;
  -- Discard old verification payloads, keeping no unnecessary PII indefinitely.
  delete from public.tc_client_registration_challenges where created_at<now()-interval '7 days';
  if v_channel='sms' then
    if exists(select 1 from public.tc_client_registration_challenges
      where profile->>'phone'=v_phone and profile->>'channel'='sms' and state='processing' and lease_until>now()) then
      return jsonb_build_object('ok',false,'error','REGISTRATION_IN_PROGRESS');
    end if;
    select profile->>'sms_verification_sid' into v_previous_sms_sid
      from public.tc_client_registration_challenges
      where profile->>'phone'=v_phone and profile->>'channel'='sms' and expires_at>now()
        and profile->>'sms_verification_sid' is not null
      order by created_at desc limit 1;
    update public.tc_client_registration_challenges set state='failed'
      where profile->>'phone'=v_phone and profile->>'channel'='sms' and state='pending' and expires_at>now();
  end if;
  insert into public.tc_client_registration_challenges(id,profile,code_hash,ip_hash) values(p_id,p_profile,p_code_hash,p_ip_hash);
  return jsonb_build_object('ok',true,'replaces_sms_sid',v_previous_sms_sid);
end $$;

create or replace function public.tc_client_registration_complete(p_id uuid,p_lease uuid,p_auth_user_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v public.tc_client_registration_challenges%rowtype; v_cliente uuid; v_tag uuid; v_phone text; v_email text;
begin
  select * into v from public.tc_client_registration_challenges where id=p_id;
  if not found then return jsonb_build_object('ok',false,'error','OTP_EXPIRED'); end if;
  perform pg_advisory_xact_lock(hashtextextended('registration-email:'||(v.profile->>'email'),0));
  select * into v from public.tc_client_registration_challenges where id=p_id for update;
  if not found or v.lease_id is distinct from p_lease or v.auth_user_id is distinct from p_auth_user_id then
    return jsonb_build_object('ok',false,'error','REGISTRATION_IN_PROGRESS');
  end if;
  if v.state='completed' then return jsonb_build_object('ok',true,'cliente_id',v.cliente_id); end if;
  if v.state<>'processing' or v.expires_at<now() then return jsonb_build_object('ok',false,'error','OTP_EXPIRED'); end if;
  v_phone:=v.profile->>'phone'; v_email:=v.profile->>'email';
  -- The service API has verified the exact Auth identity with the Auth admin API.
  if exists(select 1 from public.workers w where w.user_id=p_auth_user_id) then
    return jsonb_build_object('ok',false,'error','REGISTRATION_ACCOUNT_EXISTS');
  end if;
  -- Serialize registrations for the same phone/email; never merge into an old CRM record.
  perform pg_advisory_xact_lock(hashtextextended('registration-phone:'||v_phone,0));
  perform pg_advisory_xact_lock(hashtextextended('registration-email:'||v_email,0));
  if exists(select 1 from public.crm_clientes c where c.auth_user_id=p_auth_user_id or lower(btrim(c.email))=v_email
      or regexp_replace(c.telefono_normalizado,'[^0-9]','','g')=v_phone or regexp_replace(c.telefono,'[^0-9]','','g')=v_phone
      or (left(v_phone,2)='34' and length(v_phone)=11 and (regexp_replace(c.telefono,'[^0-9]','','g')=right(v_phone,9) or regexp_replace(c.telefono_normalizado,'[^0-9]','','g')=right(v_phone,9)))) then
    return jsonb_build_object('ok',false,'error','REGISTRATION_ACCOUNT_EXISTS');
  end if;
  insert into public.crm_clientes(nombre,apellido,telefono,telefono_normalizado,email,pais,auth_user_id,origen,lead_source,lead_status,lead_created_at)
  values(v.profile->>'name',nullif(v.profile->>'surname',''),v_phone,v_phone,
         case when v.profile->>'channel'='sms' then null else v_email end,v.profile->>'country',p_auth_user_id,
         case when v.profile->>'source'='instagram' then 'instagram' else 'registro_web' end,
         case when v.profile->>'source'='instagram' then 'instagram' else 'web' end,'nuevo',now()) returning id into v_cliente;
  if v.profile->>'source'='instagram' then
    perform pg_advisory_xact_lock(hashtextextended('crm-tag:cliente instagram',0));
    select id into v_tag from public.crm_etiquetas where lower(btrim(nombre))='cliente instagram' order by created_at limit 1;
    if v_tag is null then insert into public.crm_etiquetas(nombre,color,activa) values('cliente instagram','#d946ef',true) returning id into v_tag; end if;
    insert into public.crm_cliente_etiquetas(cliente_id,etiqueta_id) values(v_cliente,v_tag);
  end if;
  update public.tc_client_registration_challenges set state='completed',cliente_id=v_cliente where id=p_id;
  return jsonb_build_object('ok',true,'cliente_id',v_cliente);
end $$;

commit;
