"use client";

import {
  ArrowLeft,
  CalendarDays,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Phone,
  ShoppingBag,
  Award,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import type { FavoriteTarotist } from "@/lib/client-favorite-tarotists";
import MyClientSummary from "./MyClientSummary";
import MyClientNotes from "./MyClientNotes";
import MyClientPurchases from "./MyClientPurchases";
import MyClientFollowUps from "./MyClientFollowUps";
import MyClientPreferences from "./MyClientPreferences";
import { getClientLifecycleStatus } from "./clientLifecycle";
import styles from "./MyClientProfile.module.css";

type ClientData = Record<string, any> & {
  id: string;
  nombre?: string | null;
  apellido?: string | null;
  telefono?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  photo_url?: string | null;
  foto_url?: string | null;
  rango_actual?: string | null;
  rango_efectivo?: string | null;
  rango_automatico?: string | null;
  rango_intervencion?: {
    intervention_type?: string | null;
    ends_at?: string | null;
  } | null;
};

type PurchaseData = {
  id: string;
  created_at?: string | null;
  importe?: number | string | null;
  moneda?: string | null;
  metodo?: string | null;
  notas?: string | null;
  referencia_externa?: string | null;
  minutes_free?: number | null;
  minutes_normal?: number | null;
  minutes_total?: number | null;
} | null;

type SummaryData = {
  captured_at?: string | null;
  captured_by?: { id?: string | null; display_name?: string | null } | null;
  fidelity_index?: number | null;
  fidelity?: { score: number; level: string; label: string; description: string; stars: number } | null;
  favorite_tarotists?: FavoriteTarotist[];
  available_tarotists?: Array<{ id: string; name: string }>;
  notes?: any[];
  interactions?: any[];
  calls?: any[];
  payments?: any[];
  current_balance?: {
    free?: number;
    normal?: number;
    total?: number;
  };
  totals?: {
    purchases?: number;
    spent?: number;
    calls?: number;
    consultations?: number;
    followUps?: number;
    messages?: number;
    minutes?: number | null;
  };
};

type TabKey = "resumen" | "seguimientos" | "compras" | "notas" | "preferencias" | "actividad";

type Props = {
  clientId: string;
  onBack: () => void;
};

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "resumen", label: "Resumen" },
  { key: "seguimientos", label: "Seguimientos" },
  { key: "compras", label: "Compras" },
  { key: "notas", label: "Notas" },
  { key: "preferencias", label: "Preferencias" },
  { key: "actividad", label: "Actividad" },
];

function getName(client: ClientData | null) {
  if (!client) return "";
  return [client.nombre, client.apellido].filter(Boolean).join(" ").trim() || "Clienta sin nombre";
}

function getInitials(client: ClientData | null) {
  const words = getName(client).split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase()).join("") || "C";
}

function getPhoto(client: ClientData | null) {
  return client?.avatar_url || client?.photo_url || client?.foto_url || null;
}

function formatDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}


function money(value?: number | string | null, currency = "EUR") {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency }).format(Number(value || 0));
}

async function token() {
  const { data } = await supabaseBrowser().auth.getSession();
  return data.session?.access_token || null;
}

