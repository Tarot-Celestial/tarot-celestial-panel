export type FavoriteTarotist = {
  id: string;
  tarotist_id: string | null;
  name: string;
  created_at?: string | null;
};

export type FavoriteTarotistOption = { id: string; name: string };
export const MAX_MANUAL_TAROTIST_NAME = 80;

export function normalizeManualTarotistName(value: unknown) {
  return typeof value === "string" ? value.normalize("NFC").trim().replace(/\s+/gu, " ") : "";
}
