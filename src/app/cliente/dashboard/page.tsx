"use client";
import HomeObservatory from "@/components/cliente/HomeObservatory";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Crown,
  Gift,
  ShieldAlert,
  Sparkles,
  Star,
  WandSparkles,
  ShoppingBag,
  ChevronRight,
  LockKeyhole,
  Coins,
  Medal,
  CheckCircle2,
  Clock3,
} from "lucide-react";
import ClienteLayout from "@/components/cliente/ClienteLayout";
import OnboardingModal from "@/components/cliente/OnboardingModal";
import CanjePuntos from "@/components/cliente/CanjePuntos";
import BonusBienvenidaModal from "@/components/cliente/BonusBienvenidaModal";
import { supabaseClienteBrowser } from "@/lib/supabase-browser";
import { clientLoginHref } from "@/lib/client-entry";
import { useRouletteSignal } from "@/hooks/useRouletteSignal";
import { useClientRewards } from "@/hooks/useClientRewards";
import RouletteBenefit from "@/components/cliente/RouletteBenefit";
import RankDailyBonus from "@/components/cliente/RankDailyBonus";
import PurchaseRaffleAnnouncement from "@/components/cliente/PurchaseRaffleCampaign";
import type { RouletteLevel, RouletteSummary } from "@/lib/ruleta";
import { REFERRALS_CHANGED } from "@/lib/client-referrals";
import { announceLeoCelestial } from "@/lib/leo-celestial-events";
import rewardStyles from "./reward.module.css";

const sb = supabaseClienteBrowser();

type Cliente = {
  id: string;
  nombre?: string | null;
  apellido?: string | null;
  email?: string | null;
  telefono?: string | null;
  telefono_normalizado?: string | null;
  fecha_nacimiento?: string | null;
  rango_actual?: string | null;
  rango_gasto_mes_anterior?: number | null;
  rango_compras_mes_anterior?: number | null;
  rango_automatico?: string | null;
  rango_es_temporal?: boolean | null;
  rango_override_tipo?: string | null;
  rango_override_fin?: string | null;
  puntos?: number | null;
  minutos_free_pendientes?: number | null;
  minutos_normales_pendientes?: number | null;
  minutos_totales?: number | null;
  onboarding_completado?: boolean | null;
};

type RankInfo = {
  key?: string;
  label: string;
  benefits: string[];
  nextRank?: string | null;
  nextLabel?: string | null;
  nextTarget?: number | null;
  nextBenefits?: string[];
  automatic_rank?: string | null;
  effective_rank?: string | null;
  has_override?: boolean;
  override_type?: string | null;
  override_ends_at?: string | null;
};

type RankProgress = {
  current_label: string;
  next_label?: string | null;
  next_target?: number | null;
  progress_percent: number;
  remaining_to_next?: number;
  status_text?: string;
  monthly_requirement_text?: string;
};

type ClienteNotif = {
  id: string;
  titulo?: string | null;
  mensaje?: string | null;
  tipo?: string | null;
  leida?: boolean | null;
  created_at?: string | null;
};

type RankPackBenefit = { enabled?: boolean; coins?: number; oracle_credits?: number; roulette_level_1_spins?: number; roulette_level_2_spins?: number; roulette_level_3_spins?: number; roulette_special_spins?: number };

type ClientePack = {
  id: string;
  nombre: string;
  descripcion: string;
  priceUsd: number;
  totalMinutes: number;
  bonusMinutes: number;
  rouletteLevel: RouletteLevel;
  rouletteSpins: number;
  rewardCoins?: number;
  oracleCredits?: number;
  highlight?: boolean;
  packageLevel?: 1 | 2 | 3 | null;
  rankBenefits?: RankPackBenefit | null;
};

