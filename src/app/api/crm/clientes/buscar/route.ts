import { NextResponse } from "next/server";
import { formatReferralCode, parseReferralCode } from "@/lib/client-referrals";
import { calcClientRank, loadRolling30ClientTotals } from "@/lib/server/client-ranks";
import { normalizeClientRank } from "@/lib/server/client-rank-effective";
import { centralWorkspaceIdentity, centralWorkspaceAccessFailure } from "@/lib/server/central-workspace-access";
import { CRM_LIST_FIELDS, CrmPriorityError, loadPriorityClientPage } from "@/lib/server/crm-client-priority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0" } });
}

function normalizePhoneDigits(phone: string) {
  return phone.replace(/\D/g, "");
}

function normalizeSpanishPhone(phone: string) {
  const digits = normalizePhoneDigits(phone || "");
  if (!digits) return "";
  if (digits.startsWith("0034")) return digits.slice(4);
  if (digits.startsWith("34") && digits.length > 9) return digits.slice(2);
  return digits;
}

function clientWebMeta(cliente: any) {
  const onboardingDone = Boolean(cliente?.onboarding_completado);
  const accessCount = Math.max(0, Number(cliente?.total_accesos || 0));
  const lastAccessAt = cliente?.ultimo_acceso_at || null;
  const lastActivityAt = cliente?.ultima_actividad_at || null;
  const registered = Boolean(onboardingDone || accessCount > 0 || lastAccessAt || lastActivityAt);
  return { registered, onboardingDone };
}

