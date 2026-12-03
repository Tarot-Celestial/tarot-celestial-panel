import { NextResponse } from "next/server";
import { getAdminClient, monthRange, workerFromRequest } from "@/lib/server/auth-worker";
import { normalizeMonthKey } from "@/lib/month-key";
import { WELLDONE_INCIDENT_REASONS, type WelldoneIncident } from "@/lib/welldone-incidents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const caseFields = "id,worker_name,reason,notes,call_reference,starts_at,ends_at,consultation_minutes,affected_minutes";
const pageSize = 250;
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function access(req: Request) {
  const worker = await workerFromRequest(req);
  if (!worker) return { response: json({ ok: false, error: "Inicia sesión de nuevo." }, 401) };
  if (!["central", "admin"].includes(worker.role)) {
    return { response: json({ ok: false, error: "Este apartado requiere acceso de Central o Administración." }, 403) };
  }
  return { worker, db: getAdminClient() };
}

function localDateTime(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1000) return false;
  const parsed = new Date(value + ":00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 16) === value;
}

async function listIncidents(db: ReturnType<typeof getAdminClient>, month: string) {
  const { start, endExclusive } = monthRange(month);
  const rows: WelldoneIncident[] = [];
  let previous: WelldoneIncident | undefined;
  while (true) {
    let query = db.from("welldone_incidents").select(caseFields)
      .gte("starts_at", start).lt("starts_at", endExclusive)
      .order("starts_at", { ascending: false }).order("id", { ascending: false }).limit(pageSize);
    if (previous) {
      query = query.or(`starts_at.lt.${previous.starts_at},and(starts_at.eq.${previous.starts_at},id.lt.${previous.id})`);
    }
    const result = await query.returns<WelldoneIncident[]>();
    if (result.error) throw result.error;
    rows.push(...result.data);
    if (result.data.length < pageSize) return rows;
    previous = result.data.at(-1);
  }
}

export async function GET(req: Request) {
  try {
    const gate = await access(req);
    if (gate.response) return gate.response;

    let month: string;
    try {
      month = normalizeMonthKey(new URL(req.url).searchParams.get("month"));
    } catch {
      return json({ ok: false, error: "Selecciona un mes válido." }, 400);
    }

    const [incidents, workers] = await Promise.all([
      listIncidents(gate.db, month),
      gate.db.from("workers").select("id,display_name").eq("role", "tarotista")
        .or("is_active.is.null,is_active.eq.true").order("display_name"),
    ]);
    if (workers.error) throw workers.error;
    return json({ ok: true, month, incidents, workers: workers.data });
  } catch (error) {
    console.error("[welldone-incidents:get]", error);
    return json({ ok: false, error: "No se pudieron cargar las incidencias de Welldone." }, 500);
  }
}

export async function POST(req: Request) {
  try {
    const gate = await access(req);
    if (gate.response) return gate.response;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ ok: false, error: "La incidencia no es válida." }, 400);
    }
    const { id, worker_id, reason, starts_at, ends_at, consultation_minutes, affected_minutes } = body;
    if (typeof id !== "string" || !uuidPattern.test(id) || typeof worker_id !== "string" || !uuidPattern.test(worker_id)) {
      return json({ ok: false, error: "Selecciona una tarotista válida." }, 400);
    }
    if (typeof reason !== "string" || !Object.hasOwn(WELLDONE_INCIDENT_REASONS, reason)) {
      return json({ ok: false, error: "Selecciona el motivo de la incidencia." }, 400);
    }
    if (!Number.isInteger(consultation_minutes) || !Number.isInteger(affected_minutes) ||
        affected_minutes < 0 || consultation_minutes < affected_minutes || consultation_minutes > 2147483647) {
      return json({ ok: false, error: "Los minutos deben ser enteros y los afectados no pueden superar los de la consulta." }, 400);
    }
    if (!localDateTime(starts_at) || !localDateTime(ends_at) ||
        ends_at < starts_at || (ends_at === starts_at && affected_minutes > 0)) {
      return json({ ok: false, error: "Indica un inicio y un fin válidos para la incidencia." }, 400);
    }
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";
    const call_reference = typeof body.call_reference === "string" ? body.call_reference.trim() : "";
    if (notes.length > 2000 || call_reference.length > 120 || (reason === "other" && !notes)) {
      return json({ ok: false, error: "Revisa la observación y la referencia. El motivo «Otro» requiere una observación." }, 400);
    }

    const target = await gate.db.from("workers").select("display_name").eq("id", worker_id)
      .eq("role", "tarotista").maybeSingle();
    if (target.error) throw target.error;
    if (!target.data) return json({ ok: false, error: "No se encontró la tarotista seleccionada." }, 404);

    const row = {
      id, worker_id, reason, starts_at, ends_at, consultation_minutes, affected_minutes, notes, call_reference,
      worker_name: target.data.display_name, reported_by: gate.worker.id,
    };
    const inserted = await gate.db.from("welldone_incidents")
      .upsert(row, { onConflict: "id", ignoreDuplicates: true }).select("id");
    if (inserted.error) throw inserted.error;
    if (inserted.data.length) return json({ ok: true }, 201);

    const saved = await gate.db.from("welldone_incidents").select(`${caseFields},worker_id,reported_by`)
      .eq("id", id).eq("reported_by", gate.worker.id).maybeSingle();
    if (saved.error) throw saved.error;
    const existing = saved.data;
    const sameIncident = existing && existing.worker_id === worker_id && existing.reason === reason &&
      existing.starts_at.slice(0, 16) === starts_at && existing.ends_at.slice(0, 16) === ends_at &&
      existing.consultation_minutes === consultation_minutes && existing.affected_minutes === affected_minutes &&
      existing.notes === notes && existing.call_reference === call_reference;
    if (sameIncident) return json({ ok: true });
    return json({ ok: false, error: "El intento anterior ya se guardó con otros datos. Actualiza el informe antes de registrar otro caso." }, 409);
  } catch (error) {
    console.error("[welldone-incidents:post]", error);
    return json({ ok: false, error: "No se pudo guardar la incidencia. Vuelve a intentarlo." }, 500);
  }
}
