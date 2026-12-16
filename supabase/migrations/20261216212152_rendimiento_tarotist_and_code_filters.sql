-- Filter and aggregate the whole result before pagination. Keep the existing text filters for older callers.
CREATE OR REPLACE FUNCTION public.tc_rendimiento_list(p_worker uuid, p_filters jsonb, p_page integer DEFAULT 1, p_size integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.workers WHERE id=p_worker AND is_active IS DISTINCT FROM false AND role::text IN ('admin','central'))
 THEN RAISE EXCEPTION 'Acceso no autorizado.' USING ERRCODE='42501'; END IF;
 p_size:=least(100,greatest(20,coalesce(p_size,50)));p_page:=greatest(1,coalesce(p_page,1));
 WITH selected_tarotist AS (
 SELECT id, public.tc_rendimiento_text(display_name) AS name
 FROM public.workers
 WHERE role::text='tarotista' AND id::text=p_filters->>'tarotista_id'
 ), base AS MATERIALIZED (
 SELECT r.* FROM public.rendimiento_llamadas r
 WHERE (coalesce(p_filters->>'from','')='' OR r.fecha_hora >= (nullif(p_filters->>'from','')||'T00:00:00Z')::timestamptz)
 AND (coalesce(p_filters->>'to','')='' OR r.fecha_hora < (nullif(p_filters->>'to','')||'T00:00:00Z')::timestamptz+interval '1 day')
 AND (coalesce(p_filters->>'cliente','')='' OR position(public.tc_rendimiento_text(p_filters->>'cliente') in public.tc_rendimiento_text(r.cliente_nombre))>0)
 AND (coalesce(p_filters->>'telefonista','')='' OR position(public.tc_rendimiento_text(p_filters->>'telefonista') in public.tc_rendimiento_text(r.telefonista_nombre))>0)
 AND (coalesce(p_filters->>'tarotista','')='' OR position(public.tc_rendimiento_text(p_filters->>'tarotista') in public.tc_rendimiento_text(concat_ws(' ',r.tarotista_nombre,r.tarotista_manual_call)))>0)
 AND (
   coalesce(p_filters->>'tarotista_id','')=''
   OR EXISTS (
     SELECT 1 FROM selected_tarotist t
     WHERE r.tarotista_worker_id=t.id::text
     OR (
       nullif(btrim(r.tarotista_worker_id),'') IS NULL
       AND t.name<>'' AND t.name IN (
         public.tc_rendimiento_text(r.tarotista_nombre),
         public.tc_rendimiento_text(r.tarotista_manual_call)
       )
     )
   )
 )
 AND (coalesce(p_filters->>'captado','')='' OR r.captado=(p_filters->>'captado')::boolean)
 AND (coalesce(p_filters->>'promo','')='' OR r.promo=(p_filters->>'promo')::boolean)
 AND (coalesce(p_filters->>'call','')='' OR r.llamada_call=(p_filters->>'call')::boolean)
 AND (coalesce(p_filters->>'importe','all')<>'positive' OR r.importe>0)
 AND (coalesce(p_filters->>'importe','all')<>'zero' OR coalesce(r.importe,0)=0)
 AND NOT EXISTS(SELECT 1 FROM public.crm_clientes c WHERE c.id::text=btrim(r.cliente_id) AND lower(coalesce(c.origen,'')) LIKE '%orion%')
 ), filtered AS MATERIALIZED (
 SELECT * FROM base WHERE
 (coalesce(p_filters->>'codigo','')='' OR position(public.tc_rendimiento_text(p_filters->>'codigo') in public.tc_rendimiento_text(concat_ws(' ',resumen_codigo,codigo_1,codigo_2,tipo_registro)))>0)
 AND (
   coalesce(p_filters->>'codigo_categoria','')=''
   OR public.tc_rendimiento_text(concat_ws(' ',resumen_codigo,codigo_1,codigo_2))
      ~ CASE p_filters->>'codigo_categoria'
          WHEN 'free' THEN '(^|[^[:alpha:]])free([^[:alpha:]]|$)'
          WHEN 'cliente' THEN '(^|[^[:alpha:]])cliente([^[:alpha:]]|$)'
          WHEN 'rueda' THEN '(^|[^[:alpha:]])rueda([^[:alpha:]]|$)'
          WHEN 'repite' THEN '(^|[^[:alpha:]])repite([^[:alpha:]]|$)'
        END
 )
 AND (coalesce(p_filters->>'metodo','')='' OR public.tc_rendimiento_text(forma_pago)=public.tc_rendimiento_text(p_filters->>'metodo'))
 ), stats AS (SELECT count(*) total,coalesce(sum(tiempo),0) minutes,coalesce(sum(importe),0) amount,count(*) FILTER(WHERE captado) captured FROM filtered),
 page_rows AS (SELECT * FROM filtered ORDER BY fecha_hora DESC,id DESC LIMIT p_size OFFSET (p_page-1)::bigint*p_size),
 checked AS (SELECT r.*,public.tc_rendimiento_edit_reason(r::public.rendimiento_llamadas,p_worker) edit_reason FROM page_rows r)
 SELECT jsonb_build_object(
 'data',coalesce((SELECT jsonb_agg(to_jsonb(r)||jsonb_build_object('can_edit',r.edit_reason IS NULL,'can_delete',
 (SELECT (role::text='admin' or public.tc_worker_has_admin_access(p_worker)) OR r.telefonista_worker_id=p_worker::text FROM public.workers WHERE id=p_worker)) ORDER BY r.fecha_hora DESC,r.id DESC) FROM checked r),'[]'::jsonb),
 'totals',jsonb_build_object('records',s.total,'minutes',round(s.minutes,2),'amount',round(s.amount,2),'captured',s.captured),
 'pagination',jsonb_build_object('page',p_page,'page_size',p_size,'total',s.total,'pages',greatest(1,ceil(s.total::numeric/p_size))),
 'tarotists',coalesce((
   SELECT jsonb_agg(
     jsonb_build_object('id',id,'name',btrim(display_name),'active',is_active IS DISTINCT FROM false)
     ORDER BY public.tc_rendimiento_text(display_name),id
   )
   FROM public.workers
   WHERE role::text='tarotista' AND nullif(btrim(display_name),'') IS NOT NULL
 ),'[]'::jsonb),
 'payment_methods',coalesce((SELECT jsonb_agg(jsonb_build_object('value',value,'label',label) ORDER BY label) FROM
 (SELECT public.tc_rendimiento_text(forma_pago) value,min(btrim(forma_pago)) label FROM base
 WHERE btrim(coalesce(forma_pago,''))<>'' GROUP BY public.tc_rendimiento_text(forma_pago)) m),'[]'::jsonb))
 INTO result FROM stats s;
 RETURN result;
END $function$;

REVOKE EXECUTE ON FUNCTION public.tc_rendimiento_list(uuid, jsonb, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tc_rendimiento_list(uuid, jsonb, integer, integer) TO service_role;
