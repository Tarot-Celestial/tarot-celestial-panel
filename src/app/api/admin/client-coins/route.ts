import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatReferralCode, parseReferralCode } from "@/lib/client-referrals";
import { isBlocked, listAllAuthUsers } from "@/lib/server/client-web-auth-directory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pageSize = 30;
const headers = { "Cache-Control": "private, no-store" };
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers });

export async function GET(req: Request) {
  try {
    const gate = await requireAdmin(req);
    if (!gate.ok) return reply({ ok: false, error: "Acceso reservado a administración." }, 403);

    const params = new URL(req.url).searchParams;
    const page = Number(params.get("page") ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || (page - 1) * pageSize > 2147483647 - pageSize) {
      return reply({ ok: false, error: "Página no válida." }, 400);
    }

    const search = (params.get("q") || "").trim().slice(0, 100);
    const referralNumber = parseReferralCode(search);
    let query = gate.admin.from("crm_clientes")
      .select("id,numero_cliente,nombre,apellido,puntos,auth_user_id,ultimo_acceso_at", { count: "exact" });
    if (referralNumber !== null) {
      query = query.eq("numero_cliente", referralNumber);
    } else {
      const tokens = search.replace(/[^\p{L}\p{N}\s@+.\-]/gu, " ").split(/\s+/).filter(Boolean).slice(0, 5);
      for (const token of tokens) {
        query = query.or(`nombre.ilike.%${token}%,apellido.ilike.%${token}%,telefono_normalizado.ilike.%${token}%,email.ilike.%${token}%`);
      }
    }

    const offset = (page - 1) * pageSize;
    const { data: clients, count, error } = await query
      .order("puntos", { ascending: false, nullsFirst: false }).order("id").range(offset, offset + pageSize - 1);
    if (error || count == null) throw error ?? new Error("Missing client count");

    const users = clients.some(client => client.auth_user_id) ? await listAllAuthUsers(gate.admin) : [];
    const usersById = new Map(users.map(user => [user.id, user]));
    const rows = clients.map(client => {
      const auth = usersById.get(client.auth_user_id) ?? null;
      const lastAccessAt = [client.ultimo_acceso_at, auth?.last_sign_in_at]
        .filter((date): date is string => Boolean(date))
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
      return {
        id: client.id,
        name: [client.nombre, client.apellido].filter(Boolean).join(" ").trim() || "Cliente sin nombre",
        code: formatReferralCode(client.numero_cliente),
        coins: client.puntos ?? 0,
        web: auth ? isBlocked(auth) ? "blocked" : "active" : "unlinked",
        last_access_at: lastAccessAt,
      };
    });

    return reply({ ok: true, clients: rows, page, total: count, pages: Math.max(1, Math.ceil(count / pageSize)) });
  } catch {
    return reply({ ok: false, error: "No se pudieron cargar los saldos de Coins. Vuelve a intentarlo." }, 503);
  }
}
