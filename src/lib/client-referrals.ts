export const REFERRALS_CHANGED = "tc-client-referrals-changed";

const MAX_CLIENT_NUMBER = 2_147_483_647;

export function parseReferralCode(value: string): number | null {
  const match = /^cliente\s*([0-9]{1,10})$/i.exec(value.trim());
  if (!match) return null;
  const number = Number(match[1]);
  return number > 0 && number <= MAX_CLIENT_NUMBER ? number : null;
}

export function formatReferralCode(value: unknown): string | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_CLIENT_NUMBER
    ? `cliente${value}`
    : null;
}
export type ReferralRewardType = "free_minutes" | "normal_minutes" | "coins" | "oracle" | "roulette" | "rank";
export type ReferralRewardItem = {
  reward_type: ReferralRewardType;
  amount: number;
  roulette_level: number | null;
  rank_key: "oro" | "diamante" | null;
  rank_days: number | null;
};
type ReferralRewardContents = ReferralRewardItem & { reward_items?: ReferralRewardItem[] | null };
export type ReferralReward = ReferralRewardContents & {
  id: string; title: string; referrals_required: number; enabled: boolean; version: number;
  claimable?: boolean; unavailable_reason?: string | null;
};
export type ReferralSummary = { total: number; available: number; claimed: number; pending: number; oracle_credits?: number };
export type ReferralRecord = { id: string; referred_id?: string; name: string; status: "available" | "claimed" | "pending"; created_at: string; claimed_at: string | null; reward_title: string | null; paid_total?: number; reward_referrals_required?: number | null };
export type ReferralClaim = { id: string; reward_title: string; reward_description: string; created_at: string };
export type ReferralState = { summary: ReferralSummary; rewards: ReferralReward[]; referrals: ReferralRecord[]; claims: ReferralClaim[]; qualification: "purchases_over_10"; claim_mode: "consume" };
export type ReferralSnapshot = ReferralState & { codigo_referido: string | null };

export function referralRewardItems(reward: ReferralRewardContents): ReferralRewardItem[] {
  return reward.reward_items ?? [reward];
}

export function referralRewardItemLabel(reward: ReferralRewardItem): string {
  switch (reward.reward_type) {
    case "free_minutes": return "minutos FREE";
    case "normal_minutes": return "minutos normales";
    case "coins": return "Coins";
    case "oracle": return `tirada${reward.amount === 1 ? "" : "s"} de Oráculo`;
    case "roulette": return `giro${reward.amount === 1 ? "" : "s"} · ${reward.roulette_level === 4 ? "Especial" : reward.roulette_level === 5 ? "Diamante" : `Nivel ${reward.roulette_level}`}`;
    case "rank": return `Rango ${reward.rank_key === "oro" ? "Oro" : "Diamante"} durante ${reward.rank_days} días`;
  }
}

export function referralRewardItemDescription(reward: ReferralRewardItem): string {
  const label = referralRewardItemLabel(reward);
  if (reward.reward_type === "rank") return label;
  return `${Number(reward.amount).toLocaleString("es-ES")} ${label}`;
}
export function referralRewardDescription(reward: ReferralRewardContents): string {
  return referralRewardItems(reward).map(referralRewardItemDescription).join(" + ");
}
export const referralRewardLabel = referralRewardDescription;
export class ReferralInputError extends Error {}
export const isReferralUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function requireReferralUuid(value: unknown): string {
  if (!isReferralUuid(value)) throw new ReferralInputError("La referencia no es válida. Actualiza e inténtalo de nuevo.");
  return value.toLowerCase();
}
function positiveInteger(value: unknown, max: number, message: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) throw new ReferralInputError(message);
  return value;
}
const types: ReferralRewardType[] = ["free_minutes", "normal_minutes", "coins", "oracle", "roulette", "rank"];
function parseReferralItem(value: unknown): ReferralRewardItem {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReferralInputError("Revisa los datos de cada beneficio.");
  const r = value as Record<string, unknown>;
  if (!types.includes(r.reward_type as ReferralRewardType)) throw new ReferralInputError("Selecciona un tipo de premio válido.");
  const type = r.reward_type as ReferralRewardType;
  const amount = type === "rank" ? 1 : positiveInteger(r.amount, type === "coins" ? 1_000_000 : type === "free_minutes" || type === "normal_minutes" ? 10_000 : 100, "La cantidad debe ser un entero positivo dentro del límite indicado.");
  const rouletteLevel = type === "roulette" ? positiveInteger(r.roulette_level, 5, "Selecciona una ruleta de nivel 1 a 5.") : null;
  const rankKey = type === "rank" ? r.rank_key : null;
  if (type === "rank" && rankKey !== "oro" && rankKey !== "diamante") throw new ReferralInputError("Selecciona el rango Oro o Diamante.");
  const rankDays = type === "rank" ? positiveInteger(r.rank_days, 365, "Indica una duración de 1 a 365 días.") : null;
  return { reward_type: type, amount, roulette_level: rouletteLevel, rank_key: rankKey as ReferralRewardItem["rank_key"], rank_days: rankDays };
}

export function parseReferralReward(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReferralInputError("Revisa los datos del premio.");
  const r = value as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!title || title.length > 100) throw new ReferralInputError("Escribe un título de hasta 100 caracteres.");
  if (typeof r.enabled !== "boolean") throw new ReferralInputError("Indica si el premio está activo.");
  const cost = positiveInteger(r.referrals_required, 1000, "Indica entre 1 y 1.000 referidos necesarios.");
  const common = { title, referrals_required: cost, enabled: r.enabled };
  if (!("reward_items" in r)) return { ...common, ...parseReferralItem(r) };
  if (!Array.isArray(r.reward_items) || !r.reward_items.length || r.reward_items.length > 10) {
    throw new ReferralInputError("Añade entre 1 y 10 beneficios al premio.");
  }
  const items = r.reward_items.map(parseReferralItem);
  const seen = new Set<string>();
  for (const item of items) {
    const key = item.reward_type === "roulette" ? `roulette-${item.roulette_level}` : item.reward_type;
    if (seen.has(key)) throw new ReferralInputError(item.reward_type === "rank" ? "Elige un solo rango temporal para este premio." : "Este beneficio ya figura en el premio. Modifica su cantidad en la fila existente.");
    seen.add(key);
  }
  return { ...common, ...items[0], reward_items: items };
}