export default function MyClientProfile({ clientId, onBack }: Props) {
  const [client, setClient] = useState<ClientData | null>(null);
  const [purchase, setPurchase] = useState<PurchaseData>(null);
  const [summary, setSummary] = useState<SummaryData>({});
  const [activeTab, setActiveTab] = useState<TabKey>("resumen");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (showLoader = true) => {
    if (showLoader) setLoading(true);
    setError("");
    try {
      const accessToken = await token();
      if (!accessToken) throw new Error("No se pudo validar la sesión.");
      const response = await fetch(`/api/central/my-clients/detail?id=${encodeURIComponent(clientId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error === "CLIENT_NOT_FOUND" ? "La clienta no existe o ya no está disponible." : payload?.error || "No se pudo cargar la ficha.");
      }
      setClient(payload.cliente || null);
      setPurchase(payload.ultima_compra || null);
      setSummary(payload.resumen || {});
    } catch (loadError: any) {
      setError(loadError?.message || "No se pudo cargar la ficha.");
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    const supabase = supabaseBrowser();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(false), 250);
    };
    const channel = supabase
      .channel(`my-client-summary-${clientId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cliente_ruleta_signal", filter: `cliente_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "crm_clientes", filter: `id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "crm_client_notes", filter: `cliente_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "crm_cliente_pagos", filter: `cliente_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "rendimiento_llamadas", filter: `cliente_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "crm_interacciones", filter: `cliente_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "client_favorite_tarotists", filter: `client_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "crm_client_followups", filter: `client_id=eq.${clientId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "client_rank_overrides", filter: `client_id=eq.${clientId}` }, refresh)
      .subscribe();

    const visible = () => { if (!document.hidden) refresh(); };
    window.addEventListener("focus", visible);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [clientId, load]);

  const status = useMemo(() => getClientLifecycleStatus(purchase?.created_at), [purchase?.created_at]);
  const name = getName(client);
  const photo = getPhoto(client);
  const purchaseDate = formatDate(purchase?.created_at);
  const freeMinutes = Math.max(0, Number(client?.minutos_free_pendientes || 0));
  const normalMinutes = Math.max(0, Number(client?.minutos_normales_pendientes || 0));
  const totalMinutes = freeMinutes + normalMinutes;
  const purchaseFreeMinutes = Math.max(0, Number(purchase?.minutes_free || 0));
  const purchaseNormalMinutes = Math.max(0, Number(purchase?.minutes_normal || 0));
  const purchaseMinutesKnown = purchaseFreeMinutes > 0 || purchaseNormalMinutes > 0;
  const currentRank = String(client?.rango_efectivo || client?.rango_actual || "").trim().toLowerCase();
  const rankClass =
    currentRank === "oro" ? styles.rankOro :
    currentRank === "plata" ? styles.rankPlata :
    currentRank === "bronce" ? styles.rankBronce :
    styles.rankNeutral;
  const rankLabel =
    currentRank === "oro" ? "ORO" :
    currentRank === "plata" ? "PLATA" :
    currentRank === "bronce" ? "BRONCE" :
    "SIN RANGO";

  if (loading) {
    return <section className={styles.stateCard}>Cargando ficha de la clienta…</section>;
  }

  if (error || !client) {
    return (
      <section className={styles.stateCard}>
        <strong>No se pudo abrir la ficha</strong>
        <span>{error || "La clienta solicitada no está disponible."}</span>
        <button type="button" onClick={onBack}><ArrowLeft size={17} /> Volver a Mis clientas</button>
      </section>
    );
  }

  return (
    <section className={styles.profile} aria-labelledby="my-client-profile-title">
      <button type="button" className={styles.backButton} onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" />
        Volver a Mis clientas
      </button>

      <div className={styles.hero}>
        <div className={`${styles.identity} ${rankClass}`}>
          <div className={styles.avatar}>
            {photo ? <img src={photo} alt="" /> : <span>{getInitials(client)}</span>}
          </div>
          <div className={styles.identityCopy}>
            <div className={styles.nameRow}>
              <h2 id="my-client-profile-title">{name}</h2>
              <span className={styles.rankBadge} aria-label={`Rango actual ${rankLabel}`}>
                <Award size={15} aria-hidden="true" />
                {rankLabel}
              </span>
              <span className={`${styles.status} ${styles[status.tone]}`}>{status.label}</span>
            </div>
            <div className={styles.contactLine}>
              <Phone size={16} aria-hidden="true" />
              <span>{client.telefono || "Sin teléfono"}</span>
              {client.telefono && <MessageCircle size={17} className={styles.whatsapp} aria-label="WhatsApp" />}
            </div>
            {client.email && (
              <div className={styles.contactLine}>
                <Mail size={16} aria-hidden="true" />
                <span>{client.email}</span>
              </div>
            )}
          </div>
          <button type="button" className={styles.moreButton} aria-label="Opciones de la clienta">
            <MoreHorizontal size={21} aria-hidden="true" />
          </button>
        </div>

        <article className={styles.purchaseCard}>
          <div className={styles.purchaseCardHeader}>
            <div className={styles.purchaseIcon}><ShoppingBag size={22} aria-hidden="true" /></div>
            <div className={styles.purchaseHeadline}>
              <span className={styles.purchaseLabel}>ÚLTIMA COMPRA</span>
              {purchase ? (
                <>
                  <strong>{money(purchase.importe, String(purchase.moneda || "EUR").toUpperCase())}</strong>
                  <small><CalendarDays size={14} aria-hidden="true" /> {purchaseDate || "Fecha no disponible"}</small>
                </>
              ) : (
                <strong>Sin compras</strong>
              )}
            </div>
          </div>

          {purchase && purchaseMinutesKnown && (
            <div className={styles.purchaseOriginalMinutes}>
              <span>MINUTOS ASOCIADOS A LA COMPRA</span>
              <small>🎁 {purchaseFreeMinutes} free · ⏱ {purchaseNormalMinutes} normales</small>
            </div>
          )}

          <div className={styles.currentMinutesBlock}>
            <span className={styles.currentMinutesTitle}>MINUTOS ACTUALES</span>
            <div className={styles.minutesSplit}>
              <div className={styles.freeMinutes}><span>🎁 FREE</span><strong>{freeMinutes} min</strong></div>
              <div className={styles.normalMinutes}><span>⏱ NORMALES</span><strong>{normalMinutes} min</strong></div>
            </div>
            <div className={styles.totalMinutes}><span>TOTAL DISPONIBLE</span><strong>{totalMinutes} min</strong></div>
          </div>
        </article>
      </div>

      <nav className={styles.tabs} aria-label="Secciones de la ficha">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={activeTab === tab.key ? styles.activeTab : ""}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === "resumen" ? (
        <div className={styles.summaryPanel}>
          <MyClientSummary
            clientId={clientId}
            lastPurchaseAt={purchase?.created_at}
            summary={summary}
            onRefresh={() => load(false)}
          />
        </div>
      ) : activeTab === "seguimientos" ? (
        <div className={styles.summaryPanel}>
          <MyClientFollowUps
            clientId={clientId}
            client={client}
            summary={summary}
            lastPurchaseAt={purchase?.created_at}
            onRefresh={() => load(false)}
          />
        </div>
      ) : activeTab === "compras" ? (
        <div className={styles.summaryPanel}>
          <MyClientPurchases
            clientId={clientId}
            client={client}
            tarotists={(summary.available_tarotists || []).map((item: any) => ({ id: item.id, display_name: item.name }))}
            onRefresh={() => load(false)}
          />
        </div>
      ) : activeTab === "notas" ? (
        <div className={styles.summaryPanel}>
          <MyClientNotes
            clientId={clientId}
            notes={summary.notes || []}
            onRefresh={() => load(false)}
          />
        </div>
      ) : activeTab === "preferencias" ? (
        <div className={styles.summaryPanel}>
          <MyClientPreferences clientId={clientId} />
        </div>
      ) : (
        <div className={styles.tabPanel}>
          <span>{TABS.find((tab) => tab.key === activeTab)?.label}</span>
          <p>Este apartado se desarrollará en una próxima fase.</p>
        </div>
      )}
    </section>
  );
}
