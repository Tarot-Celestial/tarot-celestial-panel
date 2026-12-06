import { NextResponse } from "next/server";
import { clientFromRequest } from "@/lib/server/auth-cliente";
import { purchaseRafflePhase, type PurchaseRaffleCampaign } from "@/lib/purchase-raffle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  try {
    const gate = await clientFromRequest(req);
    if (!gate.uid || !gate.admin) {
      console.warn("[cliente:raffle:auth] sesión ausente o vencida", {
        hasUid: Boolean(gate.uid),
        hasAdmin: Boolean(gate.admin),
      });
      return NextResponse.json({ ok: false, error: "SESSION_EXPIRED" }, { status: 401 });
    }
    if (!gate.cliente?.id) {
      console.warn("[cliente:raffle:auth] cuenta sin ficha CRM vinculada", { uid: gate.uid });
      return NextResponse.json({ ok: false, error: "CLIENT_NOT_LINKED" }, { status: 403 });
    }

    const raffle = await gate.admin
      .from("raffles")
      .select("id,title,status,created_at,updated_at,purchase_starts_at,purchase_ends_at,purchase_activated_at,purchase_tickets")
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (raffle.error) throw raffle.error;
    const now = Date.now();
    const row = raffle.data;
    const campaign = row?.purchase_activated_at ? {
      id: row.id, title: row.title, purchase_starts_at: row.purchase_starts_at, purchase_ends_at: row.purchase_ends_at,
      purchase_activated_at: row.purchase_activated_at, purchase_tickets: row.purchase_tickets,
    } as PurchaseRaffleCampaign : null;
    if (new URL(req.url).searchParams.get("campaign") === "1") {
      return NextResponse.json({ ok: true, campaign, server_now: now }, { headers: noStore });
    }
    if (!row) return NextResponse.json({
      ok: true, client_id: gate.cliente.id, raffle: null, campaign: null, numbers: [], server_now: now,
    }, { headers: noStore });

    if (!row.purchase_starts_at || (campaign && purchaseRafflePhase(campaign, now) === "active")) {
      const assignment = await gate.admin.rpc("tc_assign_rank_raffle", { p_cliente_id: gate.cliente.id });
      if (assignment.error && !["42883", "PGRST202"].includes(assignment.error.code)) throw assignment.error;
    }
    const numbers: { id: string; number: number; assigned_at: string }[] = [];
    for (let from = 0; from < 10000; from += 1000) {
      const entries = await gate.admin.from("raffle_entries")
        .select("id,raffle_number,assigned_at")
        .eq("raffle_id", row.id).eq("client_id", gate.cliente.id)
        .order("raffle_number", { ascending: true }).range(from, from + 999);
      if (entries.error) throw entries.error;
      for (const entry of entries.data || []) {
        numbers.push({ id: entry.id, number: entry.raffle_number, assigned_at: entry.assigned_at });
      }
      if ((entries.data || []).length < 1000) break;
    }
    return NextResponse.json({
      ok: true,
      client_id: gate.cliente.id,
      raffle: { id: row.id, title: row.title, status: row.status, created_at: row.created_at, updated_at: row.updated_at },
      campaign, numbers, server_now: now,
    }, { headers: noStore });
  } catch (error: any) {
    console.error("[cliente:raffle:get]", error);
    return NextResponse.json({ ok: false, error: error?.message || "ERR_CLIENT_RAFFLE" }, { status: 500 });
  }
}
