import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getBearerToken } from "@/lib/server/auth-fast";
import { listFavoriteTarotists } from "@/lib/server/client-favorite-tarotists";
import { MAX_MANUAL_TAROTIST_NAME, normalizeManualTarotistName } from "@/lib/client-favorite-tarotists";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanId = (value: unknown) => typeof value === "string" ? value.trim() : "";
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

async function authenticatedWorker(req: Request) {
  const token = getBearerToken(req);
  if (!token) return null;
  const db = supabaseAdmin();
  const { data, error } = await db.auth.getUser(token);
  if (error && (error.name === "AuthRetryableFetchError" || (error.status || 0) >= 500)) throw error;
  if (error || !data.user?.id) return null;

  const worker = await db.from("workers").select("id")
    .eq("user_id", data.user.id).eq("is_active", true).in("role", ["central", "admin"])
    .order("role", { ascending: false }).limit(1).maybeSingle();
  if (worker.error) throw worker.error;
  return worker.data ? { db, workerId: worker.data.id as string } : null;
}

export async function GET(req: Request) {
  try {
    const actor = await authenticatedWorker(req);
    if (!actor) return fail("NO_AUTH", 401);
    const clientId = cleanId(new URL(req.url).searchParams.get("client_id"));
    if (!uuid.test(clientId)) return fail("INVALID_CLIENT", 400);

    const [client, team, favorites] = await Promise.all([
      actor.db.from("crm_clientes").select("id").eq("id", clientId).maybeSingle(),
      actor.db.from("workers").select("id, display_name").eq("role", "tarotista").eq("is_active", true)
        .order("display_name", { ascending: true }),
      listFavoriteTarotists(actor.db, clientId),
    ]);
    if (client.error) throw client.error;
    if (!client.data) return fail("CLIENT_NOT_FOUND", 404);
    if (team.error) throw team.error;
    const available_tarotists = (team.data || []).map(worker => ({ id: worker.id, name: worker.display_name || "Tarotista" }));
    return NextResponse.json({ ok: true, favorites, available_tarotists }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return fail("ERR_LOAD_FAVORITES", 500);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await authenticatedWorker(req);
    if (!actor) return fail("NO_AUTH", 401);
    const { db, workerId } = actor;
    const body = await req.json().catch(() => ({}));
    const clientId = cleanId(body?.client_id);
    const tarotistId = cleanId(body?.tarotist_id);
    const manualName = normalizeManualTarotistName(body?.manual_name);
    if (!uuid.test(clientId) || Boolean(tarotistId) === Boolean(manualName)) {
      return fail("CLIENT_AND_TAROTIST_REQUIRED", 400);
    }
    if (manualName && (Array.from(manualName).length > MAX_MANUAL_TAROTIST_NAME || !/\p{L}/u.test(manualName) || /[\u0000-\u001f\u007f]/.test(manualName))) {
      return fail("INVALID_MANUAL_NAME", 400);
    }

    let name = manualName;
    if (tarotistId) {
      if (!uuid.test(tarotistId)) return fail("INVALID_TAROTIST", 400);
      const { data, error } = await db.from("workers").select("display_name")
        .eq("id", tarotistId).eq("role", "tarotista").eq("is_active", true).maybeSingle();
      if (error) throw error;
      if (!data) return fail("INVALID_TAROTIST", 400);
      name = data.display_name || "Tarotista";
    }

    const { data: client, error: clientError } = await db.from("crm_clientes").select("id").eq("id", clientId).maybeSingle();
    if (clientError) throw clientError;
    if (!client) return fail("CLIENT_NOT_FOUND", 404);
    const { data, error } = await db.from("client_favorite_tarotists").insert({
      client_id: clientId,
      tarotist_worker_id: tarotistId || null,
      manual_name: manualName || null,
      created_by_worker_id: workerId,
    }).select("id, created_at").single();
    if (error?.code === "23505") return fail("ALREADY_FAVORITE", 409);
    if (error) throw error;

    return NextResponse.json({ ok: true, favorite: { ...data, name, tarotist_id: tarotistId || null } });
  } catch {
    return fail("ERR_ADD_FAVORITE", 500);
  }
}

export async function DELETE(req: Request) {
  try {
    const actor = await authenticatedWorker(req);
    if (!actor) return fail("NO_AUTH", 401);
    const body = await req.json().catch(() => ({}));
    const clientId = cleanId(body?.client_id);
    const favoriteId = cleanId(body?.favorite_id);
    const tarotistId = cleanId(body?.tarotist_id);
    if (!uuid.test(clientId) || !uuid.test(favoriteId || tarotistId) || (favoriteId && tarotistId)) {
      return fail("CLIENT_AND_TAROTIST_REQUIRED", 400);
    }
    const { error } = await actor.db.from("client_favorite_tarotists").delete()
      .eq("client_id", clientId).eq(favoriteId ? "id" : "tarotist_worker_id", favoriteId || tarotistId);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch {
    return fail("ERR_REMOVE_FAVORITE", 500);
  }
}
