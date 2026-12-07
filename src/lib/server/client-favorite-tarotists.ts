import type { SupabaseClient } from "@supabase/supabase-js";
import type { FavoriteTarotist } from "@/lib/client-favorite-tarotists";

export async function listFavoriteTarotists(db: SupabaseClient, clientId: string): Promise<FavoriteTarotist[]> {
  const { data, error } = await db
    .from("client_favorite_tarotists")
    .select("id, tarotist_worker_id, manual_name, created_at, tarotist:workers!tarotist_worker_id(display_name)")
    .eq("client_id", clientId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;

  const rows = data as unknown as {
    id: string;
    tarotist_worker_id: string | null;
    manual_name: string | null;
    created_at: string;
    tarotist: { display_name: string | null } | null;
  }[];
  return rows.map(({ id, tarotist_worker_id, manual_name, created_at, tarotist }) => ({
    id,
    tarotist_id: tarotist_worker_id,
    name: manual_name || tarotist?.display_name || "Tarotista",
    created_at,
  }));
}