type OraclePack = {
  id: string;
  nombre: string;
  descripcion: string;
  priceEur: number;
  credits: number;
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

function getRankBadge(rango: string | null | undefined) {
  const key = String(rango || "bronce").toLowerCase();
  if (key === "diamante") return { label: "Diamante", key: "diamond" };
  if (key === "oro") return { label: "Oro", key: "gold" };
  if (key === "plata") return { label: "Plata", key: "silver" };
  return { label: "Bronce", key: "bronze" };
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

function rankPackBenefitSummary(value: RankPackBenefit) {
  const parts = [
    Number(value.coins || 0) > 0 ? `+${Number(value.coins).toLocaleString("es-ES")} Coins` : null,
    Number(value.oracle_credits || 0) > 0 ? `+${Number(value.oracle_credits)} Oráculo` : null,
    Number(value.roulette_level_1_spins || 0) > 0 ? `+${Number(value.roulette_level_1_spins)} giro N1` : null,
    Number(value.roulette_level_2_spins || 0) > 0 ? `+${Number(value.roulette_level_2_spins)} giro N2` : null,
    Number(value.roulette_level_3_spins || 0) > 0 ? `+${Number(value.roulette_level_3_spins)} giro N3` : null,
    Number(value.roulette_special_spins || 0) > 0 ? `+${Number(value.roulette_special_spins)} giro Especial` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Sin beneficio adicional";
}

export default function ClienteDashboardPage() {
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const { rewards: recompensas, error: catalogError, refresh: refreshRewards } = useClientRewards();
  const [rankInfo, setRankInfo] = useState<RankInfo | null>(null);
  const [rankProgress, setRankProgress] = useState<RankProgress | null>(null);
  const [notificaciones, setNotificaciones] = useState<ClienteNotif[]>([]);
  const [packs, setPacks] = useState<ClientePack[]>([]);
  const [paymentProvider, setPaymentProvider] = useState<"stripe" | "redsys">("stripe");
  const [oraclePacks, setOraclePacks] = useState<OraclePack[]>([]);
  const [oracleCredits, setOracleCredits] = useState(0);
  const [rouletteSpins, setRouletteSpins] = useState<number | null>(null);
  const [rouletteSummary, setRouletteSummary] = useState<RouletteSummary | null>(null);
  const [rewardHighlight, setRewardHighlight] = useState("");
  const [oracleFreeAvailable, setOracleFreeAvailable] = useState(false);
  const [oracleNextFreeAt, setOracleNextFreeAt] = useState<string | null>(null);
  const [oracleFreeCountdown, setOracleFreeCountdown] = useState(0);
  const [buyingMinutePackId, setBuyingMinutePackId] = useState("");
  const [showWelcomeGift, setShowWelcomeGift] = useState(false);
  const [welcomeGiftMinutes, setWelcomeGiftMinutes] = useState(10);
  const [loading, setLoading] = useState(true);
  const [savingOnboarding, setSavingOnboarding] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [msg, setMsg] = useState("");
  const [pushPermission, setPushPermission] = useState<NotificationPermission | "unsupported">(
    typeof window === "undefined" || !("Notification" in window) ? "unsupported" : Notification.permission
  );
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const [checkingPasswordStatus, setCheckingPasswordStatus] = useState(false);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [creatingPassword, setCreatingPassword] = useState(false);
  const [passwordCreate, setPasswordCreate] = useState("");
  const [passwordCreateConfirm, setPasswordCreateConfirm] = useState("");
  const [passwordMsg, setPasswordMsg] = useState("");

  const loadingDataRef = useRef(false);
  const queuedDataRef = useRef(false);
  // Evita que una carga iniciada antes de un canje confirmado vuelva a pintar saldos antiguos.
  const dataRevisionRef = useRef(0);
  // Versión de la última cartera aplicada. Evita que una respuesta antigua de /me
  // pise un snapshot más reciente recibido por Realtime/polling.
  const walletAppliedAtRef = useRef(0);
  const latestWalletRef = useRef<any>(null);
  const redemptionOperationIdsRef = useRef(new Map<string, string>());

  const applyWalletSnapshot = useCallback((wallet: any, incomingCliente?: Cliente | null) => {
    const version = Date.parse(String(wallet?.refreshed_at || wallet?.state_version || "")) || Date.now();
    const stale = version < walletAppliedAtRef.current;
    // /state may finish before the profile. Keep its confirmed balances so a
    // slower /me can add profile fields without restoring an older wallet.
    if (!stale) latestWalletRef.current = wallet;
    const confirmedWallet = latestWalletRef.current || wallet;

    setCliente((current) => {
      const base = incomingCliente ? {
        ...(current || {} as Cliente), ...incomingCliente,
        // Completion is confirmed by the profile write. An older dashboard
        // snapshot must not reopen onboarding for the same account.
        onboarding_completado: incomingCliente.onboarding_completado ||
          (current?.id === incomingCliente.id && current?.onboarding_completado) || false,
      } : current;
      if (!base) return base;
      const free = Math.max(0, Number(confirmedWallet?.minutes_free ?? base.minutos_free_pendientes ?? 0));
      const normal = Math.max(0, Number(confirmedWallet?.minutes_normal ?? base.minutos_normales_pendientes ?? 0));
      const points = Math.max(0, Number(confirmedWallet?.coins ?? base.puntos ?? 0));
      const effectiveRank = String(confirmedWallet?.effective_rank || base.rango_actual || "sin_rango");

      return {
        ...base,
        puntos: points,
        rango_actual: effectiveRank,
        minutos_free_pendientes: free,
        minutos_normales_pendientes: normal,
        minutos_totales: free + normal,
      };
    });

    if (stale) return false;
    walletAppliedAtRef.current = version;
    if (Number.isFinite(Number(wallet?.oracle_credits))) setOracleCredits(Math.max(0, Number(wallet.oracle_credits)));
    if (Number.isFinite(Number(wallet?.spins?.total))) setRouletteSpins(Math.max(0, Number(wallet.spins.total)));
    return true;
  }, []);

  const loadWalletState = useCallback(async () => {
    const requestRevision = dataRevisionRef.current;
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const res = await fetch(`/api/cliente/state?fresh=${Date.now()}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Cache-Control": "no-cache, no-store, max-age=0",
        Pragma: "no-cache",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok || !json?.state) return;
    if (requestRevision !== dataRevisionRef.current) return;
    applyWalletSnapshot(json.state);
  }, [applyWalletSnapshot]);
  const loadData = useCallback(async () => {
    if (loadingDataRef.current) { queuedDataRef.current = true; return; }
    loadingDataRef.current = true;
    const requestRevision = dataRevisionRef.current;
    try {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      window.location.href = clientLoginHref("dashboard", window.location.search);
      return;
    }

    const res = await fetch(`/api/cliente/me?fresh=${Date.now()}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Cache-Control": "no-cache, no-store, max-age=0",
        Pragma: "no-cache",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => null);

    if (!json?.ok) {
      setMsg(json?.error || "No hemos podido cargar tu panel.");
      setLoading(false);
      return;
    }

    if (requestRevision !== dataRevisionRef.current) {
      queuedDataRef.current = true;
      return;
    }

    const incomingCliente = json.cliente || null;
    if (incomingCliente) {
      // /me y /state comparten la misma fuente canónica. La marca refreshed_at evita
      // carreras: una petición antigua nunca puede pisar un saldo más reciente.
      applyWalletSnapshot(json.wallet || {}, incomingCliente);
    } else {
      setCliente(null);
    }
    setRankInfo(json.rank_info || null);
    setRankProgress(json.rank_progress || null);
    setNotificaciones(Array.isArray(json.cliente_notificaciones) ? json.cliente_notificaciones : []);
    setPacks(Array.isArray(json.packs) ? json.packs : []);
    setPaymentProvider(json.payment_provider === "redsys" ? "redsys" : "stripe");
    if (json.welcome_gift?.granted) {
      setWelcomeGiftMinutes(Number(json.welcome_gift?.minutes || 10));
      setShowWelcomeGift(true);
    }
    setLoading(false);
    } catch {
      setMsg("No se ha podido comprobar el saldo. Conservamos los últimos datos confirmados; vuelve a intentarlo.");
    } finally {
      loadingDataRef.current = false;
      setLoading(false);
      if (queuedDataRef.current) { queuedDataRef.current = false; void loadData(); }
    }
  }, [applyWalletSnapshot]);

  const loadOracle = useCallback(async () => {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const res = await fetch("/api/cliente/oraculo", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (json?.ok) {
      setOracleCredits(Number(json.credits || 0));
      setOracleFreeAvailable(Boolean(json.freeDailyAvailable ?? json.freeAvailable));
      setOracleNextFreeAt(json.freeState?.nextFreeAt || null);
      setOracleFreeCountdown(Number(json.freeState?.remainingSeconds || 0));
      setOraclePacks(Array.isArray(json.packs) ? json.packs : []);
    }
  }, []);

  const loadRouletteSummary = useCallback(async () => {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const res = await fetch("/api/cliente/ruleta", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (json?.ok) { setRouletteSpins(Number(json.available_spins)); setRouletteSummary(json); }
  }, []);

  useEffect(() => {
    loadData();
    void loadWalletState().catch(() => {});
    void loadOracle().catch(() => {});
    void loadRouletteSummary().catch(() => {});
  }, [loadData, loadWalletState, loadOracle, loadRouletteSummary]);

  useEffect(() => {
    if (oracleFreeAvailable || !oracleNextFreeAt) { setOracleFreeCountdown(0); return; }
    const tick = () => setOracleFreeCountdown(Math.max(0, Math.ceil((new Date(oracleNextFreeAt).getTime() - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [oracleFreeAvailable, oracleNextFreeAt]);

  useEffect(() => {
    const channel = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("tc-oracle-balance") : null;
    const refresh = () => {
      if (!document.hidden) void loadOracle().catch(() => {});
    };
    channel?.addEventListener("message", refresh);
    window.addEventListener("focus", refresh);
    return () => { channel?.close(); window.removeEventListener("focus", refresh); };
  }, [loadOracle]);

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void Promise.allSettled([loadWalletState(), loadData(), loadOracle(), loadRouletteSummary()]);
    };
    let channel: BroadcastChannel | null = null;
    try { channel = new BroadcastChannel(REFERRALS_CHANGED); channel.addEventListener("message", refresh); } catch { /* Other balance signals remain active. */ }
    window.addEventListener(REFERRALS_CHANGED, refresh);
    return () => { channel?.close(); window.removeEventListener(REFERRALS_CHANGED, refresh); };
  }, [loadWalletState, loadData, loadOracle, loadRouletteSummary]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    const oracleCheckout = params.get("oracle_checkout");
    if (checkout === "ok") {
      setMsg("Estamos comprobando tu pago. Tus minutos y beneficios se actualizarán cuando se confirme.");
      window.history.replaceState({}, "", "/cliente/dashboard");
      window.setTimeout(() => {
        loadData();
        loadRouletteSummary();
      }, 1200);
    }
    if (checkout === "cancelled") {
      setMsg("Has cancelado el pago. Puedes volver a intentarlo cuando quieras.");
      window.history.replaceState({}, "", "/cliente/dashboard");
    }
    if (oracleCheckout === "ok") {
      setMsg("Estamos comprobando tu pago. Tus tiradas se actualizarán cuando se confirme.");
      window.history.replaceState({}, "", "/cliente/dashboard#comprar-tiradas");
      window.setTimeout(() => loadOracle(), 1200);
    }
    if (oracleCheckout === "cancelled") {
      setMsg("Has cancelado la compra de tiradas.");
      window.history.replaceState({}, "", "/cliente/dashboard#comprar-tiradas");
    }
  }, [loadData, loadOracle, loadRouletteSummary]);

  useEffect(() => {
    if (!cliente?.id || cliente.onboarding_completado === true) {
      setShowOnboarding(false);
      return;
    }

    // /me includes wallet, rank and notification calculations. A delayed or
    // stale dashboard response must never make a customer repeat a profile
    // that has already been saved. Check the independent, uncached profile
    // endpoint before opening the first-time wizard.
    let active = true;
    const clientId = cliente.id;
    setShowOnboarding(false);

    async function checkSavedOnboarding() {
      try {
        const { data } = await sb.auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error("NO_AUTH");

        const response = await fetch(`/api/cliente/perfil?verify=onboarding&fresh=${Date.now()}`, {
          headers: { Authorization: `Bearer ${token}`, "Cache-Control": "no-cache" },
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        const verified = await response.json().catch(() => null);
        if (!response.ok || !verified?.ok || verified.cliente_id !== clientId ||
          typeof verified.onboarding_completado !== "boolean") {
          throw new Error("ONBOARDING_VERIFICATION_FAILED");
        }
        if (!active) return;

        if (verified.onboarding_completado) {
          setCliente((current) => current?.id === clientId ? { ...current, onboarding_completado: true } : current);
          setShowOnboarding(false);
        } else {
          setShowOnboarding(true);
        }
      } catch {
        if (!active) return;
        // If verification is unavailable, do not ask for the same personal
        // data again. A reload can safely retry without changing the profile.
        setShowOnboarding(false);
        setMsg("No hemos podido comprobar si tu perfil ya está completo. Actualiza la página para volver a intentarlo.");
      }
    }

    void checkSavedOnboarding();
    return () => { active = false; };
  }, [cliente?.id, cliente?.onboarding_completado]);

  useEffect(() => {
    async function checkPasswordStatus() {
      try {
        if (!cliente?.id) return;
        if (!cliente?.onboarding_completado) return;
        if (showOnboarding) return;

        setCheckingPasswordStatus(true);
        setPasswordMsg("");

        const { data } = await sb.auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;

        const res = await fetch("/api/cliente/auth/password/status", {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        });

        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) return;

        if (!json?.hasPassword) {
          setShowCreatePassword(true);
        } else {
          setShowCreatePassword(false);
        }
      } catch {
      } finally {
        setCheckingPasswordStatus(false);
      }
    }

    checkPasswordStatus();
  }, [cliente?.id, cliente?.onboarding_completado, showOnboarding]);

  useRouletteSignal(sb, cliente?.id, async () => {
    await Promise.all([loadWalletState(), loadData(), loadOracle(), loadRouletteSummary()]);
  });
  useEffect(() => {
    if (!cliente?.id) return;
    let channel: ReturnType<typeof sb.channel> | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (document.hidden || timer) return;
      timer = setTimeout(() => { timer = null; void loadData().catch(() => {}); }, 600);
    };
    const visibility = () => {
      if (document.hidden) { if (channel) void sb.removeChannel(channel); channel = null; }
      else if (!channel) channel = sb.channel("cliente-rank-" + cliente.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "client_rank_overrides", filter: "client_id=eq." + cliente.id }, refresh)
        .subscribe();
    };
    visibility(); document.addEventListener("visibilitychange", visibility);
    return () => { if (channel) void sb.removeChannel(channel); if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [cliente?.id, loadData]);

  // Sincronización defensiva de la cartera. El endpoint /state es pequeño y solo
  // devuelve la fotografía canónica de Supabase, por lo que funciona incluso si
  // alguna sección secundaria de /me falla. Realtime da inmediatez y este polling
  // de respaldo evita que un móvil se quede mostrando un saldo viejo.
  useEffect(() => {
    if (!cliente?.id) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleWalletRefresh = () => {
      if (document.hidden || refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void loadWalletState().catch(() => {});
      }, 150);
    };

    const channel = sb.channel("cliente-wallet-live-" + cliente.id)
      .on("postgres_changes", { event: "*", schema: "public", table: "cliente_notificaciones", filter: "cliente_id=eq." + cliente.id }, scheduleWalletRefresh)
      .subscribe();

    const interval = window.setInterval(() => {
      if (!document.hidden) void loadWalletState().catch(() => {});
    }, 5000);
    const visibility = () => { if (!document.hidden) void loadWalletState().catch(() => {}); };
    window.addEventListener("focus", scheduleWalletRefresh);
    window.addEventListener("online", scheduleWalletRefresh);
    document.addEventListener("visibilitychange", visibility);

    // Primera comprobación al montar la vigilancia, sin esperar al siguiente tick.
    void loadWalletState().catch(() => {});

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.clearInterval(interval);
      window.removeEventListener("focus", scheduleWalletRefresh);
      window.removeEventListener("online", scheduleWalletRefresh);
      document.removeEventListener("visibilitychange", visibility);
      void sb.removeChannel(channel);
    };
  }, [cliente?.id, loadWalletState]);

  useEffect(() => {
    if (loading || !cliente) return;
    const reward = new URLSearchParams(window.location.search).get("reward");
    if (reward !== "coins" && reward !== "minutes") return;
    setRewardHighlight(reward);
    const timer = setTimeout(() => document.getElementById("saldo-" + reward)?.scrollIntoView({
      block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    }), 150);
    // The query only selects a highlight. Amounts always come from /me.
    window.history.replaceState({}, "", "/cliente/dashboard#saldo-" + reward);
    const clear = setTimeout(() => setRewardHighlight(""), 9000);
    return () => { clearTimeout(timer); clearTimeout(clear); };
  }, [loading, cliente?.id]);

  useEffect(() => {
    async function checkPush() {
      if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) {
        setPushPermission("unsupported");
        return;
      }
      setPushPermission(Notification.permission);
      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        setPushEnabled(Boolean(sub));
      } catch {
        setPushEnabled(false);
      }
    }
    checkPush();
  }, []);

  const nombre = [cliente?.nombre, cliente?.apellido].filter(Boolean).join(" ").trim() || "Cliente";
  const progressPercent = Math.max(0, Math.min(100, Number(rankProgress?.progress_percent || 0)));
  const rankBadge = getRankBadge(rankInfo?.label || cliente?.rango_actual);
  const freeMinutes = Number(cliente?.minutos_free_pendientes || 0);
  const normalMinutes = Number(cliente?.minutos_normales_pendientes || 0);
  const totalMinutes = Math.max(0, freeMinutes) + Math.max(0, normalMinutes);
  const totalPoints = Number(cliente?.puntos || 0);
  const rankSpend30 = Number(cliente?.rango_gasto_mes_anterior || 0);
  const rankPurchases30 = Number(cliente?.rango_compras_mes_anterior || 0);
  const unreadNotifs = notificaciones.filter((item) => !item.leida).length;

  const oracleRechargeLabel = useMemo(() => {
    const total = Math.max(0, oracleFreeCountdown);
    const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60);
    return `${String(h).padStart(2, "0")} h ${String(m).padStart(2, "0")} min`;
  }, [oracleFreeCountdown]);

  const summaryItems = useMemo(
    () => [
      {
        label: "Rango actual",
        value: rankBadge.label,
        meta: rankProgress?.monthly_requirement_text || "Se calcula con tus compras activas del mes",
      },
      {
        label: "Giros disponibles",
        value: rouletteSpins === null ? "—" : String(rouletteSpins),
        meta: rouletteSummary ? `Nivel 1: ${rouletteSummary.level_1_spins} · Nivel 2: ${rouletteSummary.level_2_spins} · Nivel 3: ${rouletteSummary.level_3_spins}${rouletteSummary.level_4_spins ? ` · Especial: ${rouletteSummary.level_4_spins}` : ""}` : "Consulta tus giros en Ruleta",
        href: "/cliente/ruleta",
        tone: "oracle" as const,
      },
      {
        label: "Coins disponibles",
        value: String(totalPoints),
        meta: "Tu saldo real de recompensas",
      },
      {
        label: "Minutos disponibles",
        value: String(totalMinutes),
        meta: `${Math.max(0, freeMinutes)} regalo + ${Math.max(0, normalMinutes)} normales · total real`,
      },
      {
        label: "Notificaciones",
        value: String(unreadNotifs),
        meta: unreadNotifs ? "Tienes novedades pendientes" : "Todo al día",
      },
      {
        label: "Tiradas disponibles",
        value: String(oracleCredits + (oracleFreeAvailable ? 1 : 0)),
        meta: oracleFreeAvailable
          ? `1 gratis ahora · ${oracleCredits} comprada${oracleCredits === 1 ? "" : "s"}`
          : `Gratis en ${oracleRechargeLabel} · ${oracleCredits} comprada${oracleCredits === 1 ? "" : "s"}`,
        href: "/cliente/oraculo",
        tone: "oracle" as const,
      },
    ],
    [rankBadge.label, rankProgress?.monthly_requirement_text, rouletteSpins, rouletteSummary, totalPoints, totalMinutes, unreadNotifs, oracleCredits, oracleFreeAvailable, oracleRechargeLabel]
  );

  async function saveOnboarding(payload: {
  nombre: string;
  apellido: string;
  email: string;
  fecha_nacimiento: string;
  onboarding_completado: boolean;
}) {
  try {
    setSavingOnboarding(true);
    setMsg("");

    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Sesión no válida");

    const res = await fetch("/api/cliente/perfil", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      keepalive: true,
    });

    const json = await res.json().catch(() => null);

    if (!res.ok || !json?.ok) {
      throw new Error(json?.error || "No hemos podido guardar tus datos");
    }

    const updated = json.cliente as Cliente | undefined;
    if (!json.persistence_confirmed || !updated?.id || updated.id !== cliente?.id || updated.onboarding_completado !== true) {
      throw new Error("No se ha confirmado el perfil completo. Inténtalo de nuevo.");
    }

    // Confirmación desde una petición nueva: nunca cerrar el formulario solo
    // porque la escritura respondió OK si otro inicio de sesión no la vería.
    const verification = await fetch(`/api/cliente/perfil?verify=onboarding&fresh=${Date.now()}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const verified = await verification.json().catch(() => null);
    if (!verification.ok || !verified?.ok || verified.cliente_id !== updated.id ||
      verified.onboarding_completado !== true || verified.fecha_nacimiento_confirmada !== true) {
      throw new Error("El perfil todavía no se ha podido verificar. Vuelve a pulsar Completar mi perfil.");
    }

    // Commit the confirmed profile before closing, invalidating reads started
    // before the write. Refresh balances separately without delaying the UI.
    dataRevisionRef.current += 1;
    setCliente((current) => current?.id === updated.id ? { ...current, ...updated } : current);
    setShowOnboarding(false);
    setMsg("✅ Tu perfil ha quedado guardado y verificado. Ya puedes volver a entrar sin repetir el registro.");
    void loadData();

  } catch (e: any) {
    setMsg(e?.message || "No hemos podido guardar tus datos");
    throw e;
  } finally {
    setSavingOnboarding(false);
  }
}

  async function createPasswordNow() {
    try {
      const pass = String(passwordCreate || "").trim();
      const confirm = String(passwordCreateConfirm || "").trim();

      if (!pass || pass.length < 6) {
        throw new Error("La contraseña debe tener al menos 6 caracteres.");
      }
      if (pass !== confirm) {
        throw new Error("Las contraseñas no coinciden.");
      }

      setCreatingPassword(true);
      setPasswordMsg("");

      const { data } = await sb.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sesión no válida");

      const res = await fetch("/api/cliente/auth/password/create", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          password: pass,
          password_confirm: confirm,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "No hemos podido guardar tu contraseña.");
      }

      setPasswordCreate("");
      setPasswordCreateConfirm("");
      setShowCreatePassword(false);
      setPasswordMsg("");
      setMsg("✅ Contraseña creada correctamente. La próxima vez podrás entrar con teléfono y contraseña.");
      await loadData();
    } catch (e: any) {
      setPasswordMsg(e?.message || "No hemos podido guardar tu contraseña.");
    } finally {
      setCreatingPassword(false);
    }
  }

  async function redeemReward(recompensaId: string, expectedCoins: number, expectedMinutes: number) {
    try {
      setRedeeming(true);
      setMsg("");
      const { data } = await sb.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sesión no válida");

      const operationId = redemptionOperationIdsRef.current.get(recompensaId) || crypto.randomUUID();
      redemptionOperationIdsRef.current.set(recompensaId, operationId);
      const res = await fetch("/api/cliente/canjear", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recompensa_id: recompensaId,
          operation_id: operationId,
          expected_coins: expectedCoins,
          expected_minutes: expectedMinutes,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "No hemos podido canjear tus Coins");

      // El RPC devuelve la fila real ya actualizada. La aplicamos de inmediato para que
      // Coins y minutos cambien en pantalla en el mismo instante del canje.
      const updatedClient = json?.cliente as Partial<Cliente> | undefined;
      if (!updatedClient?.id) throw new Error("CANJE_SIN_SALDO_ACTUALIZADO");
      dataRevisionRef.current += 1;
      latestWalletRef.current = {
        ...latestWalletRef.current,
        coins: updatedClient.puntos,
        minutes_free: updatedClient.minutos_free_pendientes,
        minutes_normal: updatedClient.minutos_normales_pendientes,
      };
      setCliente((current) => {
        const merged = { ...(current || ({} as Cliente)), ...updatedClient } as Cliente;
        const free = Number(merged.minutos_free_pendientes || 0);
        const normal = Number(merged.minutos_normales_pendientes || 0);
        return { ...merged, minutos_totales: free + normal };
      });

      redemptionOperationIdsRef.current.delete(recompensaId);
      setMsg("✨ Recompensa desbloqueada. Tus minutos ya están actualizados.");

      // No volvemos a consultar /me de forma inmediata aquí. El resultado del RPC es la
      // fuente de verdad del canje confirmado; una respuesta intermedia/cacheada no debe
      // poder restaurar el saldo anterior justo después de la operación. El siguiente
      // refresco normal del panel ya pedirá /me con cache-busting.
      announceLeoCelestial({
        id: `coins:${operationId}`,
        reaction: "coins",
        title: "Recompensa desbloqueada",
        message: `Has transformado ${Number(expectedCoins).toLocaleString("es-ES")} Coins en ${Number(expectedMinutes)} minutos.`,
        href: "/cliente/dashboard#saldo-minutes",
        actionLabel: "Ver mis minutos",
      });
    } catch (e: any) {
      if (String(e?.message).includes("CATALOGO_ACTUALIZADO")) {
        await refreshRewards();
        setMsg("El catálogo ha cambiado. Revisa el precio actualizado y confirma de nuevo; no se han descontado Coins.");
      } else setMsg(e?.message || "No hemos podido canjear tus Coins");
      throw e;
    } finally {
      setRedeeming(false);
    }
  }

  async function buyMinutePack(packId: string) {
    try {
      setBuyingMinutePackId(packId);
      setMsg("");
      const { data } = await sb.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sesión no válida");
      const res = await fetch("/api/cliente/pagos/checkout-v2", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ pack_id: packId }),
      });
      const json = await res.json().catch(() => null);
      if (!json?.ok || !json?.url) throw new Error(json?.error || "No hemos podido iniciar el pago");
      window.location.href = json.url;
    } catch (e: any) {
      setMsg(e?.message || "No hemos podido iniciar el pago");
    } finally {
      setBuyingMinutePackId("");
    }
  }

  async function enablePushNotifications() {
    try {
      if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) {
        throw new Error("Tu dispositivo no soporta notificaciones web.");
      }
      setPushBusy(true);
      setMsg("");
      const { data } = await sb.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sesión no válida");

      let permission = Notification.permission;
      if (permission !== "granted") {
        permission = await Notification.requestPermission();
      }
      setPushPermission(permission);
      if (permission !== "granted") {
        throw new Error("Necesitas aceptar el permiso de notificaciones en tu navegador.");
      }

      const registration = await navigator.serviceWorker.register("/sw.js");
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ||
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ""),
        }));

      const res = await fetch("/api/cliente/push/register", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(subscription),
      });
      const json = await res.json().catch(() => null);
      if (!json?.ok) throw new Error(json?.error || "No hemos podido activar las notificaciones.");
      setPushEnabled(true);
      setMsg("🔔 Notificaciones activadas en este dispositivo.");
    } catch (e: any) {
      setMsg(e?.message || "No hemos podido activar las notificaciones.");
    } finally {
      setPushBusy(false);
    }
  }

  if (loading) {
    return (
      <ClienteLayout title="Cargando tu panel..." subtitle="Estamos preparando tu área personal." summaryItems={[]}>
        <div className="tc-card">Cargando...</div>
      </ClienteLayout>
    );
  }

  if (!cliente) return <ClienteLayout title="Tu panel cliente"><p role="alert">{msg || "No se ha podido comprobar tu cuenta."}</p><button type="button" onClick={() => void loadData()}>Volver a cargar</button></ClienteLayout>;
  return (
    <>
      <ClienteLayout
        title={`Hola ${nombre}`}
        subtitle="Tu panel cliente reúne compra, minutos, llamadas, Coins, notificaciones y ventajas en un solo lugar para que todo sea rápido y cómodo."
        summaryItems={[]}
      >
        {msg ? <div className="tc-card tc-golden-panel">{msg}</div> : null}
        <PurchaseRaffleAnnouncement key={cliente.id} />
        <HomeObservatory name={nombre} rank={rankBadge.label} minutes={totalMinutes} free={freeMinutes} normal={normalMinutes} coins={totalPoints}
          oracleCredits={oracleCredits} oracleFree={oracleFreeAvailable} oracleCountdown={oracleRechargeLabel} roulette={rouletteSummary} highlight={rewardHighlight}
          benefits={rankInfo?.benefits || []} rankProgress={rankProgress} overrideLabel={rankInfo?.has_override ? (rankInfo.override_type === "permanent" ? "Asignación administrativa" : "Rango temporal" + (rankInfo.override_ends_at ? " · hasta " + new Date(rankInfo.override_ends_at).toLocaleDateString("es-ES") : "")) : undefined}>
          <RankDailyBonus/>
          <section id="canjear-coins" aria-label="Canjear Coins por minutos"><CanjePuntos puntos={totalPoints} recompensas={recompensas} loading={redeeming} onRedeem={redeemReward} catalogError={catalogError} onRefresh={refreshRewards}/></section>
        </HomeObservatory>
      </ClienteLayout>

      <OnboardingModal
        open={showOnboarding}
        cliente={cliente}
        saving={savingOnboarding}
        onSave={saveOnboarding}
      />

      <BonusBienvenidaModal
        open={showWelcomeGift}
        minutes={welcomeGiftMinutes}
        onClose={() => setShowWelcomeGift(false)}
      />

      {showCreatePassword && !showOnboarding ? (
        <>
          <div className="tc-password-overlay" />
          <div className="tc-password-modal-wrap">
            <div className="tc-password-modal">
              <div className="tc-password-icon">
                <ShieldAlert size={20} />
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <div className="tc-password-title">Protege tu acceso</div>
                <div className="tc-password-sub">
                  Has entrado con código correctamente, pero todavía no tienes una contraseña creada.
                  Guárdala ahora para poder acceder la próxima vez con tu teléfono y contraseña.
                </div>
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                <label className="tc-password-label">Nueva contraseña</label>
                <div className="tc-password-input-wrap">
                  <LockKeyhole size={16} />
                  <input
                    className="tc-password-input"
                    type="password"
                    placeholder="Escribe tu nueva contraseña"
                    value={passwordCreate}
                    onChange={(e) => setPasswordCreate(e.target.value)}
                    disabled={creatingPassword || checkingPasswordStatus}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                <label className="tc-password-label">Confirmar contraseña</label>
                <div className="tc-password-input-wrap">
                  <LockKeyhole size={16} />
                  <input
                    className="tc-password-input"
                    type="password"
                    placeholder="Repite la contraseña"
                    value={passwordCreateConfirm}
                    onChange={(e) => setPasswordCreateConfirm(e.target.value)}
                    disabled={creatingPassword || checkingPasswordStatus}
                  />
                </div>
              </div>

              {passwordMsg ? <div className="tc-password-error">{passwordMsg}</div> : null}

              <button
                className="tc-password-btn"
                onClick={createPasswordNow}
                disabled={creatingPassword || checkingPasswordStatus}
              >
                {creatingPassword ? "Guardando contraseña..." : "Guardar contraseña"}
              </button>
            </div>
          </div>

          <style jsx>{`
            .tc-password-overlay {
              position: fixed;
              inset: 0;
              background: rgba(8, 7, 12, 0.72);
              backdrop-filter: blur(6px);
              z-index: 9998;
            }

            .tc-password-modal-wrap {
              position: fixed;
              inset: 0;
              z-index: 9999;
              display: grid;
              place-items: center;
              padding: 18px;
            }

            .tc-password-modal {
              width: min(520px, 100%);
              border-radius: 24px;
              border: 1px solid rgba(255, 255, 255, 0.1);
              background:
                radial-gradient(circle at top, rgba(247, 197, 94, 0.14), transparent 34%),
                rgba(19, 14, 22, 0.96);
              box-shadow: 0 30px 70px rgba(0, 0, 0, 0.45);
              padding: 24px;
              display: grid;
              gap: 16px;
              color: #fff7ea;
            }

            .tc-password-icon {
              width: 46px;
              height: 46px;
              border-radius: 999px;
              display: grid;
              place-items: center;
              background: rgba(247, 197, 94, 0.14);
              color: var(--tc-gold-2);
              border: 1px solid rgba(247, 197, 94, 0.22);
            }

            .tc-password-title {
              font-size: 24px;
              font-weight: 900;
              line-height: 1.1;
            }

            .tc-password-sub {
              color: rgba(255, 247, 234, 0.8);
              line-height: 1.5;
            }

            .tc-password-label {
              font-size: 13px;
              font-weight: 800;
              color: rgba(255, 247, 234, 0.84);
            }

            .tc-password-input-wrap {
              min-height: 50px;
              display: grid;
              grid-template-columns: auto 1fr;
              gap: 10px;
              align-items: center;
              border-radius: 16px;
              border: 1px solid rgba(255, 255, 255, 0.1);
              background: rgba(255, 255, 255, 0.05);
              padding: 0 14px;
            }

            .tc-password-input-wrap :global(svg) {
              color: rgba(255, 247, 234, 0.65);
            }

            .tc-password-input {
              min-width: 0;
              width: 100%;
              height: 48px;
              border: 0;
              outline: none;
              background: transparent;
              color: #fff7ea;
              font-size: 15px;
            }

            .tc-password-input::placeholder {
              color: rgba(255, 247, 234, 0.42);
            }

            .tc-password-error {
              border-radius: 14px;
              padding: 12px 14px;
              background: rgba(255, 99, 99, 0.12);
              border: 1px solid rgba(255, 99, 99, 0.22);
              color: #ffd4d4;
              line-height: 1.45;
            }

            .tc-password-btn {
              min-height: 52px;
              border: 0;
              border-radius: 16px;
              cursor: pointer;
              font-weight: 900;
              transition: transform 0.18s ease, opacity 0.18s ease;
              background: linear-gradient(135deg, #f7c55e, #ffdf9a);
              color: #24180f;
            }

            .tc-password-btn:disabled {
              opacity: 0.7;
              cursor: not-allowed;
            }

            @media (max-width: 640px) {
              .tc-password-modal {
                padding: 18px;
                border-radius: 20px;
              }

              .tc-password-title {
                font-size: 21px;
              }
            }
          `}</style>
        </>
      ) : null}
    </>
  );
}

