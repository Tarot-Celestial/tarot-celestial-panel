export type PurchaseRaffleWindow = {
  purchase_starts_at: string | null;
  purchase_ends_at: string | null;
  purchase_activated_at: string | null;
  purchase_tickets: [number, number, number];
};

export type PurchaseRaffleCampaign = PurchaseRaffleWindow & { id: string; title: string };

export const PURCHASE_RAFFLE_MIN_EUR = 1;

export const PURCHASE_RAFFLE_LEVELS = [
  { level: 1, range: `${PURCHASE_RAFFLE_MIN_EUR} € a 28,99 €` },
  { level: 2, range: "29 € a 48,99 €" },
  { level: 3, range: "49 € a 99 €" },
] as const;

export function purchaseRafflePhase(window: PurchaseRaffleWindow, now: number) {
  if (!window.purchase_activated_at) return window.purchase_starts_at ? "configured" : "draft";
  if (now >= Date.parse(window.purchase_ends_at || "")) return "ended";
  if (now < Date.parse(window.purchase_starts_at || "")) return "scheduled";
  return "active";
}

export function formatRaffleNumber(number: number) {
  return String(number).padStart(3, "0");
}

export function raffleTimeLeft(endsAt: string, now: number) {
  const seconds = Math.max(0, Math.ceil((Date.parse(endsAt) - now) / 1000));
  const days = Math.floor(seconds / 86400);
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map(unit => String(unit).padStart(2, "0")).join(":");
  return days ? `${days} d · ${clock}` : clock;
}

const madridDateTime = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function madridRaffleDate(value: string) {
  return madridDateTime.format(new Date(value));
}

export function madridRaffleInput(value: string | null) {
  if (!value) return "";
  const parts = Object.fromEntries(madridDateTime.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