export async function GET(req: Request) {
  try {
    const { db: admin } = await centralWorkspaceIdentity(req);

    const { searchParams } = new URL(req.url);
    const referralCode = searchParams.get("codigo_referido")?.trim() || "";
    const referralNumber = referralCode ? parseReferralCode(referralCode) : null;
    if (referralCode && referralNumber === null) {
      return json({ ok: false, error: "Escribe un código como cliente789." }, 400);
    }

    // An exact referral code searches the whole staff directory for this brand.
    const directoryFilter = (key: string) => referralNumber === null ? searchParams.get(key)?.trim() || "" : "";
    const q = directoryFilter("q");
    const telefonoDigits = normalizeSpanishPhone(directoryFilter("telefono"));
    const pais = directoryFilter("pais");
    const etiqueta = (directoryFilter("etiqueta") || directoryFilter("tag")).toLowerCase();
    const rango = directoryFilter("rango").toLowerCase();
    const webFilter = (directoryFilter("web_filter") || "todos").toLowerCase();

    const pageSize = 120;
    const cursor = directoryFilter("cursor");
    if (cursor && (etiqueta ? !cursor.startsWith("cp1.") : !UUID.test(cursor))) {
      return json({ ok: false, error: "PAGINA_INVALIDA" }, 400);
    }
    let etiquetaIdsFiltro: string[] | null = null;

    if (etiqueta) {
      const { data: etiquetasData, error: tagsErr } = await admin.from("crm_etiquetas").select("id").ilike("nombre", etiqueta);
      if (tagsErr) throw tagsErr;
      const idsEtiqueta = (etiquetasData || []).map((e: any) => String(e.id));
      if (!idsEtiqueta.length) return json({ ok: true, clientes: [], has_more: false, next_cursor: null, scanned_count: 0 });
      etiquetaIdsFiltro = idsEtiqueta;
    }

    const searchQ = q.replace(/[%]/g, " ").replace(/,/g, " ").trim();
    const qDigits = normalizeSpanishPhone(searchQ);
    const qParts = searchQ.split(" ").filter(Boolean);
    let phoneCandidates: string[] = [];
    if (qDigits || telefonoDigits) {
      const phoneSearch = telefonoDigits || qDigits;
      phoneCandidates = Array.from(
        new Set(
          [
            phoneSearch,
            phoneSearch.replace(/^34/, ""),
            `34${phoneSearch.replace(/^34/, "")}`,
            `0034${phoneSearch.replace(/^34/, "")}`,
          ].filter(Boolean)
        )
      );
    }

    let clientes: any[];
    let pagination: { has_more: boolean; next_cursor: string | null; scanned_count: number; sort_order?: string; sort_as_of?: string };
    if (etiquetaIdsFiltro) {
      const page = await loadPriorityClientPage(admin, {
        tagIds: etiquetaIdsFiltro, search: searchQ, phoneCandidates, country: pais, webFilter, rank: rango,
      }, cursor, pageSize);
      ({ clientes, ...pagination } = page);
    } else {
      // The unfiltered directory retains its immutable UUID pagination.
      let query = admin.from("crm_clientes").select(CRM_LIST_FIELDS)
        .order("id", { ascending: true }).range(0, pageSize);
      if (cursor) query = query.gt("id", cursor);
      if (referralNumber !== null) {
        query = query.eq("numero_cliente", referralNumber);
      } else if (phoneCandidates.length) {
        query = query.or(phoneCandidates.flatMap(candidate => [
          `telefono_normalizado.eq.${candidate}`, `telefono.eq.${candidate}`,
        ]).join(","));
      } else if (searchQ) {
        const orParts: string[] = [
          `nombre.ilike.%${searchQ}%`, `apellido.ilike.%${searchQ}%`, `email.ilike.%${searchQ}%`,
        ];
        if (qParts.length >= 2) {
          const first = qParts[0];
          const second = qParts.slice(1).join(" ");
          orParts.push(`and(nombre.ilike.%${first}%,apellido.ilike.%${second}%)`);
          orParts.push(`and(nombre.ilike.%${second}%,apellido.ilike.%${first}%)`);
        }
        query = query.or(orParts.join(","));
      }
      if (pais) query = query.ilike("pais", `%${pais}%`);

      const { data, error } = await query;
      if (error) throw error;
      const hasMore = (data || []).length > pageSize;
      clientes = (data || []).slice(0, pageSize);
      pagination = {
        has_more: hasMore,
        next_cursor: hasMore ? String(clientes[pageSize - 1].id) : null,
        scanned_count: clientes.length,
      };
    }

    clientes = clientes.filter((c: any) => !String(c?.origen || "").toLowerCase().includes("orion"));

    const ids = clientes.map((c: any) => String(c.id)).filter(Boolean);
    if (!ids.length) return json({ ok: true, clientes: [], ...pagination });

    const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const [{ data: rels }, { data: etiquetasData }] = await Promise.all([
      admin.from("crm_cliente_etiquetas").select("cliente_id, etiqueta_id").in("cliente_id", ids),
      admin.from("crm_etiquetas").select("id, nombre"),
    ]);

    const etiquetaMap = new Map((etiquetasData || []).map((e: any) => [String(e.id), e.nombre]));
    const byCliente = new Map<string, string[]>();
    for (const r of rels || []) {
      const cid = String(r.cliente_id || "");
      const nombre = etiquetaMap.get(String(r.etiqueta_id || ""));
      if (!cid || !nombre) continue;
      const arr = byCliente.get(cid) || [];
      arr.push(nombre);
      byCliente.set(cid, Array.from(new Set(arr)));
    }

    const nowIso = new Date().toISOString();
    const [totals, overridesResult] = await Promise.all([
      loadRolling30ClientTotals(admin, clientes, sinceIso, nowIso),
      admin
        .from("client_rank_overrides")
        .select("id,client_id,assigned_rank,intervention_type,starts_at,ends_at,reason,notes,created_at")
        .in("client_id", ids)
        .eq("active", true)
        .lte("starts_at", nowIso)
        .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
        .order("created_at", { ascending: false }),
    ]);

    if (overridesResult.error && overridesResult.error.code !== "42P01") throw overridesResult.error;

    // Una sola consulta para todos los resultados: evita N+1 y mantiene el mismo
    // criterio de vigencia utilizado por loadEffectiveClientRank().
    const overrideByClient = new Map<string, any>();
    for (const item of overridesResult.data || []) {
      const clientId = String(item?.client_id || "");
      const assignedRank = normalizeClientRank(item?.assigned_rank);
      if (!clientId || !assignedRank || overrideByClient.has(clientId)) continue;
      overrideByClient.set(clientId, { ...item, assigned_rank: assignedRank });
    }

    clientes = clientes
      .map((c: any) => {
        const clientId = String(c.id);
        const rankInfo = totals.get(clientId) || { total: 0, compras: 0 };
        const automaticRank = normalizeClientRank(calcClientRank(rankInfo.total));
        const override = overrideByClient.get(clientId) || null;
        const effectiveRank = override?.assigned_rank || automaticRank;
        return {
          ...c,
          codigo_referido: formatReferralCode(c.numero_cliente),
          etiquetas: byCliente.get(clientId) || [],
          // Compatibilidad: los listados existentes leen rango_actual.
          rango_actual: effectiveRank,
          rango_automatico: automaticRank,
          rango_efectivo: effectiveRank,
          has_manual_override: Boolean(override),
          override_type: override?.intervention_type || null,
          override_starts_at: override?.starts_at || null,
          override_expires_at: override?.ends_at || null,
          override_reason: override?.reason || null,
          rango_gasto_mes_anterior: Number(rankInfo.total.toFixed(2)),
          rango_compras_mes_anterior: rankInfo.compras,
          rango_actual_desde: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
          rango_actual_hasta: new Date().toISOString().slice(0, 10),
        };
      })
      .filter((c: any) => {
        if (rango && ["bronce", "plata", "oro", "diamante"].includes(rango) && c.rango_efectivo !== rango) return false;
        const web = clientWebMeta(c);
        if (webFilter === "registrados") return web.registered;
        if (webFilter === "no_registrados") return !web.registered;
        if (webFilter === "onboarding_pendiente") return web.registered && !web.onboardingDone;
        return true;
      });

    return json({ ok: true, clientes, ...pagination });
  } catch (e: any) {
    const accessFailure = centralWorkspaceAccessFailure(e);
    if (accessFailure) return accessFailure;
    if (e instanceof CrmPriorityError) return json({ ok: false, error: e.message }, e.status);
    return json({ ok: false, error: e?.message || "ERR" }, 500);
  }
}
