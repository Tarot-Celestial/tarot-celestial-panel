import { NextResponse } from "next/server";
import { formatReferralCode } from "@/lib/client-referrals";
import { customerBenefitPolicy } from "@/lib/server/customer-benefits";
import { customerBenefitLabels } from "@/lib/customer-benefits";
import { loadCanonicalClientRank } from "@/lib/server/client-rank-effective";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Next 14.2.5 can still cache internal fetches in a force-dynamic GET handler.
// Every ficha read must reach Supabase, including after a call or a manual save.
export const revalidate = 0;
export const fetchCache = "force-no-store";

function getEnv(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

function adminClient() {
  return createClient(getEnv("NEXT_PUBLIC_SUPABASE_URL"), getEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });
}

async function uidFromBearer(req: Request) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const sb = createClient(getEnv("NEXT_PUBLIC_SUPABASE_URL"), getEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error) throw error;
  return data.user?.id || null;
}

async function workerFromReq(req: Request) {
  const uid = await uidFromBearer(req);
  if (!uid) return null;
  const admin = adminClient();
  const { data, error } = await admin.from("workers").select("id, role").eq("user_id", uid).maybeSingle();
  if (error) throw error;
  return data || null;
}

function mapEtiquetasFromRelations(cliente: any) {
  const rels = Array.isArray(cliente?.crm_cliente_etiquetas) ? cliente.crm_cliente_etiquetas : [];
  const etiquetas = rels
    .map((rel: any) => {
      const et = rel?.crm_etiquetas;
      if (!et) return null;
      if (typeof et === "string") return et;
      return et.nombre || null;
    })
    .filter(Boolean);
  return Array.from(new Set(etiquetas));
}

export async function GET(req: Request) {
  try {
    const worker = await workerFromReq(req);
    if (!worker) return NextResponse.json({ ok: false, error: "NO_AUTH" }, { status: 401 });
    if (!["admin", "central"].includes(String(worker.role || ""))) {
      return NextResponse.json({ ok: false, error: "FORBIDDEN" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get("id") || "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "FALTA_ID_CLIENTE" }, { status: 400 });

    const admin = adminClient();
    const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const [{ data, error }, { error: rendimientoErr }] = await Promise.all([
      admin
        .from("crm_clientes")
        .select(`
          *,
          crm_cliente_etiquetas (
            crm_etiquetas (
              id,
              nombre
            )
          )
        `)
        .eq("id", id)
        .maybeSingle(),
      admin.from("rendimiento_llamadas").select("id").eq("cliente_id", id).limit(1),
    ]);

    if (error) throw error;
    if (rendimientoErr) throw rendimientoErr;
    if (!data) return NextResponse.json({ ok: false, error: "CLIENTE_NO_ENCONTRADO" }, { status: 404 });

    const [effectiveRank, passResult, policy] = await Promise.all([
      loadCanonicalClientRank(admin, id),
      admin.rpc("crm_free_pass_status", { p_cliente_id: id }),
      customerBenefitPolicy(admin),
    ]);

    const cliente = {
      ...data,
      codigo_referido: formatReferralCode(data.numero_cliente),
      free_passes: passResult.error ? null : passResult.data,
      benefit_labels: policy?.activated_at ? customerBenefitLabels(policy, effectiveRank.effective) : null,
      benefit_policy_version: policy?.version || null,
      etiquetas: mapEtiquetasFromRelations(data),
      rango_automatico: effectiveRank.automatic,
      rango_efectivo: effectiveRank.effective,
      rango_intervencion: effectiveRank.override,
      rango_actual: effectiveRank.effective,
      rango_gasto_mes_anterior: effectiveRank.total,
      rango_compras_mes_anterior: effectiveRank.compras,
      rango_actual_desde: sinceIso.slice(0, 10),
      rango_actual_hasta: new Date().toISOString().slice(0, 10),
    };

    return NextResponse.json({ ok: true, cliente, window_days: 30 }, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "ERR" }, { status: 500 });
  }
}
