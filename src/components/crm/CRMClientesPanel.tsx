"use client";

import KpiCard from "@/components/ui/KpiCard";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import { supabaseBrowser } from "@/lib/supabase-browser";
import RegistrarLlamadaModal from "@/components/crm/RegistrarLlamadaModal";
import ClienteSidebar from "@/components/crm/ClienteSidebar";
import ClientReferralsPanel, { CRMReferralProgress, useCRMReferrals } from "@/components/crm/ClientReferralsPanel";
import ClienteTimeline from "@/components/crm/ClienteTimeline";
import ClienteTarotistasFavoritos from "@/components/crm/ClienteTarotistasFavoritos";
import PurchaseBenefitReceipt from "@/components/crm/PurchaseBenefitReceipt";
import PayPalCrmPaymentModal from "@/components/crm/PayPalCrmPaymentModal";
import { getActiveBrand } from "@/components/global/BrandSwitcher";
import { BellRing, CalendarClock, Clock3, ShieldCheck, Sparkles } from "lucide-react";
import { tcToast } from "@/lib/tc-toast";
import reservationStyles from "./CRMReservation.module.css";
import era from "./CRMNuevaEra.module.css";
import { useRouletteSignal } from "@/hooks/useRouletteSignal";
import { backgroundFetch } from "@/lib/background-fetch";

function crmNoteTone(text: string) {
  const s = String(text || "").toLowerCase();
  if (
    s.includes("compra web") ||
    s.includes("panel cliente") ||
    s.includes("a través del panel") ||
    s.includes("a traves del panel") ||
    s.includes("stripe checkout") ||
    s.includes("checkout completado")
  ) {
    return {
      chip: "Compra web",
      border: "1px solid rgba(181,156,255,.32)",
      bg: "linear-gradient(135deg, rgba(181,156,255,.18), rgba(120,90,220,.08))",
      color: "#eadfff",
    };
  }
  if (s.includes("compra registrada")) return { chip: "Compra", border: "1px solid rgba(105,240,177,.26)", bg: "linear-gradient(135deg, rgba(105,240,177,.12), rgba(255,255,255,.03))", color: "#b7ffe0" };
  if (s.includes("7 free")) return { chip: "7 Free", border: "1px solid rgba(255,90,106,.22)", bg: "linear-gradient(135deg, rgba(255,90,106,.12), rgba(255,255,255,.03))", color: "#ffc1c7" };
  if (s.includes("cliente usa") || s.includes("uso actual:")) return { chip: "Minutos", border: "1px solid rgba(122,162,255,.22)", bg: "linear-gradient(135deg, rgba(122,162,255,.12), rgba(255,255,255,.03))", color: "#c9d9ff" };
  if (s.includes("promo")) return { chip: "Promo", border: "1px solid rgba(215,181,109,.24)", bg: "linear-gradient(135deg, rgba(215,181,109,.14), rgba(255,255,255,.03))", color: "#f7dfab" };
  if (s.includes("captad")) return { chip: "Captado", border: "1px solid rgba(105,240,177,.22)", bg: "linear-gradient(135deg, rgba(105,240,177,.10), rgba(255,255,255,.03))", color: "#aefad5" };
  if (s.includes("recuperad")) return { chip: "Recuperado", border: "1px solid rgba(181,156,255,.24)", bg: "linear-gradient(135deg, rgba(181,156,255,.12), rgba(255,255,255,.03))", color: "#decfff" };
  return { chip: "Nota", border: "1px solid rgba(255,255,255,.08)", bg: "rgba(255,255,255,.025)", color: "rgba(255,255,255,.92)" };
}

const sb = supabaseBrowser();

function normalizeRankParam(value: string | null | undefined): "" | "bronce" | "plata" | "oro" | "diamante" {
  const v = String(value || "").trim().toLowerCase();
  if (["bronce", "bronze", "bronzes"].includes(v)) return "bronce";
  if (["plata", "silver", "silvers"].includes(v)) return "plata";
  if (["oro", "gold", "golds"].includes(v)) return "oro";
  if (["diamante", "diamond", "diamonds"].includes(v)) return "diamante";
  return "";
}



function normalizeDialPhone(value: string | null | undefined) {
  return String(value || "").replace(/[^0-9*#+]/g, "");
}

function sendNumberToSoftphone(
  phone: string,
  autoCall = false,
  clientContext?: {
    cliente_id?: string | null;
    telefono?: string | null;
    nombre?: string | null;
    apellido?: string | null;
    minutos_free_pendientes?: number | null;
    minutos_normales_pendientes?: number | null;
    tarotista_worker_id?: string | null;
    tarotista_nombre?: string | null;
  }
) {
  const clean = normalizeDialPhone(phone);
  if (!clean || typeof window === "undefined") return false;
  if (clientContext) {
    window.dispatchEvent(new CustomEvent("tc-softphone-client-context", {
      detail: {
        ...clientContext,
        telefono: clientContext.telefono || clean,
        source: "crm",
      },
    }));
  }
  window.dispatchEvent(new CustomEvent("tc-softphone-dial", { detail: { number: clean, autoCall, openFicha: false } }));
  return true;
}

function renderNoteText(text: string) {
  const lines = String(text || "").split(/\n/);
  return lines.map((line, lineIndex) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <span key={`line-${lineIndex}`}>
        {parts.map((part, idx) => {
          if (/^\*\*[^*]+\*\*$/.test(part)) {
            return <strong key={`part-${lineIndex}-${idx}`}>{part.slice(2, -2)}</strong>;
          }
          return <span key={`part-${lineIndex}-${idx}`}>{part}</span>;
        })}
        {lineIndex < lines.length - 1 ? <br /> : null}
      </span>
    );
  });
}

function applyBoldToValue(value: string, start: number, end: number) {
  const from = Number.isFinite(start) ? start : value.length;
  const to = Number.isFinite(end) ? end : value.length;
  const selected = value.slice(from, to) || "texto en negrita";
  return `${value.slice(0, from)}**${selected}**${value.slice(to)}`;
}

async function safeJson(res: Response) {
  const txt = await res.text();
  if (!txt) return { _raw: "", _status: res.status, _ok: res.ok };
  try {
    const j = JSON.parse(txt);
    return { ...j, _raw: txt, _status: res.status, _ok: res.ok };
  } catch {
    return { _raw: txt.slice(0, 800), _status: res.status, _ok: res.ok };
  }
}

function eur(n: any) {
  const x = Number(n) || 0;
  return x.toLocaleString("es-ES", { style: "currency", currency: "EUR" });
}

function rankMeta(rank: string | null | undefined) {
  const r = String(rank || "").toLowerCase();
  if (r === "diamante") {
    return {
      icon: "💎",
      label: "Diamante",
      chipBg: "rgba(165,224,255,.18)",
      chipBorder: "1px solid rgba(165,224,255,.38)",
      cardBg: "linear-gradient(135deg, rgba(165,224,255,.18), rgba(165,140,255,.08))",
      cardBorder: "1px solid rgba(165,224,255,.32)",
      perks: [
        "15 min GRATIS para conocer a cada nueva tarotista disponible, una vez por cliente y tarotista al registrar la consulta",
        "+15 min FREE en compras de minutos confirmadas, incluidas promociones; no Oráculo ni registros manuales de llamada",
        "3 pases de 7 minutos cada 30 días, con alguna compra confirmada",
        "Acceso a Mi ritual según la configuración del rango",
      ],
    };
  }
  if (r === "oro") {
    return {
      icon: "🥇",
      label: "Oro",
      chipBg: "rgba(255,215,120,.18)",
      chipBorder: "1px solid rgba(255,215,120,.32)",
      cardBg: "linear-gradient(135deg, rgba(255,215,120,.18), rgba(255,255,255,.03))",
      cardBorder: "1px solid rgba(255,215,120,.28)",
      perks: [
        "12 min GRATIS para conocer a cada nueva tarotista disponible, una vez por cliente y tarotista al registrar la consulta",
        "Configurado, pendiente de aplicación automática: +12 min en compras a precio regular",
        "3 pases de 7 minutos cada 30 días, con alguna compra confirmada",
        "Participación en sorteos activos, gestionada por Central según condiciones",
        "Seguimiento energético 1 mes post rituales, coordinado por Central",
      ],
    };
  }
  if (r === "plata") {
    return {
      icon: "🥈",
      label: "Plata",
      chipBg: "rgba(196,210,255,.18)",
      chipBorder: "1px solid rgba(196,210,255,.30)",
      cardBg: "linear-gradient(135deg, rgba(196,210,255,.16), rgba(255,255,255,.03))",
      cardBorder: "1px solid rgba(196,210,255,.26)",
      perks: [
        "10 min GRATIS para conocer a cada nueva tarotista disponible, una vez por cliente y tarotista al registrar la consulta",
        "Configurado, pendiente de aplicación automática: +10 min en compras a precio regular",
        "3 pases de 7 minutos cada 30 días, con alguna compra confirmada",
        "Seguimiento energético 1 mes post rituales, coordinado por Central",
      ],
    };
  }
  if (r === "bronce") {
    return {
      icon: "🥉",
      label: "Bronce",
      chipBg: "rgba(214,156,110,.18)",
      chipBorder: "1px solid rgba(214,156,110,.30)",
      cardBg: "linear-gradient(135deg, rgba(214,156,110,.16), rgba(255,255,255,.03))",
      cardBorder: "1px solid rgba(214,156,110,.26)",
      perks: ["7 min GRATIS para conocer a cada nueva tarotista disponible, una vez por cliente y tarotista al registrar la consulta", "Acceso al programa de rangos de clientes"],
    };
  }
  return {
    icon: "▫️",
    label: "Sin rango",
    chipBg: "rgba(255,255,255,.08)",
    chipBorder: "1px solid rgba(255,255,255,.12)",
    cardBg: "rgba(255,255,255,.03)",
    cardBorder: "1px solid rgba(255,255,255,.08)",
    perks: ["7 min GRATIS para conocer a cada nueva tarotista disponible, una vez por cliente y tarotista al registrar la consulta", "Sin compras el mes anterior"],
  };
}

function rankChip(rank: string | null | undefined, cliente?: any, showAdminDetail = false) {
  const meta = rankMeta(rank);
  const hasOverride = Boolean(cliente?.has_manual_override);
  const overrideType = String(cliente?.override_type || "").toLowerCase();
  const expiresAt = cliente?.override_expires_at ? new Date(cliente.override_expires_at) : null;
  const expiresLabel = expiresAt && !Number.isNaN(expiresAt.getTime())
    ? expiresAt.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })
    : "Sin vencimiento";
  const automaticMeta = rankMeta(cliente?.rango_automatico);
  const interventionLabel = overrideType === "penalty"
    ? "Penalización temporal"
    : overrideType === "permanent"
      ? "Asignación administrativa permanente"
      : "Asignación temporal";
  const tooltip = hasOverride
    ? [
        `Rango efectivo: ${meta.label}`,
        `Rango automático: ${automaticMeta.label}`,
        `Tipo: ${interventionLabel}`,
        overrideType === "permanent" ? null : `Finaliza: ${expiresLabel}`,
        showAdminDetail && cliente?.override_reason ? `Motivo: ${cliente.override_reason}` : null,
      ].filter(Boolean).join("\n")
    : `Rango automático: ${meta.label}`;

  return (
    <span
      className="tc-chip"
      title={tooltip}
      aria-label={tooltip.replace(/\n/g, ". ")}
      style={{
        background: meta.chipBg,
        border: hasOverride ? `1px solid ${overrideType === "penalty" ? "rgba(251,146,60,.72)" : "rgba(216,180,254,.72)"}` : meta.chipBorder,
        boxShadow: hasOverride ? "0 0 0 1px rgba(255,255,255,.05), 0 0 14px rgba(168,85,247,.18)" : undefined,
        color: "white",
        fontWeight: 800,
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        flexWrap: "wrap",
        maxWidth: "100%",
      }}
    >
      <span>{meta.icon} {meta.label}</span>
      {hasOverride ? (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, letterSpacing: ".04em", textTransform: "uppercase", opacity: .92 }}>
          {overrideType === "permanent" ? <ShieldCheck size={12} aria-hidden="true" /> : <Clock3 size={12} aria-hidden="true" />}
          {overrideType === "permanent" ? "Admin" : "Temporal"}
        </span>
      ) : null}
    </span>
  );
}


function clientWebMeta(cliente: any) {
  const onboardingDone = Boolean(cliente?.onboarding_completado);
  const accessCount = Math.max(0, Number(cliente?.total_accesos || 0));
  const lastAccessAt = cliente?.ultimo_acceso_at || null;
  const lastActivityAt = cliente?.ultima_actividad_at || null;
  const registered = Boolean(onboardingDone || accessCount > 0 || lastAccessAt || lastActivityAt);
  return { registered, onboardingDone, accessCount, lastAccessAt, lastActivityAt };
}

function clientWebBadge(cliente: any) {
  const meta = clientWebMeta(cliente);
  if (meta.onboardingDone) return { label: "🟢 Web activa", bg: "rgba(34,197,94,.18)", border: "1px solid rgba(34,197,94,.35)", color: "#dcfce7" };
  if (meta.registered) return { label: "🟡 Web pendiente", bg: "rgba(245,158,11,.18)", border: "1px solid rgba(245,158,11,.35)", color: "#fde68a" };
  return { label: "🔴 No registrado", bg: "rgba(239,68,68,.16)", border: "1px solid rgba(239,68,68,.30)", color: "#fecaca" };
}

function formatCrmMinutes(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  const minutes = Number(value);
  return Number.isFinite(minutes) ? minutes.toLocaleString("es-ES", { maximumFractionDigits: 2 }) : "—";
}

function formatWebDateTime(v?: string | null) {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}


type CRMClientesPanelProps = {
  mode?: "admin" | "central";
  showImportButton?: boolean;
};

export default function CRMClientesPanel({
  mode = "admin",
  showImportButton = mode === "admin",
}: CRMClientesPanelProps) {
  const [crmQuery, setCrmQuery] = useState("");
  const [crmTagFilter, setCrmTagFilter] = useState("");
  const [crmPhoneFilter, setCrmPhoneFilter] = useState("");
  const [crmReferralCode, setCrmReferralCode] = useState("");
  const [crmCountryFilter, setCrmCountryFilter] = useState("");
  const [crmWebFilter, setCrmWebFilter] = useState<"todos" | "registrados" | "no_registrados" | "onboarding_pendiente">("todos");
  const [crmLoading, setCrmLoading] = useState(false);
  const [crmRows, setCrmRows] = useState<any[]>([]);
  const [crmNextCursor, setCrmNextCursor] = useState<string | null>(null);
  const [crmPriorityTag, setCrmPriorityTag] = useState("");
  const crmSearchQueryRef = useRef<string>("");
  const [crmFreshLeads, setCrmFreshLeads] = useState<any[]>([]);
  const [crmFreshLeadsLoading, setCrmFreshLeadsLoading] = useState(false);
  const [crmFreshLeadsMsg, setCrmFreshLeadsMsg] = useState("");
  const [crmMsg, setCrmMsg] = useState("");
  const [crmImportLoading, setCrmImportLoading] = useState(false);
  const [crmCreateLoading, setCrmCreateLoading] = useState(false);
  const [crmCreateMsg, setCrmCreateMsg] = useState("");
  const [mostrarNuevoCliente, setMostrarNuevoCliente] = useState(false);
  const [crmRankSummary, setCrmRankSummary] = useState<any>(null);
  const [crmRankLoading, setCrmRankLoading] = useState(false);
  const [crmRankMsg, setCrmRankMsg] = useState("");
  const router = useRouter();
  const searchParams = useSearchParams();
  const rankFromUrl = normalizeRankParam(searchParams?.get("rango"));
  const [crmRankFilter, setCrmRankFilter] = useState<"" | "bronce" | "plata" | "oro" | "diamante">(rankFromUrl);
  const [activeBrand, setActiveBrand] = useState<"celestial" | "orion">("celestial");
  const [crmNewOrigen, setCrmNewOrigen] = useState(() =>
    getActiveBrand() === "orion" ? "tarot_orion" : "tarot_celestial"
  );
  const brandAutoSearchRef = useRef(false);
  const crmSearchRefreshRef = useRef<() => void>(() => undefined);
  const crmSearchRequestSeq = useRef(0);
  const crmRowSnapshotSeq = useRef(0);
  const crmRowSnapshots = useRef(new Map<string, { version: number; patch: Record<string, unknown> }>());

  function syncCrmResultSnapshot(client: any, extra: Record<string, unknown> = {}) {
    const id = String(client?.id || "");
    if (!id) return;
    const patch: Record<string, unknown> = {};
    for (const key of ["minutos_free_pendientes", "minutos_normales_pendientes", "deuda_pendiente", "updated_at"]) {
      if (Object.prototype.hasOwnProperty.call(client, key)) patch[key] = client[key];
    }
    if (!Object.keys(patch).length && !Object.keys(extra).length) return;
    crmRowSnapshots.current.set(id, { version: ++crmRowSnapshotSeq.current, patch });
    setCrmRows(rows => rows.map(row => String(row.id || "") === id ? { ...row, ...extra, ...patch } : row));
  }

  function applyCrmSearchRows(rows: any[], snapshotVersion: number) {
    // A ficha/call result received after this search started wins over its older snapshot.
    setCrmRows(rows.map(row => {
      const newer = crmRowSnapshots.current.get(String(row.id || ""));
      return newer && newer.version > snapshotVersion ? { ...row, ...newer.patch } : row;
    }));
  }

  useEffect(() => {
    setActiveBrand(getActiveBrand());
    function onBrandChanged(e: any) {
      const next = String(e?.detail?.brand || "celestial").toLowerCase() === "orion" ? "orion" : "celestial";
      setActiveBrand(next);
      ++crmSearchRequestSeq.current;
      crmRowSnapshots.current.clear();
      ++crmRowSnapshotSeq.current;
      setCrmLoading(false);
      setCrmRows([]);
      setCrmPriorityTag("");
      setCrmClienteSelId("");
      setCrmClienteFicha(null);
      setCrmMsg(`Vista cambiada a Tarot ${next === "orion" ? "Orion" : "Celestial"}. Cargando clientes de esta marca…`);
      setCrmNewOrigen((prev) => {
        const current = String(prev || "").toLowerCase();
        if (!current || current === "manual" || current === "tarot_celestial" || current === "tarot_orion") {
          return next === "orion" ? "tarot_orion" : "tarot_celestial";
        }
        return prev;
      });
    }
    window.addEventListener("tc-brand-changed", onBrandChanged as EventListener);
    return () => window.removeEventListener("tc-brand-changed", onBrandChanged as EventListener);
  }, []);

  const [crmEtiquetasOpts, setCrmEtiquetasOpts] = useState<any[]>([]);
  const [crmEtiquetasLoading, setCrmEtiquetasLoading] = useState(false);
  const [crmClienteEtiquetasSel, setCrmClienteEtiquetasSel] = useState<string[]>([]);
  const [crmNewEtiquetasSel, setCrmNewEtiquetasSel] = useState<string[]>([]);
  const [crmEtiquetasModalFor, setCrmEtiquetasModalFor] = useState<"" | "ficha" | "nuevo">("");
  const [crmNuevaEtiqueta, setCrmNuevaEtiqueta] = useState("");
  const [crmEtiquetasSaving, setCrmEtiquetasSaving] = useState(false);

  const [crmTarotistasOpts, setCrmTarotistasOpts] = useState<any[]>([]);
  const [crmTarotistasLoading, setCrmTarotistasLoading] = useState(false);
  const [crmTarotistaSendId, setCrmTarotistaSendId] = useState("");
  const [crmSendLoading, setCrmSendLoading] = useState(false);
  const [crmSendMsg, setCrmSendMsg] = useState("");
  const [crmSendMinFree, setCrmSendMinFree] = useState("0");
  const [crmSendMinNormales, setCrmSendMinNormales] = useState("0");
  const [crmReservaTarotistaId, setCrmReservaTarotistaId] = useState("");
  const [crmReservaTarotistaManual, setCrmReservaTarotistaManual] = useState("");
  const [crmReservaFecha, setCrmReservaFecha] = useState("");
  const [crmReservaNota, setCrmReservaNota] = useState("");
  const [crmReservaAvisarCuandoLibre, setCrmReservaAvisarCuandoLibre] = useState(false);
  const [crmReservaLoading, setCrmReservaLoading] = useState(false);
  const [crmReservaMsg, setCrmReservaMsg] = useState("");


  const [crmClienteSelId, setCrmClienteSelId] = useState("");
  const [crmClienteFicha, setCrmClienteFicha] = useState<any>(null);
  const crmReferrals = useCRMReferrals(String(crmClienteFicha?.id || ""));
  const [crmFichaLoading, setCrmFichaLoading] = useState(false);
  const [crmFichaMsg, setCrmFichaMsg] = useState("");

  const [crmEditNombre, setCrmEditNombre] = useState("");
  const [crmEditApellido, setCrmEditApellido] = useState("");
  const [crmEditTelefono, setCrmEditTelefono] = useState("");
  const [crmEditPais, setCrmEditPais] = useState("");
  const [crmEditEmail, setCrmEditEmail] = useState("");
  const [crmEditNotas, setCrmEditNotas] = useState("");
  const [crmEditOrigen, setCrmEditOrigen] = useState("");
  const [crmEditDeuda, setCrmEditDeuda] = useState("0");
  const [crmEditMinFree, setCrmEditMinFree] = useState("0");
  const [crmEditMinNormales, setCrmEditMinNormales] = useState("0");
  const balanceEdited = useRef(false);
  const fichaSaving = useRef(false);
  const fichaFetchVersion = useRef(0);
  const fichaOpenVersion = useRef(0);
  const fichaOpening = useRef(false);
  const visibleClientRef = useRef<string | null>(null);
  visibleClientRef.current = crmClienteFicha?.id || null;
  const [crmSaveLoading, setCrmSaveLoading] = useState(false);

  const [crmNewNombre, setCrmNewNombre] = useState("");
  const [crmNewApellido, setCrmNewApellido] = useState("");
  const [crmNewTelefono, setCrmNewTelefono] = useState("");
  const [crmNewPais, setCrmNewPais] = useState("España");
  const [crmNewEmail, setCrmNewEmail] = useState("");
  const [crmNewNotas, setCrmNewNotas] = useState("");
  const [crmNewDeuda, setCrmNewDeuda] = useState("0");
  const [crmNewMinFree, setCrmNewMinFree] = useState("0");
  const [crmNewMinNormales, setCrmNewMinNormales] = useState("0");

  // COBROS
  const [crmPagos, setCrmPagos] = useState<any[]>([]);
  const [crmPagosLoading, setCrmPagosLoading] = useState(false);
  const [crmPagoImporte, setCrmPagoImporte] = useState("");
  const [crmPagoNotas, setCrmPagoNotas] = useState("");
  const [crmPagoReferencia, setCrmPagoReferencia] = useState("");
  const [crmPagoLoading, setCrmPagoLoading] = useState(false);
  const [crmPagoMsg, setCrmPagoMsg] = useState("");
  const [crmPagoPendienteConfirmacion, setCrmPagoPendienteConfirmacion] = useState(false);

  // NOTAS CON AUTOR
  const [crmNotes, setCrmNotes] = useState<any[]>([]);
  const [crmNotesLoading, setCrmNotesLoading] = useState(false);
  const notesRequestSeq = useRef(0);
  const [crmNotesMsg, setCrmNotesMsg] = useState("");
  const [crmNewNote, setCrmNewNote] = useState("");
  const [crmSavingNote, setCrmSavingNote] = useState(false);
  const [crmEditingNoteId, setCrmEditingNoteId] = useState("");
  const [crmEditingNoteText, setCrmEditingNoteText] = useState("");
  const crmNewNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const crmEditNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const [crmUpdatingNote, setCrmUpdatingNote] = useState(false);
  const [crmPinningNoteId, setCrmPinningNoteId] = useState("");
  const [crmRegistrarOpen, setCrmRegistrarOpen] = useState(false);
  const [crmMollieOpen, setCrmMollieOpen] = useState(false);
  const [crmPaymentAccount, setCrmPaymentAccount] = useState<"legacy" | "leonaris">("legacy");
  const [crmNotesExpanded, setCrmNotesExpanded] = useState(false);

  async function getTokenOrLogin() {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      window.location.href = "/login";
      return "";
    }
    return token;
  }

  async function loadRankSummary(silent = false) {
    try {
      if (!silent) {
        setCrmRankLoading(true);
        setCrmRankMsg("");
      }
      const token = await getTokenOrLogin();
      if (!token) return;
      const request = silent ? backgroundFetch : fetch;
      const r = await request("/api/admin/client-ranks/summary", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);
      setCrmRankSummary(j?.summary || null);
      if (!silent) setCrmRankMsg("✅ Rangos de 30 días cargados.");
    } catch (e: any) {
      if (!silent) setCrmRankMsg(`❌ ${e?.message || "Error cargando rangos"}`);
    } finally {
      if (!silent) setCrmRankLoading(false);
    }
  }

  async function recalculateClientRanks() {
    try {
      setCrmRankLoading(true);
      setCrmRankMsg("");
      const token = await getTokenOrLogin();
      if (!token) return;
      const r = await fetch("/api/admin/client-ranks/recalculate", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);
      const rangos = j?.rangos || {};
      setCrmRankSummary({
        totalConRango: Number(j?.clientes_actualizados || 0),
        bronce: Number(rangos?.bronce || 0),
        plata: Number(rangos?.plata || 0),
        oro: Number(rangos?.oro || 0),
        gastoMesAnterior: Number(j?.gastoMesAnterior || 0),
        comprasMesAnterior: Number(j?.comprasMesAnterior || 0),
      });
      setCrmRankMsg(`✅ Rangos recalculados. ${Number(j?.clientes_actualizados || 0)} clientes actualizados.`);
      await searchCRM(true);
      if (crmClienteSelId || crmClienteFicha?.id) {
        await openCRMFicha(String(crmClienteSelId || crmClienteFicha?.id || ""));
      }
    } catch (e: any) {
      setCrmRankMsg(`❌ ${e?.message || "Error recalculando rangos"}`);
    } finally {
      setCrmRankLoading(false);
    }
  }

  function sortNotes(rows: any[]) {
    return [...(rows || [])].sort((a: any, b: any) => {
      const ap = a?.is_pinned ? 1 : 0;
      const bp = b?.is_pinned ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return String(b?.created_at || "").localeCompare(String(a?.created_at || ""));
    });
  }

  function getEtiquetasSeleccionadas(target: "ficha" | "nuevo") {
    return target === "ficha" ? crmClienteEtiquetasSel : crmNewEtiquetasSel;
  }

  function setEtiquetasSeleccionadas(target: "ficha" | "nuevo", values: string[]) {
    if (target === "ficha") {
      setCrmClienteEtiquetasSel(values);
      return;
    }
    setCrmNewEtiquetasSel(values);
  }

  function toggleEtiquetaSeleccion(target: "ficha" | "nuevo", etiquetaId: string) {
    const list = getEtiquetasSeleccionadas(target);
    const next = list.includes(etiquetaId)
      ? list.filter((x) => x !== etiquetaId)
      : [...list, etiquetaId];
    setEtiquetasSeleccionadas(target, next);
  }

  function openEtiquetasModal(target: "ficha" | "nuevo") {
    setCrmEtiquetasModalFor(target);
    setCrmNuevaEtiqueta("");
  }

  function closeEtiquetasModal() {
    setCrmEtiquetasModalFor("");
    setCrmNuevaEtiqueta("");
  }

  async function createCRMEtiquetaDesdeModal() {
    const nombre = crmNuevaEtiqueta.trim();
    if (!nombre) return;

    try {
      setCrmEtiquetasSaving(true);
      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/etiquetas/crear", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ nombre }),
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);

      const etiqueta = j?.etiqueta;
      if (!etiqueta?.id) return;

      setCrmEtiquetasOpts((prev) => {
        const exists = prev.some((x: any) => String(x?.id) === String(etiqueta.id));
        return exists ? prev : [...prev, etiqueta].sort((a: any, b: any) => String(a?.nombre || "").localeCompare(String(b?.nombre || "")));
      });

      if (crmEtiquetasModalFor) {
        toggleEtiquetaSeleccion(crmEtiquetasModalFor, String(etiqueta.id));
      }
      setCrmNuevaEtiqueta("");
    } catch (e) {
      console.error("ERROR CREANDO ETIQUETA CRM", e);
    } finally {
      setCrmEtiquetasSaving(false);
    }
  }

  async function saveEtiquetasCliente(clienteId?: string) {
    const targetId = String(clienteId || crmClienteSelId || crmClienteFicha?.id || "").trim();
    if (!targetId) return;

    try {
      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/clientes/etiquetas/update", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cliente_id: targetId,
          etiquetas: crmClienteEtiquetasSel,
        }),
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);

      await Promise.all([loadEtiquetasCliente(targetId), loadCRMEtiquetas()]);
    } catch (e) {
      console.error("ERROR GUARDANDO ETIQUETAS CLIENTE", e);
      throw e;
    }
  }

  async function loadCRMEtiquetas() {
    try {
      setCrmEtiquetasLoading(true);

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/etiquetas/listar", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) {
        throw new Error(j?.error || `HTTP ${j?._status || r.status}`);
      }

      setCrmEtiquetasOpts(Array.isArray(j.etiquetas) ? j.etiquetas : []);
    } catch (e) {
      console.error("ERROR CARGANDO ETIQUETAS CRM", e);
      setCrmEtiquetasOpts([]);
    } finally {
      setCrmEtiquetasLoading(false);
    }
  }

  async function loadEtiquetasCliente(clienteId: string) {
    if (!clienteId) {
      setCrmClienteEtiquetasSel([]);
      return;
    }

    try {
      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch(`/api/crm/clientes/etiquetas/get?cliente_id=${encodeURIComponent(clienteId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);

      const ids = Array.isArray(j.etiquetas)
        ? j.etiquetas.map((x: any) => String(x?.id || x?.etiqueta_id || "")).filter(Boolean)
        : [];

      setCrmClienteEtiquetasSel(ids);
    } catch (e) {
      console.error("ERROR CARGANDO ETIQUETAS CLIENTE", e);
      setCrmClienteEtiquetasSel([]);
    }
  }

  async function loadCRMTarotistas() {
    try {
      setCrmTarotistasLoading(true);

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/call-popups/enviar", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) {
        throw new Error(j?.error || `HTTP ${j?._status || r.status}`);
      }

      const tarotistas = Array.isArray(j.tarotistas) ? j.tarotistas : [];
      setCrmTarotistasOpts(tarotistas);

      setCrmTarotistaSendId((prev) => {
        if (prev && tarotistas.some((t: any) => String(t.id) === String(prev))) return prev;
        return "";
      });
    } catch (e) {
      console.error("ERROR CARGANDO TAROTISTAS CRM", e);
      setCrmTarotistasOpts([]);
    } finally {
      setCrmTarotistasLoading(false);
    }
  }

  useEffect(() => {
    loadCRMEtiquetas();
    loadCRMTarotistas();
    loadFreshLeads();
    loadRankSummary(true);
    if (rankFromUrl) {
      setCrmRankFilter(rankFromUrl);
      searchCRM(true, rankFromUrl);
    } else {
      searchCRM(true);
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      loadFreshLeads(true);
      loadRankSummary(true);
    }, 180_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const nextRank = rankFromUrl;
    if (nextRank === crmRankFilter) return;
    setCrmRankFilter(nextRank);
    searchCRM(true, nextRank);
  }, [rankFromUrl]);

  useEffect(() => {
    function onOpenCliente(e: any) {
      const id = e?.detail?.id;
      if (id) openCRMFicha(String(id));
    }

    async function onOpenPhone(e: any) {
      const phone = String(e?.detail?.phone || "").trim();
      const mode = String(e?.detail?.mode || "lookup");
      if (!phone) return;

      setCrmPhoneFilter(phone);
      const searchRequest = ++crmSearchRequestSeq.current;
      const snapshotVersion = crmRowSnapshotSeq.current;
      setCrmLoading(false);

      try {
        const token = await getTokenOrLogin();
        if (!token) return;
        const r = await fetch(`/api/crm/clientes/buscar?telefono=${encodeURIComponent(phone)}&marca=${encodeURIComponent(getActiveBrand())}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const j = await safeJson(r);
        if (searchRequest !== crmSearchRequestSeq.current || !j?._ok || !j?.ok) return;
        const clientes = Array.isArray(j?.clientes) ? j.clientes : [];
        setCrmNextCursor(null);
        crmSearchQueryRef.current = "";
        setCrmPriorityTag("");
        applyCrmSearchRows(clientes, snapshotVersion);
        setCrmMsg(`Resultados: ${clientes.length}`);
        if (clientes.length === 1 && mode !== "new") {
          await openCRMFicha(String(clientes[0].id));
        }
      } catch {
        // noop
      }
    }

    window.addEventListener("crm-open-cliente", onOpenCliente);
    window.addEventListener("crm-open-phone", onOpenPhone);
    return () => {
      window.removeEventListener("crm-open-cliente", onOpenCliente);
      window.removeEventListener("crm-open-phone", onOpenPhone);
    };
  }, []);

  useEffect(() => {
    const openClienteId = String(searchParams?.get("open_cliente_id") || searchParams?.get("cliente") || "").trim();
    const phoneFromUrl = String(searchParams?.get("telefono") || "").trim();

    if (openClienteId) {
      void openCRMFicha(openClienteId);
      return;
    }

    if (!phoneFromUrl) return;

    setCrmPhoneFilter(phoneFromUrl);
    const searchRequest = ++crmSearchRequestSeq.current;
    const snapshotVersion = crmRowSnapshotSeq.current;
    setCrmLoading(false);

    void (async () => {
      try {
        const token = await getTokenOrLogin();
        if (!token) return;
        const r = await fetch(`/api/crm/clientes/buscar?telefono=${encodeURIComponent(phoneFromUrl)}&marca=${encodeURIComponent(getActiveBrand())}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const j = await safeJson(r);
        if (searchRequest !== crmSearchRequestSeq.current || !j?._ok || !j?.ok) return;
        setCrmNextCursor(null);
        crmSearchQueryRef.current = "";
        setCrmPriorityTag("");
        applyCrmSearchRows(j.clientes || [], snapshotVersion);
        setCrmMsg(`Resultados: ${(j.clientes || []).length}`);
      } catch {
        // noop
      }
    })();
  }, [searchParams]);

  useEffect(() => {
    if (!crmClienteSelId) return;

    try {
      const raw = sessionStorage.getItem("crm_pago_paypal_draft");
      if (!raw) return;

      const draft = JSON.parse(raw);
      if (String(draft?.cliente_id || "") !== String(crmClienteSelId)) return;

      if (draft?.importe && !crmPagoImporte) {
        setCrmPagoImporte(String(draft.importe));
      }
      if (typeof draft?.notas === "string" && !crmPagoNotas) {
        setCrmPagoNotas(draft.notas);
      }
      if (typeof draft?.referencia_externa === "string" && !crmPagoReferencia) {
        setCrmPagoReferencia(draft.referencia_externa);
      }

      setCrmPagoPendienteConfirmacion(true);
      setCrmPagoMsg("ℹ️ He recuperado el borrador del cobro de PayPal para este cliente. Pega la referencia y pulsa 'Confirmar pago' o 'Pago erróneo'.");
    } catch {}
  }, [crmClienteSelId]);


  async function loadFreshLeads(silent = false) {
    try {
      if (!silent) {
        setCrmFreshLeadsLoading(true);
        setCrmFreshLeadsMsg("");
      }

      const token = await getTokenOrLogin();
      if (!token) return;

      const request = silent ? backgroundFetch : fetch;
      const r = await request("/api/crm/leads/recent?limit=6&minutes=240", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);

      const leads = Array.isArray(j?.leads) ? j.leads : [];
      setCrmFreshLeads(leads);
      if (!silent) {
        setCrmFreshLeadsMsg(leads.length ? `Leads calientes: ${leads.length}` : "No hay leads recientes sin contactar");
      }
    } catch (e: any) {
      if (!silent) setCrmFreshLeadsMsg(`❌ ${e?.message || "Error cargando leads"}`);
      setCrmFreshLeads([]);
    } finally {
      if (!silent) setCrmFreshLeadsLoading(false);
    }
  }

  async function markLeadAsContacted(clienteId: string) {
    const id = String(clienteId || "").trim();
    if (!id) return;

    try {
      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/leads/contacted", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cliente_id: id }),
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);

      setCrmFreshLeads((prev) => prev.filter((lead: any) => String(lead?.id || "") !== id));
      setCrmFreshLeadsMsg("✅ Lead marcado como contactado");

      if (String(crmClienteSelId || crmClienteFicha?.id || "") === id) {
        await openCRMFicha(id);
      }
    } catch (e: any) {
      setCrmFreshLeadsMsg(`❌ ${e?.message || "Error marcando lead"}`);
    }
  }

  function rankLabel(rank: "" | "bronce" | "plata" | "oro" | "diamante") {
    if (rank === "diamante") return "Diamante";
    if (rank === "oro") return "Oro";
    if (rank === "plata") return "Plata";
    if (rank === "bronce") return "Bronce";
    return "Todos";
  }

  async function openRankClients(rank: "bronce" | "plata" | "oro" | "diamante") {
    setCrmRankFilter(rank);
    setCrmReferralCode("");

    try {
      const basePath = mode === "central" ? "/panel-central" : "/admin";
      router.replace(`${basePath}?tab=crm&rango=${encodeURIComponent(rank)}`);
    } catch {}

    await searchCRM(false, rank, false, "");

    try {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {}
  }

  async function clearRankClientsFilter() {
    setCrmRankFilter("");

    try {
      const basePath = mode === "central" ? "/panel-central" : "/admin";
      router.replace(`${basePath}?tab=crm`);
    } catch {}

    await searchCRM(false, "");
  }

  async function searchCRM(silent = false, forcedRank: typeof crmRankFilter = crmRankFilter, append = false, referralCode = crmReferralCode.trim()) {
    if (append && crmNextCursor === null) return;
    const q = crmQuery.trim();
    const telefono = crmPhoneFilter.trim();
    const etiqueta = crmTagFilter.trim();
    const pais = crmCountryFilter.trim();
    const searchRequest = ++crmSearchRequestSeq.current;
    const snapshotVersion = crmRowSnapshotSeq.current;

    try {
      setCrmLoading(!silent);
      if (!silent) {
        setCrmMsg("");
        if (referralCode && !append) {
          setCrmRows([]);
          setCrmNextCursor(null);
          setCrmPriorityTag("");
        }
      }

      const token = await getTokenOrLogin();
      if (!token) return;

      let params = new URLSearchParams();
      params.set("marca", activeBrand);
      if (referralCode) {
        params.set("codigo_referido", referralCode);
      } else {
        if (q) params.set("q", q);
        if (telefono) params.set("telefono", telefono);
        if (etiqueta) {
          params.set("etiqueta", etiqueta);
          params.set("tag", etiqueta);
        }
        if (pais) params.set("pais", pais);
        if (crmWebFilter !== "todos") params.set("web_filter", crmWebFilter);
        if (forcedRank) params.set("rango", forcedRank);
      }

      if (append) {
        params = new URLSearchParams(crmSearchQueryRef.current);
        params.set("cursor", String(crmNextCursor));
      }
      const querySnapshot = append ? crmSearchQueryRef.current : params.toString();
      const url = `/api/crm/clientes/buscar?${params.toString()}`;
      const r = await fetch(url, {
  headers: { Authorization: `Bearer ${token}` },
  cache: "no-store",
});

      const j = await safeJson(r);
      if (searchRequest !== crmSearchRequestSeq.current) return;

      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);

      const received = Array.isArray(j.clientes) ? j.clientes : [];
      const rows = append ? Array.from(new Map([...crmRows, ...received].map(row => [String(row.id), row])).values()) : received;
      applyCrmSearchRows(rows, snapshotVersion);
      crmSearchQueryRef.current = querySnapshot;
      setCrmPriorityTag(new URLSearchParams(querySnapshot).get("etiqueta") || "");
      const next = j.has_more && typeof j.next_cursor === "string" && j.next_cursor ? j.next_cursor : null;
      setCrmNextCursor(next);
      if (referralCode && !rows.length) setCrmMsg("No se encontró un cliente con ese código de referido.");
      else setCrmMsg(`Resultados cargados: ${rows.length}${next !== null ? " · Hay más clientes; pulsa Cargar más clientes." : ""}`);
    } catch (e: any) {
      if (searchRequest !== crmSearchRequestSeq.current) return;
      // Preserve the last confirmed rows if a background read fails.
      setCrmMsg(`❌ ${e?.message || "Error"}`);
    } finally {
      if (searchRequest === crmSearchRequestSeq.current) setCrmLoading(false);
    }
  }

  useEffect(() => {
    crmSearchRefreshRef.current = () => {
      if (crmRows.length > 0 || crmQuery.trim() || crmPhoneFilter.trim() || crmReferralCode.trim() || crmTagFilter.trim() || crmCountryFilter.trim()) {
        void searchCRM(true);
      }
    };
  });

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const channel = sb
      .channel(`crm-effective-ranks-${mode}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "client_rank_overrides" }, () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => crmSearchRefreshRef.current(), 250);
      })
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      void sb.removeChannel(channel);
    };
  }, [mode]);

  // Al vencer una intervención no hay un evento de base de datos. Programamos una
  // única recarga para la fecha de expiración más próxima del listado visible.
  useEffect(() => {
    const now = Date.now();
    const nextExpiry = crmRows
      .map((row: any) => row?.has_manual_override && row?.override_expires_at ? new Date(row.override_expires_at).getTime() : NaN)
      .filter((value: number) => Number.isFinite(value) && value > now)
      .sort((a: number, b: number) => a - b)[0];
    if (!nextExpiry) return;
    const timer = setTimeout(() => crmSearchRefreshRef.current(), Math.min(nextExpiry - now + 250, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [crmRows]);

  useEffect(() => {
    if (!brandAutoSearchRef.current) {
      brandAutoSearchRef.current = true;
      return;
    }

    searchCRM(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBrand]);

  async function importCRM() {
    try {
      setCrmImportLoading(true);
      setCrmMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/admin/crm/import", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);

      setCrmMsg(j.message || "✅ Importación CRM lanzada correctamente.");
    } catch (e: any) {
      setCrmMsg(`❌ ${e?.message || "Error al importar CRM"}`);
    } finally {
      setCrmImportLoading(false);
    }
  }

  async function createCRMClient() {
    if (!crmNewNombre.trim()) {
      setCrmCreateMsg("⚠️ El nombre es obligatorio");
      return;
    }

    if (!crmNewTelefono.trim()) {
      setCrmCreateMsg("⚠️ El teléfono es obligatorio");
      return;
    }

    try {
      setCrmCreateLoading(true);
      setCrmCreateMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/clientes/crear", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          nombre: crmNewNombre.trim(),
          apellido: crmNewApellido.trim(),
          telefono: crmNewTelefono.trim(),
          pais: crmNewPais.trim() || "España",
          email: crmNewEmail.trim(),
          notas: crmNewNotas.trim(),
          origen: crmNewOrigen.trim() || (getActiveBrand() === "orion" ? "tarot_orion" : "tarot_celestial"),
          deuda_pendiente: Number(String(crmNewDeuda).replace(",", ".")) || 0,
          minutos_free_pendientes: Number(String(crmNewMinFree).replace(",", ".")) || 0,
          minutos_normales_pendientes: Number(String(crmNewMinNormales).replace(",", ".")) || 0,
          etiquetas: crmNewEtiquetasSel,
          brand: getActiveBrand(),
        }),
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);

      const cross = j?.cross_brand_warning;
      if (cross) {
        const otherLabel = cross.brand === "orion" ? "Orion" : "Celestial";
        const tags = Array.isArray(cross.etiquetas) && cross.etiquetas.length
          ? ` Etiquetas en ${otherLabel}: ${cross.etiquetas.join(", ")}.`
          : ` No tiene etiquetas en ${otherLabel}.`;
        setCrmCreateMsg(`⚠️ Cliente creado. Este teléfono ya era cliente de Tarot ${otherLabel}.${tags}`);
      } else {
        setCrmCreateMsg("✅ Cliente creado correctamente");
      }
      setCrmNewNombre("");
      setCrmNewApellido("");
      setCrmNewTelefono("");
      setCrmNewPais("España");
      setCrmNewEmail("");
      setCrmNewNotas("");
      setCrmNewOrigen("manual");
      setCrmNewDeuda("0");
      setCrmNewMinFree("0");
      setCrmNewMinNormales("0");
      setCrmNewEtiquetasSel([]);
      setMostrarNuevoCliente(false);

      await searchCRM();
    } catch (e: any) {
      setCrmCreateMsg(`❌ ${e?.message || "Error al crear cliente"}`);
    } finally {
      setCrmCreateLoading(false);
    }
  }

  function clearCRMFilters() {
    ++crmSearchRequestSeq.current;
    setCrmLoading(false);
    setCrmNextCursor(null);
    crmSearchQueryRef.current = "";
    setCrmPriorityTag("");
    setCrmQuery("");
    setCrmTagFilter("");
    setCrmPhoneFilter("");
    setCrmReferralCode("");
    setCrmCountryFilter("");
    setCrmWebFilter("todos");
    setCrmRows([]);
    setCrmMsg("");
  }

  function closeCRMFicha() {
    ++fichaFetchVersion.current;
    ++fichaOpenVersion.current;
    fichaOpening.current = false;
    setCrmFichaLoading(false);
    ++notesRequestSeq.current;
    setCrmClienteSelId("");
    setCrmClienteFicha(null);
    setCrmFichaMsg("");
    setCrmSendMsg("");
    setCrmTarotistaSendId("");
    setCrmSendMinFree("0");
    setCrmSendMinNormales("0");
    setCrmReservaTarotistaId("");
    setCrmReservaTarotistaManual("");
    setCrmReservaFecha("");
    setCrmReservaNota("");
    setCrmReservaLoading(false);
    setCrmReservaMsg("");
    setCrmEditNombre("");
    setCrmEditApellido("");
    setCrmEditTelefono("");
    setCrmEditPais("");
    setCrmEditEmail("");
    setCrmEditNotas("");
    setCrmEditOrigen("");
    setCrmEditDeuda("0");
    setCrmEditMinFree("0");
    setCrmEditMinNormales("0");
    setCrmPagos([]);
    setCrmPagosLoading(false);
    setCrmPagoImporte("");
    setCrmPagoNotas("");
    setCrmPagoReferencia("");
    setCrmPagoLoading(false);
    setCrmPagoMsg("");
    setCrmPagoPendienteConfirmacion(false);
    setCrmNotes([]);
    setCrmNotesLoading(false);
    setCrmNotesMsg("");
    setCrmNewNote("");
    setCrmSavingNote(false);
    setCrmEditingNoteId("");
    setCrmEditingNoteText("");
    setCrmUpdatingNote(false);
    setCrmPinningNoteId("");
    setCrmRegistrarOpen(false);
    setCrmNotesExpanded(false);
    setCrmClienteEtiquetasSel([]);
    setCrmEtiquetasModalFor("");
    setCrmNuevaEtiqueta("");
  }

  async function loadPagosCliente(clienteId: string) {
    if (!clienteId) {
      setCrmPagos([]);
      return;
    }

    try {
      setCrmPagosLoading(true);
      setCrmPagoMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch(`/api/crm/pagos/listar?cliente_id=${encodeURIComponent(clienteId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);

      setCrmPagos(Array.isArray(j.pagos) ? j.pagos : []);
    } catch (e) {
      console.error("ERROR CARGANDO PAGOS CLIENTE", e);
      setCrmPagos([]);
    } finally {
      setCrmPagosLoading(false);
    }
  }

  async function loadNotasCliente(clienteId: string) {
    const request = ++notesRequestSeq.current;
    if (!clienteId) {
      setCrmNotes([]);
      return;
    }

    // Nunca desmontar las notas visibles durante una actualización en segundo plano.
    // Esto preserva el scroll, el texto que se está editando y "Ver las demás notas".
    try {
      setCrmNotesMsg("");
      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch(`/api/crm/clientes/notas/listar?cliente_id=${encodeURIComponent(clienteId)}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);
      if (request !== notesRequestSeq.current) return;
      setCrmNotes(sortNotes(Array.isArray(j.notas) ? j.notas : []));
    } catch (e) {
      if (request === notesRequestSeq.current) {
        console.error("ERROR CARGANDO NOTAS CLIENTE", e);
        setCrmNotesMsg("No se pudieron actualizar las notas. Se conserva lo que estabas leyendo.");
      }
    } finally {
      if (request === notesRequestSeq.current) setCrmNotesLoading(false);
    }
  }

  async function createCRMNote() {
    const clienteId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();
    if (!clienteId) {
      setCrmNotesMsg("⚠️ Primero abre una ficha de cliente");
      return;
    }

    if (!crmNewNote.trim()) {
      setCrmNotesMsg("⚠️ Escribe una nota");
      return;
    }

    try {
      setCrmSavingNote(true);
      setCrmNotesMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/clientes/notas/crear", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cliente_id: clienteId,
          texto: crmNewNote.trim(),
        }),
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);

      setCrmNewNote("");
      setCrmNotesMsg("✅ Nota guardada");
      await loadNotasCliente(clienteId);
    } catch (e: any) {
      setCrmNotesMsg(`❌ ${e?.message || "Error guardando nota"}`);
    } finally {
      setCrmSavingNote(false);
    }
  }

  function startEditCRMNote(note: any) {
    if (note?.ruleta_spin_id) return;
    setCrmEditingNoteId(String(note?.id || ""));
    setCrmEditingNoteText(String(note?.texto || ""));
    setCrmNotesMsg("");
  }

  function cancelEditCRMNote() {
    setCrmEditingNoteId("");
    setCrmEditingNoteText("");
  }

  function applyBoldToNewNote() {
    const el = crmNewNoteRef.current;
    const next = applyBoldToValue(crmNewNote, el?.selectionStart ?? crmNewNote.length, el?.selectionEnd ?? crmNewNote.length);
    setCrmNewNote(next);
    setTimeout(() => el?.focus(), 0);
  }

  function applyBoldToEditingNote() {
    const el = crmEditNoteRef.current;
    const next = applyBoldToValue(crmEditingNoteText, el?.selectionStart ?? crmEditingNoteText.length, el?.selectionEnd ?? crmEditingNoteText.length);
    setCrmEditingNoteText(next);
    setTimeout(() => el?.focus(), 0);
  }

  async function updateCRMNote(noteId: string) {
    if (!noteId) return;
    if (!crmEditingNoteText.trim()) {
      setCrmNotesMsg("⚠️ La nota no puede estar vacía");
      return;
    }
    try {
      setCrmUpdatingNote(true);
      setCrmNotesMsg("");
      const token = await getTokenOrLogin();
      if (!token) return;
      const r = await fetch("/api/crm/clientes/notas/update", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: noteId,
          texto: crmEditingNoteText.trim(),
        }),
      });
      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);
      setCrmNotesMsg("✅ Nota actualizada");
      cancelEditCRMNote();
      await loadNotasCliente(String(crmClienteFicha?.id || crmClienteSelId || ""));
    } catch (e: any) {
      setCrmNotesMsg(`❌ ${e?.message || "Error actualizando nota"}`);
    } finally {
      setCrmUpdatingNote(false);
    }
  }

  async function togglePinCRMNote(note: any) {
    const noteId = String(note?.id || "");
    const clienteId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();
    if (!noteId || !clienteId) return;
    try {
      setCrmPinningNoteId(noteId);
      setCrmNotesMsg("");
      const token = await getTokenOrLogin();
      if (!token) return;
      const r = await fetch("/api/crm/clientes/notas/pin", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: noteId,
          is_pinned: !Boolean(note?.is_pinned),
        }),
      });
      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);
      setCrmNotesMsg(!Boolean(note?.is_pinned) ? "✅ Nota anclada" : "✅ Nota desanclada");
      await loadNotasCliente(clienteId);
    } catch (e: any) {
      setCrmNotesMsg(`❌ ${e?.message || "Error anclando nota"}`);
    } finally {
      setCrmPinningNoteId("");
    }
  }

  const liveCrmBalance = useRef({ cliente: crmClienteFicha, free: crmEditMinFree, normal: crmEditMinNormales });
  liveCrmBalance.current = { cliente: crmClienteFicha, free: crmEditMinFree, normal: crmEditMinNormales };
  async function refreshCrmBenefits(): Promise<boolean> {
    if (fichaOpening.current || fichaSaving.current) return false;
    const requestVersion = ++fichaFetchVersion.current;
    const clientId = String(liveCrmBalance.current.cliente?.id || "");
    if (!clientId) return false;
    const token = await getTokenOrLogin();
    if (!token) return false;
    try {
      const response = await fetch("/api/crm/clientes/ficha?id=" + encodeURIComponent(clientId), {
        headers: { Authorization: "Bearer " + token }, cache: "no-store",
      });
      const json = await safeJson(response);
      if (!json?.ok || !json?.cliente) return false;
      if (visibleClientRef.current !== clientId || requestVersion !== fichaFetchVersion.current) return false;
      const current = json.cliente;
      if (String(current.id || "") !== clientId) return false;
      // Rank and its rolling totals can change without touching crm_clientes.updated_at.
      // Copy only server-owned rank fields; editable client details stay in their drafts.
      const rankPatch: Record<string, unknown> = {};
      for (const key of [
        "rango_actual", "rango_efectivo", "rango_automatico", "rango_intervencion",
        "rango_gasto_mes_anterior", "rango_compras_mes_anterior", "rango_actual_desde", "rango_actual_hasta",
        "has_manual_override", "override_type", "override_starts_at", "override_expires_at", "override_reason",
      ]) {
        if (Object.prototype.hasOwnProperty.call(current, key)) rankPatch[key] = current[key];
      }
      if (Object.prototype.hasOwnProperty.call(current, "rango_intervencion")) {
        const intervention = current.rango_intervencion;
        Object.assign(rankPatch, {
          has_manual_override: Boolean(intervention),
          override_type: intervention?.intervention_type || null,
          override_starts_at: intervention?.starts_at || null,
          override_expires_at: intervention?.ends_at || null,
          override_reason: intervention?.reason || null,
        });
      }
      const latest = liveCrmBalance.current;
      const beforeFree = Number(latest.cliente?.minutos_free_pendientes || 0);
      const beforeNormal = Number(latest.cliente?.minutos_normales_pendientes || 0);
      const changed = Number(current.minutos_free_pendientes || 0) !== beforeFree
        || Number(current.minutos_normales_pendientes || 0) !== beforeNormal;
      // Un movimiento confirmado (también de otra central) sustituye al borrador
      // anterior. Solo conservar la edición mientras el saldo real no cambie.
      if (!balanceEdited.current || changed) {
        balanceEdited.current = false;
        setCrmEditMinFree(String(current.minutos_free_pendientes ?? 0));
        setCrmEditMinNormales(String(current.minutos_normales_pendientes ?? 0));
      }
      // Keep the badge, benefit card and result row on the same server snapshot.
      // Notes/history and manual minute edits remain governed by their existing guards.
      setCrmClienteFicha((previous: any) => {
        if (previous?.id !== clientId) return previous;
        const rankChanged = Object.entries(rankPatch).some(([key, value]) => JSON.stringify(previous[key]) !== JSON.stringify(value));
        if (!changed && Number(previous?.puntos || 0) === Number(current.puntos || 0)
            && previous?.updated_at === current.updated_at && !rankChanged
            && JSON.stringify(previous.free_passes) === JSON.stringify(current.free_passes)
            && JSON.stringify(previous.benefit_labels) === JSON.stringify(current.benefit_labels)) return previous;
        return { ...previous, ...rankPatch, free_passes: current.free_passes,
          benefit_labels: current.benefit_labels, benefit_policy_version: current.benefit_policy_version,
          puntos: current.puntos,
          minutos_free_pendientes: current.minutos_free_pendientes,
          minutos_normales_pendientes: current.minutos_normales_pendientes,
          updated_at: current.updated_at };
      });
      syncCrmResultSnapshot(current, rankPatch);
      return true;
    } catch (error) {
      console.error("Error refrescando saldo real del CRM", error);
      return false;
    }
  }

  useRouletteSignal(sb, crmClienteFicha?.id, refreshCrmBenefits);
  const refreshBenefitsRef = useRef(refreshCrmBenefits);
  refreshBenefitsRef.current = refreshCrmBenefits;
  useEffect(() => {
    const renewal = crmClienteFicha?.free_passes?.renews_at;
    if (!renewal) return;
    const expiry = crmClienteFicha?.free_passes?.eligible ? crmClienteFicha?.free_passes?.eligible_until : null;
    const target = Math.min(Date.parse(renewal), expiry ? Date.parse(expiry) : Infinity);
    let timer: ReturnType<typeof setTimeout>;
    // Browsers cap timers at ~24 days; re-arm until the 30-day renewal.
    const arm = () => {
      timer = setTimeout(() => {
        if (Date.now() >= target) void refreshBenefitsRef.current();
        else arm();
      }, Math.min(2147483647, Math.max(1000, target - Date.now() + 1000)));
    };
    arm();
    return () => clearTimeout(timer);
  }, [crmClienteFicha?.id, crmClienteFicha?.free_passes?.renews_at, crmClienteFicha?.free_passes?.eligible_until, crmClienteFicha?.free_passes?.eligible]);


  async function openCRMFicha(id: string): Promise<boolean> {
    if (!id) return false;
    const openVersion = ++fichaOpenVersion.current;
    // Solo cambiar de cliente puede reiniciar el historial visible.
    // Una actualización de saldo NUNCA debe reconstruir las notas.
    if (id !== visibleClientRef.current) {
      ++notesRequestSeq.current;
      setCrmNotes([]);
      setCrmNotesExpanded(false);
      setCrmNotesLoading(true);
    }
    const requestVersion = ++fichaFetchVersion.current;
    fichaOpening.current = true;
    balanceEdited.current = false;

    try {
      setCrmFichaLoading(true);
      setCrmFichaMsg("");
      setCrmSendMsg("");
      setCrmPagoMsg("");
      setCrmClienteSelId(id);

      const token = await getTokenOrLogin();
      if (!token) return false;

      const r = await fetch(`/api/crm/clientes/ficha?id=${encodeURIComponent(id)}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}` },
      });

      const j = await safeJson(r);
      if (requestVersion !== fichaFetchVersion.current) return false;
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status}`);

      const c = j.cliente;
      if (String(c?.id || "") !== id) throw new Error("La ficha recibida no corresponde al cliente seleccionado");
      syncCrmResultSnapshot(c);
      setCrmClienteFicha(c);
      setCrmClienteSelId(String(c?.id || id || ""));
      setCrmEditNombre(String(c?.nombre || ""));
      setCrmEditApellido(String(c?.apellido || ""));
      setCrmEditTelefono(String(c?.telefono || ""));
      setCrmEditPais(String(c?.pais || ""));
      setCrmEditEmail(String(c?.email || ""));
      setCrmEditNotas(String(c?.notas || ""));
      setCrmEditOrigen(String(c?.origen || ""));
      setCrmEditDeuda(String(c?.deuda_pendiente ?? 0));
      setCrmEditMinFree(String(c?.minutos_free_pendientes ?? 0));
      setCrmEditMinNormales(String(c?.minutos_normales_pendientes ?? 0));
      setCrmSendMinFree(String(c?.minutos_free_pendientes ?? 0));
      setCrmSendMinNormales(String(c?.minutos_normales_pendientes ?? 0));

      const etiquetasFichaRaw =
        c?.etiquetas ||
        c?.tags ||
        c?.labels ||
        c?.crm_tags ||
        c?.crm_etiquetas ||
        [];
      const etiquetasFichaIds = Array.isArray(etiquetasFichaRaw)
        ? etiquetasFichaRaw
            .map((x: any) =>
              typeof x === "string"
                ? x
                : String(x?.id || x?.etiqueta_id || x?.tag_id || "")
            )
            .filter(Boolean)
        : [];
      setCrmClienteEtiquetasSel(etiquetasFichaIds);

      await Promise.all([
        loadPagosCliente(String(c?.id || id || "")),
        loadNotasCliente(String(c?.id || id || "")),
        loadEtiquetasCliente(String(c?.id || id || "")),
      ]);
      return requestVersion === fichaFetchVersion.current;
    } catch (e: any) {
      console.error("ERROR FICHA", e);
      if (requestVersion !== fichaFetchVersion.current) return false;
      // A failed reload must retain the balance confirmed by the write.
      if (visibleClientRef.current !== id) setCrmClienteFicha(null);
      setCrmFichaMsg(`❌ ${e?.message || "Error cargando ficha"}`);
      return false;
    } finally {
      // Guardar o registrar una llamada invalida lecturas, pero no puede dejar
      // la apertura bloqueada. Solo otra apertura/cierre es su propietario.
      if (openVersion === fichaOpenVersion.current) {
        fichaOpening.current = false;
        setCrmFichaLoading(false);
      }
    }
  }

  async function saveCRMFicha() {
    if (!crmClienteSelId || fichaSaving.current) return;
    const targetId = crmClienteSelId;
    // Capturar lo visible al pulsar Guardar, antes de cualquier espera.
    const payload = {
      id: targetId,
      minutos_free_pendientes: Number(String(crmEditMinFree).replace(",", ".")) || 0,
      minutos_normales_pendientes: Number(String(crmEditMinNormales).replace(",", ".")) || 0,
      nombre: crmEditNombre, apellido: crmEditApellido, telefono: crmEditTelefono,
      pais: crmEditPais, email: crmEditEmail, notas: crmEditNotas, origen: crmEditOrigen,
      deuda_pendiente: Number(String(crmEditDeuda).replace(",", ".")) || 0,
    };
    fichaSaving.current = true;
    ++fichaFetchVersion.current;

    try {
      setCrmSaveLoading(true);
      setCrmFichaMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const r = await fetch("/api/crm/clientes/actualizar", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || "Error guardando");

      await saveEtiquetasCliente(targetId);
      syncCrmResultSnapshot(j.cliente);
      if (visibleClientRef.current !== targetId) return;
      balanceEdited.current = false;
      setCrmClienteFicha((prev: any) => prev?.id === crmClienteSelId ? { ...prev, ...j.cliente } : prev);
      setCrmEditMinFree(String(j.cliente?.minutos_free_pendientes ?? 0));
      setCrmEditMinNormales(String(j.cliente?.minutos_normales_pendientes ?? 0));
      const refreshed = await openCRMFicha(targetId);
      if (visibleClientRef.current === targetId) setCrmFichaMsg(refreshed
        ? "✅ Cliente y etiquetas actualizados correctamente"
        : "✅ Cambios guardados. No se pudo recargar la ficha; vuelve a abrirla para comprobarla.");
      void searchCRM(true);
    } catch (e: any) {
      if (visibleClientRef.current === targetId) setCrmFichaMsg(`❌ ${e?.message || "Error guardando ficha"}`);
    } finally {
      fichaSaving.current = false;
      setCrmSaveLoading(false);
    }
  }

  const reservationSaving = useRef(false);
  const reservationOperation = useRef<{ fingerprint: string; id: string } | null>(null);
  const [createdReservation, setCreatedReservation] = useState<any>(null);
  async function crearReservaCRM() {
    if (reservationSaving.current) return;
    const clienteId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();
    if (!clienteId) {
      setCrmReservaMsg("⚠️ Primero abre una ficha de cliente");
      return;
    }

    const tarotista_worker_id = String(crmReservaTarotistaId || "").trim();
    const tarotista_nombre_manual = String(crmReservaTarotistaManual || "").trim();
    const fecha_reserva = String(crmReservaFecha || "").trim();

    if (!tarotista_worker_id && !tarotista_nombre_manual) {
      setCrmReservaMsg("⚠️ Selecciona una tarotista o escribe un nombre manual");
      return;
    }

    if (!fecha_reserva || !Number.isFinite(new Date(fecha_reserva).getTime()) || new Date(fecha_reserva).getTime() <= Date.now()) {
      setCrmReservaMsg("⚠️ Selecciona una fecha y hora futuras para la reserva");
      return;
    }

    try {
      reservationSaving.current = true;
      setCreatedReservation(null);
      setCrmReservaLoading(true);
      setCrmReservaMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const payload: any = {
        cliente_id: clienteId,
        fecha_reserva: new Date(fecha_reserva).toISOString(),
        nota: crmReservaNota.trim(),
        notify_when_tarotista_idle: crmReservaAvisarCuandoLibre,
      };

      if (tarotista_worker_id) payload.tarotista_worker_id = tarotista_worker_id;
      if (tarotista_nombre_manual) payload.tarotista_nombre_manual = tarotista_nombre_manual;

      const fingerprint = JSON.stringify(payload);
      if (reservationOperation.current?.fingerprint !== fingerprint) reservationOperation.current = { fingerprint, id: crypto.randomUUID() };
      payload.operation_id = reservationOperation.current.id;
      const r = await fetch("/api/crm/reservas/crear", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const j = await safeJson(r);
      if (!j?._ok || !j?.ok) throw new Error(j?.error || `HTTP ${j?._status || r.status}`);

      const createdReserva = j?.reserva || (j?.id ? { id: j.id } : null);
      if (visibleClientRef.current !== clienteId) return;
      setCreatedReservation(createdReserva);
      reservationOperation.current = null;
      setCrmReservaMsg(`✅ Reserva R-${String(createdReserva?.numero_reserva || "").padStart(5, "0")} guardada y sincronizada con la agenda.`);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("tc-reservation-changed", { detail: { id: String(createdReserva?.id || ""), reserva: createdReserva } }));
        window.dispatchEvent(new Event("tc-notifications-refresh"));
      }
      setCrmReservaTarotistaId("");
      setCrmReservaTarotistaManual("");
      setCrmReservaFecha("");
      setCrmReservaNota("");
      setCrmReservaAvisarCuandoLibre(false);
    } catch (e: any) {
      if (visibleClientRef.current === clienteId) setCrmReservaMsg(`❌ ${e?.message || "Error creando reserva"}`);
    } finally {
      reservationSaving.current = false;
      setCrmReservaLoading(false);
    }
  }

  async function sendCallPopup() {
    if (!crmClienteSelId && !crmClienteFicha?.id) {
      setCrmSendMsg("⚠️ Primero abre una ficha de cliente");
      return;
    }

    if (!crmTarotistaSendId) {
      setCrmSendMsg("⚠️ Selecciona una tarotista");
      return;
    }

    try {
      setCrmSendLoading(true);
      setCrmSendMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const tarotistaSel =
        crmTarotistasOpts.find((t: any) => String(t.id) === String(crmTarotistaSendId)) || null;

      const payload = {
        tarotista_worker_id: String(tarotistaSel?.id || crmTarotistaSendId || "").trim(),
        display_name: String(tarotistaSel?.display_name || "").trim(),
        cliente_id: String(crmClienteFicha?.id || crmClienteSelId || "").trim(),
        telefono: crmEditTelefono.trim(),
        nombre: crmEditNombre.trim(),
        apellido: crmEditApellido.trim(),
        minutos_free_pendientes:
          Number(String(crmSendMinFree).replace(",", ".")) || 0,
        minutos_normales_pendientes:
          Number(String(crmSendMinNormales).replace(",", ".")) || 0,
      };

      const r = await fetch("/api/crm/call-popups/enviar", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) {
        const extra =
          j?.tarotista_worker_raw ||
          j?.cliente_id_raw ||
          (j?.debug ? JSON.stringify(j.debug) : "") ||
          (j?.workers_debug ? JSON.stringify(j.workers_debug) : "") ||
          "";
        throw new Error([j?.error || `HTTP ${j?._status || r.status}`, extra].filter(Boolean).join(" · "));
      }

      const tarotistaNombre = tarotistaSel?.display_name || "la tarotista";

      setCrmSendMsg(`✅ Llamada enviada a ${tarotistaNombre}`);
    } catch (e: any) {
      setCrmSendMsg(`❌ ${e?.message || "Error enviando llamada"}`);
    } finally {
      setCrmSendLoading(false);
    }
  }

  async function crearPagoManual() {
    if (!crmClienteSelId && !crmClienteFicha?.id) {
      setCrmPagoMsg("⚠️ Primero abre una ficha de cliente");
      return;
    }

    const importe = Number(String(crmPagoImporte).replace(",", "."));
    if (!importe || importe <= 0) {
      setCrmPagoMsg("⚠️ Introduce un importe válido");
      return;
    }

    try {
      setCrmPagoLoading(true);
      setCrmPagoMsg("");

      const clienteId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();

      try {
        sessionStorage.setItem(
          "crm_pago_paypal_draft",
          JSON.stringify({
            cliente_id: clienteId,
            importe,
            notas: crmPagoNotas.trim(),
            referencia_externa: crmPagoReferencia.trim(),
            ts: Date.now(),
          })
        );
      } catch {}

      const url = "https://www.paypal.com/virtualterminal/launch?source=appcenter";
      setCrmPagoPendienteConfirmacion(true);
      window.open(url, "_blank", "noopener,noreferrer");

      setCrmPagoMsg(
        "✅ TPV PayPal abierto. Cuando termines el intento de cobro, vuelve a esta ficha y usa 'Confirmar pago' o 'Pago erróneo'."
      );
    } catch (e: any) {
      setCrmPagoMsg(`❌ ${e?.message || "Error abriendo TPV PayPal"}`);
    } finally {
      setCrmPagoLoading(false);
    }
  }

  async function confirmarPagoManual() {
    if (!crmClienteSelId && !crmClienteFicha?.id) {
      setCrmPagoMsg("⚠️ Primero abre una ficha de cliente");
      return;
    }

    const importe = Number(String(crmPagoImporte).replace(",", "."));
    if (!importe || importe <= 0) {
      setCrmPagoMsg("⚠️ Introduce un importe válido");
      return;
    }

    if (!crmPagoReferencia.trim()) {
      setCrmPagoMsg("⚠️ Pega la referencia de PayPal antes de confirmar");
      return;
    }

    try {
      setCrmPagoLoading(true);
      setCrmPagoMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const clienteId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();

      const r = await fetch("/api/crm/pagos/crear", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cliente_id: clienteId,
          importe,
          moneda: "EUR",
          metodo: "paypal_manual",
          estado: "completed",
          referencia_externa: crmPagoReferencia.trim(),
          notas: crmPagoNotas.trim(),
        }),
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) {
        throw new Error(j?.error || `HTTP ${j?._status || r.status}`);
      }

      try {
        const raw = sessionStorage.getItem("crm_pago_paypal_draft");
        if (raw) {
          const draft = JSON.parse(raw);
          if (String(draft?.cliente_id || "") === String(clienteId)) {
            sessionStorage.removeItem("crm_pago_paypal_draft");
          }
        }
      } catch {}

      window.dispatchEvent(new CustomEvent("tc-payment-recorded", { detail: {
        paymentId: String(j?.pago?.id || ""),
        clientName: String(j?.client_name || "Clienta"),
        amount: Number(j?.pago?.importe || importe),
        currency: String(j?.pago?.moneda || "EUR"),
        occurredAt: String(j?.pago?.created_at || new Date().toISOString()),
        xpEvent: j?.xp_event || null,
      } }));

      setCrmPagoMsg(j?.msg || "✅ Pago registrado correctamente");
      setCrmPagoPendienteConfirmacion(false);
      setCrmPagoImporte("");
      setCrmPagoNotas("");
      setCrmPagoReferencia("");
      await loadPagosCliente(clienteId);
    } catch (e: any) {
      setCrmPagoMsg(`❌ ${e?.message || "Error confirmando pago"}`);
      tcToast({ title: "Cobro no registrado", description: "No hemos podido completar la operación.", tone: "error", duration: 4200 });
    } finally {
      setCrmPagoLoading(false);
    }
  }

  async function marcarPagoErroneo() {
    if (!crmClienteSelId && !crmClienteFicha?.id) {
      setCrmPagoMsg("⚠️ Primero abre una ficha de cliente");
      return;
    }

    const importe = Number(String(crmPagoImporte).replace(",", "."));
    if (!importe || importe <= 0) {
      setCrmPagoMsg("⚠️ Introduce un importe válido");
      return;
    }

    try {
      setCrmPagoLoading(true);
      setCrmPagoMsg("");

      const token = await getTokenOrLogin();
      if (!token) return;

      const clienteId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();

      const r = await fetch("/api/crm/pagos/crear", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cliente_id: clienteId,
          importe,
          moneda: "EUR",
          metodo: "paypal_manual",
          estado: "failed",
          referencia_externa: crmPagoReferencia.trim(),
          notas: crmPagoNotas.trim() || "Pago erróneo / no completado",
        }),
      });

      const j = await safeJson(r);

      if (!j?._ok || !j?.ok) {
        throw new Error(j?.error || `HTTP ${j?._status || r.status}`);
      }

      try {
        const raw = sessionStorage.getItem("crm_pago_paypal_draft");
        if (raw) {
          const draft = JSON.parse(raw);
          if (String(draft?.cliente_id || "") === String(clienteId)) {
            sessionStorage.removeItem("crm_pago_paypal_draft");
          }
        }
      } catch {}

      setCrmPagoMsg("✅ Pago marcado como erróneo");
      setCrmPagoPendienteConfirmacion(false);
      setCrmPagoImporte("");
      setCrmPagoNotas("");
      setCrmPagoReferencia("");
      await loadPagosCliente(clienteId);
    } catch (e: any) {
      setCrmPagoMsg(`❌ ${e?.message || "Error marcando pago erróneo"}`);
    } finally {
      setCrmPagoLoading(false);
    }
  }

  const crmWebSummary = (() => {
    const rows = crmRows || [];
    const registered = rows.filter((row: any) => clientWebMeta(row).registered).length;
    const onboardingPending = rows.filter((row: any) => {
      const meta = clientWebMeta(row);
      return meta.registered && !meta.onboardingDone;
    }).length;
    return {
      total: rows.length,
      registered,
      notRegistered: Math.max(0, rows.length - registered),
      onboardingPending,
    };
  })();

  const visibleNotes = crmNotesExpanded ? crmNotes : crmNotes.slice(0, 3);

  const crmSelectedEtiquetaNames = crmClienteEtiquetasSel
    .map((id: any) => crmEtiquetasOpts.find((e: any) => String(e.id) === String(id))?.nombre)
    .filter(Boolean) as string[];

  function scrollToCRMSection(id: string) {
    if (typeof document === "undefined") return;
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function callSelectedClient(autoCall = false) {
    return sendNumberToSoftphone(String(crmClienteFicha?.telefono || crmEditTelefono || ""), autoCall, {
      cliente_id: String(crmClienteFicha?.id || crmClienteSelId || ""),
      telefono: String(crmClienteFicha?.telefono || crmEditTelefono || ""),
      nombre: String(crmClienteFicha?.nombre || crmEditNombre || ""),
      apellido: String(crmClienteFicha?.apellido || crmEditApellido || ""),
      minutos_free_pendientes: Number(String(crmSendMinFree).replace(",", ".")) || 0,
      minutos_normales_pendientes: Number(String(crmSendMinNormales).replace(",", ".")) || 0,
      tarotista_worker_id: String(crmTarotistaSendId || ""),
      tarotista_nombre: String((crmTarotistasOpts.find((t: any) => String(t.id) === String(crmTarotistaSendId))?.display_name) || ""),
    });
  }

  return (
    <div className={era.root}>
      <div
        className="tc-card"
        style={{
          padding: 22,
          borderRadius: 24,
          background:
            "radial-gradient(circle at top right, rgba(181,156,255,.18), transparent 26%), radial-gradient(circle at top left, rgba(215,181,109,.12), transparent 22%), linear-gradient(180deg, rgba(255,255,255,.07), rgba(255,255,255,.03))",
        }}
      >
        <div className="tc-row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div>
            <div className="tc-title" style={{ fontSize: 24 }}>CRM · Centro de operaciones</div>
            <div className="tc-sub" style={{ marginTop: 8, maxWidth: 760 }}>
              Búsqueda, ficha, pagos, reservas, notas y etiquetas en una vista de trabajo premium.
            </div>
          </div>

          <div className="tc-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="tc-chip">Modo: {mode}</span>
            <span className="tc-chip">Resultados: {crmRows.length}</span>
            {crmClienteSelId ? <span className="tc-chip">Cliente activo</span> : null}
          </div>
        </div>
      </div>
<div
        className="tc-card"
        style={{
          borderRadius: 22,
          border: "1px solid rgba(255,215,120,.16)",
          background:
            "radial-gradient(circle at top right, rgba(255,215,120,.16), transparent 24%), linear-gradient(180deg, rgba(255,255,255,.05), rgba(255,255,255,.025))",
        }}
      >
        <div className="tc-row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div>
            <div className="tc-title">🏅 Rangos dinámicos de clientes</div>
            <div className="tc-sub" style={{ marginTop: 6, maxWidth: 820 }}>
              El rango se calcula con el gasto acumulado de los últimos 30 días. Bronce con cualquier compra, Plata desde 100€ y Oro desde 500€.
            </div>
          </div>

          <div className="tc-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="tc-btn" onClick={() => loadRankSummary(false)} disabled={crmRankLoading}>
              {crmRankLoading ? "Cargando…" : "Actualizar rangos"}
            </button>
            <button className="tc-btn tc-btn-gold" onClick={recalculateClientRanks} disabled={crmRankLoading}>
              {crmRankLoading ? "Recalculando…" : "Recalcular ahora"}
            </button>
          </div>
        </div>

        <div className="tc-grid-4" style={{ marginTop: 14 }}>
          <button
            type="button"
            className="tc-chip"
            onClick={() => openRankClients("bronce")}
            style={{ justifyContent: "space-between", padding: "14px 16px", display: "flex", width: "100%", textAlign: "left", cursor: "pointer", background: crmRankFilter === "bronce" ? "rgba(214,156,110,.24)" : "rgba(214,156,110,.12)", border: crmRankFilter === "bronce" ? "1px solid rgba(214,156,110,.46)" : "1px solid rgba(214,156,110,.22)" }}
          >
            <span>🥉 Bronce</span><b>{Number(crmRankSummary?.bronce || 0)}</b>
          </button>
          <button
            type="button"
            className="tc-chip"
            onClick={() => openRankClients("plata")}
            style={{ justifyContent: "space-between", padding: "14px 16px", display: "flex", width: "100%", textAlign: "left", cursor: "pointer", background: crmRankFilter === "plata" ? "rgba(196,210,255,.24)" : "rgba(196,210,255,.12)", border: crmRankFilter === "plata" ? "1px solid rgba(196,210,255,.46)" : "1px solid rgba(196,210,255,.22)" }}
          >
            <span>🥈 Plata</span><b>{Number(crmRankSummary?.plata || 0)}</b>
          </button>
          <button
            type="button"
            className="tc-chip"
            onClick={() => openRankClients("oro")}
            style={{ justifyContent: "space-between", padding: "14px 16px", display: "flex", width: "100%", textAlign: "left", cursor: "pointer", background: crmRankFilter === "oro" ? "rgba(255,215,120,.24)" : "rgba(255,215,120,.12)", border: crmRankFilter === "oro" ? "1px solid rgba(255,215,120,.46)" : "1px solid rgba(255,215,120,.22)" }}
          >
            <span>🥇 Oro</span><b>{Number(crmRankSummary?.oro || 0)}</b>
          </button>
          <button
            type="button"
            className="tc-chip"
            onClick={() => openRankClients("diamante")}
            style={{ justifyContent: "space-between", padding: "14px 16px", display: "flex", width: "100%", textAlign: "left", cursor: "pointer", color: "#effdff", background: crmRankFilter === "diamante" ? "linear-gradient(135deg,rgba(105,224,255,.28),rgba(183,137,255,.24))" : "linear-gradient(135deg,rgba(105,224,255,.13),rgba(183,137,255,.10))", border: crmRankFilter === "diamante" ? "1px solid rgba(207,249,255,.64)" : "1px solid rgba(190,239,255,.30)", boxShadow: "0 0 22px rgba(113,222,255,.08)" }}
          >
            <span>💎 Diamante</span><b>{Number(crmRankSummary?.diamante || 0)}</b>
          </button>
          <div className="tc-chip" style={{ justifyContent: "space-between", padding: "14px 16px", display: "flex", background: "rgba(181,156,255,.12)", border: "1px solid rgba(181,156,255,.22)" }}><span>Total con rango</span><b>{Number(crmRankSummary?.totalConRango || 0)}</b></div>
        </div>

        <div className="tc-sub" style={{ marginTop: 12 }}>{crmRankMsg || "Puedes recalcular manualmente para forzar una foto inmediata basada en los últimos 30 días."}</div>
      </div>

      <div className="crm-master-detail">
        <div style={{ display: "grid", gap: 16 }}>
      <div className="tc-card">
        <div className="tc-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <div className="tc-title">👥 CRM</div>
            <div className="tc-sub">
              Busca clientes por nombre, teléfono, código de referido, país o etiqueta.
            </div>
          </div>

          <div className="tc-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="tc-btn" onClick={clearCRMFilters} disabled={crmLoading || crmImportLoading}>
              Limpiar filtros
            </button>

            {showImportButton ? (
              <button className="tc-btn tc-btn-gold" onClick={importCRM} disabled={crmImportLoading}>
                {crmImportLoading ? "Importando…" : "Importar CRM"}
              </button>
            ) : null}
          </div>
        </div>

        <div className="tc-hr" />

        <div className="tc-grid-4">
          <div>
            <div className="tc-sub">Nombre / búsqueda general</div>
            <input className="tc-input" value={crmQuery} onChange={(e) => setCrmQuery(e.target.value)} placeholder="María, Ana, etc." style={{ width: "100%", marginTop: 6 }} onKeyDown={(e) => { if (e.key === "Enter") searchCRM(); }} />
          </div>

          <div>
            <div className="tc-sub">Teléfono</div>
            <input className="tc-input" value={crmPhoneFilter} onChange={(e) => setCrmPhoneFilter(e.target.value)} placeholder="600123123" style={{ width: "100%", marginTop: 6 }} onKeyDown={(e) => { if (e.key === "Enter") searchCRM(); }} />
            <label style={{ display: "block", marginTop: 8 }}>
              <span className="tc-sub">Código de referido</span>
              <input
                className="tc-input"
                value={crmReferralCode}
                onChange={(e) => setCrmReferralCode(e.target.value)}
                placeholder="cliente789"
                autoComplete="off"
                style={{ width: "100%", marginTop: 6 }}
                onKeyDown={(e) => { if (e.key === "Enter") void searchCRM(); }}
              />
            </label>
          </div>

          <div>
            <div className="tc-sub">Etiqueta</div>
            <select
              className="tc-input"
              value={crmTagFilter}
              onChange={(e) => setCrmTagFilter(e.target.value)}
              style={{ width: "100%", marginTop: 6, colorScheme: "dark", background: "rgba(17,24,39,.96)", color: "#fff", border: "1px solid rgba(255,255,255,.12)" }}
            >
              <option value="">
                {crmEtiquetasLoading ? "Cargando etiquetas..." : "Todas las etiquetas"}
              </option>
              {crmEtiquetasOpts.map((et: any) => (
                <option key={et.id} value={et.nombre}>
                  {et.nombre}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="tc-sub">País</div>
            <input className="tc-input" value={crmCountryFilter} onChange={(e) => setCrmCountryFilter(e.target.value)} placeholder="España, México..." style={{ width: "100%", marginTop: 6 }} onKeyDown={(e) => { if (e.key === "Enter") searchCRM(); }} />
          </div>
        </div>

        <div style={{ marginTop: 14, display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 10 }}>
          <KpiCard title="Clientes cargados" value={String(crmWebSummary.total)} hint="Base visible en CRM" accent="rgba(181,156,255,.75)" />
          <KpiCard title="Registrados web" value={String(crmWebSummary.registered)} hint="Han entrado al panel" accent="rgba(34,197,94,.75)" active={crmWebFilter === "registrados"} onClick={() => setCrmWebFilter((v) => v === "registrados" ? "todos" : "registrados")} />
          <KpiCard title="No registrados" value={String(crmWebSummary.notRegistered)} hint="Clientes a insistir" accent="rgba(239,68,68,.75)" active={crmWebFilter === "no_registrados"} onClick={() => setCrmWebFilter((v) => v === "no_registrados" ? "todos" : "no_registrados")} />
          <KpiCard title="Onboarding pendiente" value={String(crmWebSummary.onboardingPending)} hint="Entraron pero no cerraron" accent="rgba(245,158,11,.75)" active={crmWebFilter === "onboarding_pendiente"} onClick={() => setCrmWebFilter((v) => v === "onboarding_pendiente" ? "todos" : "onboarding_pendiente")} />
        </div>

        <div className="tc-row" style={{ gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          <button className={`tc-btn ${crmWebFilter === "todos" ? "tc-btn-gold" : ""}`} onClick={() => setCrmWebFilter("todos")}>Todos</button>
          <button className={`tc-btn ${crmWebFilter === "registrados" ? "tc-btn-gold" : ""}`} onClick={() => setCrmWebFilter("registrados")}>Registrados web</button>
          <button className={`tc-btn ${crmWebFilter === "no_registrados" ? "tc-btn-gold" : ""}`} onClick={() => setCrmWebFilter("no_registrados")}>No registrados</button>
          <button className={`tc-btn ${crmWebFilter === "onboarding_pendiente" ? "tc-btn-gold" : ""}`} onClick={() => setCrmWebFilter("onboarding_pendiente")}>Onboarding pendiente</button>
        </div>

        <div className="tc-row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
          <button className="tc-btn tc-btn-gold" onClick={() => searchCRM()} disabled={crmLoading}>
            {crmLoading ? "Cargando…" : crmReferralCode.trim() ? "Buscar código" : "Cargar CRM"}
          </button>
        </div>

        <div className="tc-hr" />
        <div className="tc-sub" role="status">{crmMsg || " "}</div>
      </div>

      <div className="tc-card">
        <div className="tc-row" style={{ justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            <div className="tc-title">➕ Nuevo cliente</div>
            <div className="tc-sub" style={{ marginTop: 6 }}>
              Alta manual rápida desde el panel {mode}
            </div>
          </div>

          <button
            className={`tc-btn ${mostrarNuevoCliente ? "" : "tc-btn-gold"}`}
            onClick={() => setMostrarNuevoCliente((v) => !v)}
          >
            {mostrarNuevoCliente ? "Ocultar formulario" : "+ Nuevo cliente"}
          </button>
        </div>

        {mostrarNuevoCliente ? (
          <>
            <div className="tc-hr" />

            <div
              style={{
                border: "1px solid rgba(255,255,255,.08)",
                borderRadius: 14,
                padding: 14,
                background: "rgba(255,255,255,.02)",
              }}
            >
              <div className="tc-grid-4">
                <div><div className="tc-sub">Nombre</div><input className="tc-input" value={crmNewNombre} onChange={(e) => setCrmNewNombre(e.target.value)} placeholder="Nombre" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Apellido</div><input className="tc-input" value={crmNewApellido} onChange={(e) => setCrmNewApellido(e.target.value)} placeholder="Apellido" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Teléfono</div><input className="tc-input" value={crmNewTelefono} onChange={(e) => setCrmNewTelefono(e.target.value)} placeholder="600123123" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">País</div><input className="tc-input" value={crmNewPais} onChange={(e) => setCrmNewPais(e.target.value)} placeholder="España" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Email</div><input className="tc-input" value={crmNewEmail} onChange={(e) => setCrmNewEmail(e.target.value)} placeholder="cliente@email.com" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Origen</div><input className="tc-input" value={crmNewOrigen} onChange={(e) => setCrmNewOrigen(e.target.value)} placeholder="manual" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Deuda</div><input className="tc-input" value={crmNewDeuda} onChange={(e) => setCrmNewDeuda(e.target.value)} placeholder="0" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Min free</div><input className="tc-input" value={crmNewMinFree} onChange={(e) => setCrmNewMinFree(e.target.value)} placeholder="0" style={{ width: "100%", marginTop: 6 }} /></div>
              </div>

              <div className="tc-grid-2" style={{ marginTop: 12 }}>
                <div><div className="tc-sub">Min normales</div><input className="tc-input" value={crmNewMinNormales} onChange={(e) => setCrmNewMinNormales(e.target.value)} placeholder="0" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Notas</div><input className="tc-input" value={crmNewNotas} onChange={(e) => setCrmNewNotas(e.target.value)} placeholder="Notas internas" style={{ width: "100%", marginTop: 6 }} /></div>
              </div>

                            <div style={{ marginTop: 12 }}>
                <div className="tc-sub">Etiquetas</div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                  {crmNewEtiquetasSel.map((id: any) => {
                    const et = crmEtiquetasOpts.find((e: any) => String(e.id) === String(id));
                    if (!et) return null;
                    return (
                      <span key={id} className="tc-chip">
                        {et.nombre}
                        <button
                          type="button"
                          onClick={() => setCrmNewEtiquetasSel((prev) => prev.filter((x) => String(x) !== String(id)))}
                        >
                          ✕
                        </button>
                      </span>
                    );
                  })}
                </div>

                <div className="tc-row" style={{ marginTop: 8, gap: 8, flexWrap: "wrap" }}>
                  <button className="tc-btn" type="button" onClick={() => openEtiquetasModal("nuevo")}>
                    Seleccionar / crear etiquetas
                  </button>
                </div>
              </div>

<div className="tc-row" style={{ justifyContent: "flex-end", marginTop: 12, gap: 8, flexWrap: "wrap" }}>
                <button className="tc-btn" onClick={() => setMostrarNuevoCliente(false)} disabled={crmCreateLoading}>
                  Cancelar
                </button>
                <button className="tc-btn tc-btn-ok" onClick={createCRMClient} disabled={crmCreateLoading}>
                  {crmCreateLoading ? "Creando..." : "Crear cliente"}
                </button>
              </div>

              <div className="tc-sub" style={{ marginTop: 10 }}>{crmCreateMsg || " "}</div>
            </div>
          </>
        ) : (
          <div className="tc-sub" style={{ marginTop: 12 }}>
            Pulsa <b>+ Nuevo cliente</b> para desplegar el formulario de alta.
          </div>
        )}
      </div>

          {crmClienteFicha?.id && <CRMReferralProgress key={crmClienteFicha.id} clientName={[crmClienteFicha.nombre, crmClienteFicha.apellido].filter(Boolean).join(" ") || "Cliente"} state={crmReferrals} />}
        </div>

        <div style={{ display: "grid", gap: 16, minWidth: 0 }}>

      {(crmFichaLoading || crmClienteFicha) && (
        <div className="tc-card" style={{ marginTop: 12 }}>
          <div className="tc-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div className="tc-title">🧾 Ficha CRM</div>
              <div className="tc-sub" style={{ marginTop: 6 }}>
                {crmFichaLoading ? "Cargando ficha del cliente..." : `Editando cliente #${crmClienteSelId || crmClienteFicha?.id || ""}`}
              </div>
            </div>

            {!crmFichaLoading ? (
              <div className="tc-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="tc-btn tc-btn-gold" onClick={() => { setCrmPaymentAccount("legacy"); setCrmMollieOpen(true); }}>💳 Realizar pago</button>
                <button className="tc-btn tc-btn-gold" style={{ background: "linear-gradient(120deg,#16130c,#302511)", borderColor: "#d8ad4f", color: "#ffe1a0" }} onClick={() => { setCrmPaymentAccount("leonaris"); setCrmMollieOpen(true); }}>✦ Realizar pago Leonaris</button>
                <button className="tc-btn" onClick={closeCRMFicha}>Cerrar ficha</button>
              </div>
            ) : null}
          </div>

          <div className="tc-hr" />

          {crmFichaLoading ? (
            <div className="tc-sub">Cargando ficha...</div>
          ) : (
            <>
              <div className={era.overview}>
                <ClienteSidebar
                  cliente={crmClienteFicha}
                  pagos={crmPagos}
                  referralCount={crmReferrals.data?.summary.total ?? null}
                  oracleCredits={crmReferrals.data?.summary.oracle_credits ?? null}
                  notas={crmNotes}
                  etiquetas={crmSelectedEtiquetaNames}
                  dialDisabled={!normalizeDialPhone(String(crmClienteFicha?.telefono || crmEditTelefono || ""))}
                  onCall={() => callSelectedClient(false)}
                  onAutoCall={() => callSelectedClient(true)}
                  onRegisterCall={() => setCrmRegistrarOpen(true)}
                  onGoToReservation={() => scrollToCRMSection("crm-reserva-card")}
                  onGoToNotes={() => {
                    scrollToCRMSection("crm-notes-card");
                    setTimeout(() => crmNewNoteRef.current?.focus(), 250);
                  }}
                />
                <div className={era.timelineColumn}>
                  {crmClienteFicha?.id ? <ClienteTarotistasFavoritos key={crmClienteFicha.id} clientId={crmClienteFicha.id} /> : null}
                  <ClienteTimeline
                    cliente={crmClienteFicha}
                    pagos={crmPagos}
                    notas={crmNotes}
                    loadingPagos={crmPagosLoading}
                    loadingNotas={crmNotesLoading}
                  />
                </div>
              </div>

              <div className="tc-grid-4">
                <div><div className="tc-sub">Nombre</div><input className="tc-input" value={crmEditNombre} onChange={(e) => setCrmEditNombre(e.target.value)} placeholder="Nombre" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Apellido</div><input className="tc-input" value={crmEditApellido} onChange={(e) => setCrmEditApellido(e.target.value)} placeholder="Apellido" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Teléfono</div><input className="tc-input" value={crmEditTelefono} onChange={(e) => setCrmEditTelefono(e.target.value)} placeholder="600123123" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">País</div><input className="tc-input" value={crmEditPais} onChange={(e) => setCrmEditPais(e.target.value)} placeholder="España" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Email</div><input className="tc-input" value={crmEditEmail} onChange={(e) => setCrmEditEmail(e.target.value)} placeholder="cliente@email.com" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Origen</div><input className="tc-input" value={crmEditOrigen} onChange={(e) => setCrmEditOrigen(e.target.value)} placeholder="manual" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Deuda pendiente</div><input className="tc-input" value={crmEditDeuda} onChange={(e) => setCrmEditDeuda(e.target.value)} placeholder="0" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Min free pendientes</div><input className="tc-input" value={crmEditMinFree} onChange={(e) => { balanceEdited.current = true; setCrmEditMinFree(e.target.value); }} placeholder="0" style={{ width: "100%", marginTop: 6 }} /></div>
              </div>

              <div className="tc-grid-2" style={{ marginTop: 12 }}>
                <div><div className="tc-sub">Min normales pendientes</div><input className="tc-input" value={crmEditMinNormales} onChange={(e) => { balanceEdited.current = true; setCrmEditMinNormales(e.target.value); }} placeholder="0" style={{ width: "100%", marginTop: 6 }} /></div>
                <div><div className="tc-sub">Resumen interno</div><div className="tc-sub" style={{ marginTop: 10 }}>Las notas con autor están justo debajo.</div></div>
              </div>

                            <div className="tc-card" style={{ marginTop: 12 }}>
                <div className="tc-sub">Etiquetas cliente</div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                  {crmClienteEtiquetasSel.map((id: any) => {
                    const et = crmEtiquetasOpts.find((e: any) => String(e.id) === String(id));
                    if (!et) return null;
                    return (
                      <span key={id} className="tc-chip">
                        {et.nombre}
                        <button
                          type="button"
                          onClick={() => setCrmClienteEtiquetasSel((prev) => prev.filter((x) => String(x) !== String(id)))}
                        >
                          ✕
                        </button>
                      </span>
                    );
                  })}
                </div>

                <div className="tc-row" style={{ marginTop: 8, gap: 8, flexWrap: "wrap" }}>
                  <button className="tc-btn" type="button" onClick={() => openEtiquetasModal("ficha")}>
                    Seleccionar / crear etiquetas
                  </button>
                </div>
              </div>

              <ClientReferralsPanel key={crmClienteFicha.id} clientId={crmClienteFicha.id} clientName={[crmClienteFicha.nombre, crmClienteFicha.apellido].filter(Boolean).join(" ") || "Cliente"} state={crmReferrals} />

<div id="crm-notes-card" className="tc-card" style={{ marginTop: 14, borderRadius: 18, padding: 16, background: "rgba(255,255,255,.03)", width: "100%", maxWidth: "100%", minWidth: 0, overflow: "hidden" }}>
                <div className="tc-row" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div>
                    <div className="tc-title" style={{ fontSize: 16 }}>📝 Historial de notas</div>
                    <div className="tc-sub" style={{ marginTop: 6 }}>
                      Cada nota guarda quién la escribió y cuándo. Las ancladas se quedan arriba.
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: 12, display: "grid", gap: 10 }}>
                  <div className="tc-row" style={{ justifyContent: "space-between", gap: 8 }}>
                    <div className="tc-sub">Usa <b>**texto**</b> para negrita o pulsa el botón.</div>
                    <button type="button" className="tc-btn" onClick={applyBoldToNewNote}>Negrita</button>
                  </div>
                  <textarea
                    ref={crmNewNoteRef}
                    className="tc-input"
                    value={crmNewNote}
                    onChange={(e) => setCrmNewNote(e.target.value)}
                    placeholder="Escribe una nueva nota del cliente..."
                    style={{ width: "100%", minHeight: 120, lineHeight: 1.45 }}
                  />
                  <div className="tc-row" style={{ justifyContent: "flex-end", gap: 8 }}>
                    <button className="tc-btn tc-btn-gold" onClick={createCRMNote} disabled={crmSavingNote || !crmClienteSelId}>
                      {crmSavingNote ? "Guardando nota..." : "Guardar nota"}
                    </button>
                  </div>
                  <div className="tc-sub">{crmNotesMsg || " "}</div>
                </div>

                <div className="tc-hr" />

                <div style={{ display: "grid", gap: 10, width: "100%", maxWidth: "100%", minWidth: 0 }}>
                  {crmNotesLoading ? (
                    <div className="tc-sub">Cargando notas...</div>
                  ) : crmNotes.length === 0 ? (
                    <div className="tc-sub">Todavía no hay notas registradas para este cliente.</div>
                  ) : (
                    visibleNotes.map((n: any) => {
                      const tone = crmNoteTone(n.texto || "");
                      return (
                      <div
                        key={n.id}
                        style={{
                          border: n?.is_pinned ? "1px solid rgba(215,181,109,.26)" : tone.border,
                          borderRadius: 14,
                          padding: 12,
                          background: n?.is_pinned ? "linear-gradient(135deg, rgba(215,181,109,.10), rgba(255,255,255,.025))" : tone.bg,
                          boxShadow: n?.is_pinned ? "0 10px 26px rgba(0,0,0,.16)" : "none",
                          width: "100%",
                          maxWidth: "100%",
                          minWidth: 0,
                          boxSizing: "border-box",
                          overflow: "hidden",
                        }}
                      >
                        <div className="tc-row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap", minWidth: 0 }}>
                          <div className="tc-row" style={{ gap: 8, flexWrap: "wrap", minWidth: 0, maxWidth: "100%" }}>
                            <div style={{ fontWeight: 800, minWidth: 0, maxWidth: "100%", overflowWrap: "anywhere", wordBreak: "break-word" }}>{n.author_name || n.author_email || "Usuario"}</div>
                            <span className="tc-chip" style={{ border: tone.border, background: tone.bg, color: tone.color }}>{tone.chip}</span>
                            {n?.is_pinned ? (
                              <span className="tc-chip" style={{ background: "rgba(215,181,109,.14)", border: "1px solid rgba(215,181,109,.22)" }}>📌 Anclada</span>
                            ) : null}
                          </div>
                          <div className="tc-sub" style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%", overflowWrap: "anywhere", wordBreak: "break-word" }}>
                            {n.created_at ? new Date(n.created_at).toLocaleString("es-ES") : "—"}
                          </div>
                        </div>
                        {!!n.author_email && (
                          <div className="tc-sub" style={{ marginTop: 4, maxWidth: "100%", overflowWrap: "anywhere", wordBreak: "break-word" }}>{n.author_email}</div>
                        )}

                        {crmEditingNoteId === String(n.id) ? (
                          <div style={{ marginTop: 10, display: "grid", gap: 8, minWidth: 0, maxWidth: "100%" }}>
                            <div className="tc-row" style={{ justifyContent: "space-between", gap: 8 }}>
                              <div className="tc-sub">Usa <b>**texto**</b> para negrita o pulsa el botón.</div>
                              <button type="button" className="tc-btn" onClick={applyBoldToEditingNote}>Negrita</button>
                            </div>
                            <textarea
                              ref={crmEditNoteRef}
                              className="tc-input"
                              value={crmEditingNoteText}
                              onChange={(e) => setCrmEditingNoteText(e.target.value)}
                              style={{ width: "100%", maxWidth: "100%", minWidth: 0, minHeight: 120, lineHeight: 1.45, resize: "vertical" }}
                            />
                            <div className="tc-row" style={{ justifyContent: "flex-end", gap: 8 }}>
                              <button className="tc-btn" onClick={cancelEditCRMNote} disabled={crmUpdatingNote}>Cancelar</button>
                              <button className="tc-btn tc-btn-ok" onClick={() => updateCRMNote(String(n.id))} disabled={crmUpdatingNote}>
                                {crmUpdatingNote ? "Guardando..." : "Guardar"}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div style={{ marginTop: 8, maxWidth: "100%", minWidth: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word", lineHeight: 1.5 }}>
                            {renderNoteText(n.texto || "—")}
                          </div>
                        )}

                        <PurchaseBenefitReceipt summary={n.purchase_benefits_summary} />
                        <div className="tc-row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 10, flexWrap: "wrap", minWidth: 0 }}>
                          <button
                            className="tc-btn"
                            onClick={() => togglePinCRMNote(n)}
                            disabled={crmPinningNoteId === String(n.id) || crmEditingNoteId === String(n.id)}
                          >
                            {crmPinningNoteId === String(n.id) ? "Guardando..." : n?.is_pinned ? "Desanclar" : "Anclar"}
                          </button>
                          {n.ruleta_spin_id ? <span className="tc-chip">🎡 Premio confirmado · Solo lectura</span> : crmEditingNoteId !== String(n.id) ? (
                            <button className="tc-btn" onClick={() => startEditCRMNote(n)}>
                              Editar
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                    })
                  )}
                </div>
                {crmNotes.length > 3 ? (
                  <div className="tc-row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
                    <button className="tc-btn" onClick={() => setCrmNotesExpanded((v) => !v)}>
                      {crmNotesExpanded ? "Ver menos notas" : `Ver las demás notas (${crmNotes.length - 3})`}
                    </button>
                  </div>
                ) : null}
              </div>

              <div id="crm-reserva-card" className={reservationStyles.missionCard}>
                <div className={reservationStyles.cardHead}><span className={reservationStyles.icon}><CalendarClock /></span><div><span className={reservationStyles.eyebrow}><Sparkles /> MISIÓN PROGRAMADA</span><div className={reservationStyles.title}>Reservar tarotista</div><div className={reservationStyles.subtitle}>Aviso del asistente cinco minutos antes y alerta central a la hora reservada. Mantén el panel abierto y conectado.</div></div><span className={reservationStyles.live}><i /> EN VIVO</span></div>

                <div className={reservationStyles.grid}>
                  <label className={reservationStyles.field}>
                    <span>Tarotista asignada</span>
                    <select
                      className={reservationStyles.control}
                      value={crmReservaTarotistaId}
                      onChange={(e) => setCrmReservaTarotistaId(e.target.value)}
                    >
                      <option value="">
                        {crmTarotistasLoading ? "Cargando tarotistas..." : "Selecciona tarotista"}
                      </option>
                      {crmTarotistasOpts.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.display_name || t.id}
                          {t.state ? ` · ${t.state}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className={reservationStyles.field}>
                    <span>Nombre manual</span>
                    <input
                      className={reservationStyles.control}
                      value={crmReservaTarotistaManual}
                      onChange={(e) => setCrmReservaTarotistaManual(e.target.value)}
                      placeholder="Escribe el nombre si no está en la lista"
                    />
                  </label>
                </div>

                <div className={reservationStyles.grid}>
                  <label className={reservationStyles.field}>
                    <span>Fecha y hora · {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
                    <input
                      className={reservationStyles.control}
                      type="datetime-local"
                      value={crmReservaFecha}
                      onChange={(e) => setCrmReservaFecha(e.target.value)}
                    />
                  </label>

                  <label className={reservationStyles.field}>
                    <span>Nota operativa</span>
                    <input
                      className={reservationStyles.control}
                      value={crmReservaNota}
                      onChange={(e) => setCrmReservaNota(e.target.value)}
                      placeholder="Observación opcional"
                    />
                  </label>
                </div>

                <label className={reservationStyles.alertToggle}>
                  <input
                    type="checkbox"
                    checked={crmReservaAvisarCuandoLibre}
                    onChange={(e) => setCrmReservaAvisarCuandoLibre(e.target.checked)}
                  />
                  <BellRing /><span><b>Aviso inteligente</b>A partir de la hora reservada, avisar cuando se confirme que la tarotista está libre.</span>
                </label>

                <div className={reservationStyles.actions}>
                  <button
                    className={reservationStyles.createButton}
                    onClick={crearReservaCRM}
                    disabled={crmReservaLoading || !(crmClienteFicha?.id || crmClienteSelId)}
                  >
                    <CalendarClock />{crmReservaLoading ? "Sincronizando..." : "Crear reserva"}
                  </button>
                </div>

                <div className={reservationStyles.feedback} role="status" aria-live="polite">
                  {crmReservaMsg || " "}
                  {createdReservation?.id && createdReservation.cliente_id === crmClienteFicha?.id && <button type="button" className="tc-btn tc-btn-gold" onClick={() => {
                    const url = new URL(window.location.href); url.searchParams.set("tab", "reservas"); url.searchParams.set("reserva", createdReservation.id);
                    window.location.assign(url.toString());
                  }}>Ver reserva en la agenda</button>}
                </div>
              </div>

              <div id="crm-rendimiento-card" className="tc-card" style={{ marginTop: 14, borderRadius: 18, padding: 16, background: "rgba(255,255,255,.03)" }}>
                <div className="tc-title" style={{ fontSize: 16 }}>📞 Registrar llamada</div>
                <div className="tc-sub" style={{ marginTop: 6 }}>
                  Sustituye el antiguo registro de pago. El wizard guardará la línea en Rendimiento, dejará una nota automática en CRM y actualizará los minutos pendientes de la clienta.
                </div>

                <div className="tc-grid-2" style={{ marginTop: 12 }}>
                  <div>
                    <div className="tc-sub">Cliente</div>
                    <div className="tc-sub" style={{ marginTop: 8 }}>{[crmClienteFicha?.nombre, crmClienteFicha?.apellido].filter(Boolean).join(" ") || "—"}</div>
                  </div>
                  <div>
                    <div className="tc-sub">Pendiente en CRM</div>
                    <div className="tc-sub" style={{ marginTop: 8 }}>
                      {Number(String(crmEditMinFree).replace(",", ".")) || 0} free · {Number(String(crmEditMinNormales).replace(",", ".")) || 0} normales
                    </div>
                  </div>
                </div>

                <div className="tc-row" style={{ justifyContent: "space-between", marginTop: 12, gap: 8, flexWrap: "wrap" }}>
                  <div className="tc-sub">ID cliente: {crmClienteFicha?.id || crmClienteSelId || "—"}</div>
                  <div className="tc-row" style={{ gap: 8, flexWrap: "wrap" }}>
                    {rankChip(crmClienteFicha?.rango_actual)}
                    <button
                      className="tc-btn"
                      onClick={() => sendNumberToSoftphone(String(crmClienteFicha?.telefono || crmEditTelefono || ""), false, {
                        cliente_id: String(crmClienteFicha?.id || crmClienteSelId || ""),
                        telefono: String(crmClienteFicha?.telefono || crmEditTelefono || ""),
                        nombre: String(crmClienteFicha?.nombre || crmEditNombre || ""),
                        apellido: String(crmClienteFicha?.apellido || crmEditApellido || ""),
                        minutos_free_pendientes: Number(String(crmSendMinFree).replace(",", ".")) || 0,
                        minutos_normales_pendientes: Number(String(crmSendMinNormales).replace(",", ".")) || 0,
                        tarotista_worker_id: String(crmTarotistaSendId || ""),
                        tarotista_nombre: String((crmTarotistasOpts.find((t: any) => String(t.id) === String(crmTarotistaSendId))?.display_name) || ""),
                      })}
                      disabled={!normalizeDialPhone(String(crmClienteFicha?.telefono || crmEditTelefono || ""))}
                    >
                      Enviar al softphone
                    </button>
                    <button
                      className="tc-btn tc-btn-gold"
                      onClick={() => sendNumberToSoftphone(String(crmClienteFicha?.telefono || crmEditTelefono || ""), true, {
                        cliente_id: String(crmClienteFicha?.id || crmClienteSelId || ""),
                        telefono: String(crmClienteFicha?.telefono || crmEditTelefono || ""),
                        nombre: String(crmClienteFicha?.nombre || crmEditNombre || ""),
                        apellido: String(crmClienteFicha?.apellido || crmEditApellido || ""),
                        minutos_free_pendientes: Number(String(crmSendMinFree).replace(",", ".")) || 0,
                        minutos_normales_pendientes: Number(String(crmSendMinNormales).replace(",", ".")) || 0,
                        tarotista_worker_id: String(crmTarotistaSendId || ""),
                        tarotista_nombre: String((crmTarotistasOpts.find((t: any) => String(t.id) === String(crmTarotistaSendId))?.display_name) || ""),
                      })}
                      disabled={!normalizeDialPhone(String(crmClienteFicha?.telefono || crmEditTelefono || ""))}
                    >
                      Llamar ahora
                    </button>
                    <button className="tc-btn tc-btn-gold" onClick={() => setCrmRegistrarOpen(true)} disabled={!crmClienteSelId && !crmClienteFicha?.id}>
                      Registrar llamada
                    </button>
                  </div>
                </div>
              </div>

              <div className="tc-card" style={{ marginTop: 14, borderRadius: 18, padding: 16, background: rankMeta(crmClienteFicha?.rango_actual).cardBg, border: rankMeta(crmClienteFicha?.rango_actual).cardBorder }}>
                <div className="tc-row" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div>
                    <div className="tc-title" style={{ fontSize: 16 }}>🏅 Rango mensual del cliente</div>
                    <div className="tc-sub" style={{ marginTop: 6 }}>
                      Se calcula con el gasto acumulado en los últimos 30 días.
                    </div>
                  </div>
                  {rankChip(crmClienteFicha?.rango_actual)}
                </div>

                <div className="tc-grid-4" style={{ marginTop: 12 }}>
                  <div><div className="tc-sub">Gasto 30 días</div><div style={{ fontWeight: 900, marginTop: 6 }}>{eur(crmClienteFicha?.rango_gasto_mes_anterior || 0)}</div></div>
                  <div><div className="tc-sub">Compras 30 días</div><div style={{ fontWeight: 900, marginTop: 6 }}>{Number(crmClienteFicha?.rango_compras_mes_anterior || 0)}</div></div>
                  <div><div className="tc-sub">Vigente desde</div><div style={{ fontWeight: 900, marginTop: 6 }}>{crmClienteFicha?.rango_actual_desde || "—"}</div></div>
                  <div><div className="tc-sub">Vigente hasta</div><div style={{ fontWeight: 900, marginTop: 6 }}>{crmClienteFicha?.rango_actual_hasta || "—"}</div></div>
                </div>

                <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
                  {(crmClienteFicha?.benefit_labels ?? rankMeta(crmClienteFicha?.rango_actual).perks).map((perk: string) => (
                    <div key={perk} className="tc-sub" style={{ padding: "10px 12px", borderRadius: 12, background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.08)" }}>
                      ✨ {perk}
                    </div>
                  ))}
                </div>
              </div>

              <div className="tc-row" style={{ justifyContent: "flex-end", marginTop: 12, gap: 8, flexWrap: "wrap" }}>
                <button className="tc-btn" onClick={closeCRMFicha}>Cancelar</button>
                <button className="tc-btn tc-btn-ok" onClick={saveCRMFicha} disabled={crmSaveLoading || !crmClienteSelId}>
                  {crmSaveLoading ? "Guardando..." : "Guardar cambios"}
                </button>
              </div>

              <div className="tc-sub" style={{ marginTop: 10 }}>
                {crmFichaMsg || crmSendMsg || " "}
              </div>
            </>
          )}
        </div>
      )}

          {!crmFichaLoading && !crmClienteFicha && (
            <div
              className="tc-card"
              style={{
                minHeight: 320,
                display: "grid",
                placeItems: "center",
                textAlign: "center",
                borderRadius: 22,
                background:
                  "linear-gradient(180deg, rgba(255,255,255,.05), rgba(255,255,255,.025))",
              }}
            >
              <div style={{ maxWidth: 440 }}>
                <div className="tc-title" style={{ fontSize: 20 }}>Selecciona una clienta</div>
                <div className="tc-sub" style={{ marginTop: 10 }}>
                  Abre una ficha desde resultados para trabajar pagos, llamadas, reservas, etiquetas y notas en una vista lateral fija.
                </div>
              </div>
            </div>
          )}

        </div>
      </div>

      {crmEtiquetasModalFor && typeof document !== "undefined"
        ? createPortal(
            <div
              onClick={closeEtiquetasModal}
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 2147483647,
                background: "rgba(0,0,0,.72)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 16,
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: "min(560px, 92vw)",
                  maxHeight: "82vh",
                  overflow: "hidden",
                  borderRadius: 18,
                  border: "1px solid rgba(255,255,255,.10)",
                  background: "rgba(11,11,18,.98)",
                  boxShadow: "0 30px 80px rgba(0,0,0,.55)",
                  display: "grid",
                  gridTemplateRows: "auto 1fr auto",
                }}
              >
                <div style={{ padding: 16, borderBottom: "1px solid rgba(255,255,255,.08)" }}>
                  <div className="tc-title" style={{ fontSize: 18 }}>🏷️ Etiquetas</div>
                  <div className="tc-sub" style={{ marginTop: 6 }}>
                    Selecciona etiquetas existentes o crea una nueva.
                  </div>
                </div>

                <div style={{ padding: 16, overflowY: "auto", display: "grid", gap: 8 }}>
                  {crmEtiquetasOpts.map((et: any) => {
                    const isActive = getEtiquetasSeleccionadas(crmEtiquetasModalFor).includes(String(et.id));
                    return (
                      <button
                        key={et.id}
                        type="button"
                        onClick={() => toggleEtiquetaSeleccion(crmEtiquetasModalFor, String(et.id))}
                        style={{
                          width: "100%",
                          textAlign: "left",
                          borderRadius: 12,
                          border: isActive ? "1px solid rgba(215,181,109,.55)" : "1px solid rgba(255,255,255,.08)",
                          background: isActive ? "rgba(215,181,109,.14)" : "rgba(255,255,255,.03)",
                          color: "white",
                          padding: "12px 14px",
                          cursor: "pointer",
                          fontSize: 15,
                        }}
                      >
                        <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                          <span>{et.nombre}</span>
                          <span>{isActive ? "✓" : ""}</span>
                        </span>
                      </button>
                    );
                  })}

                  <div
                    style={{
                      marginTop: 8,
                      borderTop: "1px solid rgba(255,255,255,.08)",
                      paddingTop: 14,
                      display: "grid",
                      gap: 8,
                    }}
                  >
                    <div className="tc-sub">Crear nueva etiqueta</div>
                    <input
                      className="tc-input"
                      value={crmNuevaEtiqueta}
                      onChange={(e) => setCrmNuevaEtiqueta(e.target.value)}
                      placeholder="Ej: VIP, Pendiente, Septiembre2025..."
                      style={{ width: "100%" }}
                    />
                    <button
                      className="tc-btn tc-btn-gold"
                      type="button"
                      onClick={createCRMEtiquetaDesdeModal}
                      disabled={crmEtiquetasSaving || !crmNuevaEtiqueta.trim()}
                    >
                      {crmEtiquetasSaving ? "Creando..." : "Crear etiqueta"}
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    padding: 16,
                    borderTop: "1px solid rgba(255,255,255,.08)",
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: 8,
                  }}
                >
                  <button className="tc-btn" type="button" onClick={closeEtiquetasModal}>
                    Cerrar
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}


      <PayPalCrmPaymentModal
        key={crmPaymentAccount}
        account={crmPaymentAccount}
        open={crmMollieOpen}
        onClose={() => setCrmMollieOpen(false)}
        cliente={crmClienteFicha ? {
          id: String(crmClienteFicha?.id || crmClienteSelId || ""),
          nombre: crmClienteFicha?.nombre,
          apellido: crmClienteFicha?.apellido,
          telefono: crmClienteFicha?.telefono || crmEditTelefono,
          telefono_normalizado: crmClienteFicha?.telefono_normalizado,
          pais: crmClienteFicha?.pais || crmEditPais,
        } : null}
        getToken={getTokenOrLogin}
        onPaid={async () => {
          const targetId = String(crmClienteFicha?.id || crmClienteSelId || "").trim();
          if (targetId) {
            await loadPagosCliente(targetId);
            await openCRMFicha(targetId);
          }
          setCrmFichaMsg("✅ Pago PayPal confirmado. La compra se registra desde «Registrar llamada» → «Registrar una compra nueva».");
        }}
      />

      <RegistrarLlamadaModal
        open={crmRegistrarOpen}
        onClose={() => setCrmRegistrarOpen(false)}
        cliente={crmClienteFicha ? {
          id: String(crmClienteFicha?.id || crmClienteSelId || ""),
          nombre: crmClienteFicha?.nombre,
          apellido: crmClienteFicha?.apellido,
          telefono: crmClienteFicha?.telefono,
          free_passes: crmClienteFicha?.free_passes,
          minutos_free_pendientes: crmClienteFicha?.minutos_free_pendientes,
          minutos_normales_pendientes: crmClienteFicha?.minutos_normales_pendientes,
        } : null}
        tarotistas={crmTarotistasOpts}
        getToken={getTokenOrLogin}
        onBenefitsChanged={async () => { await refreshCrmBenefits(); }}
        onSuccess={async (message, confirmed) => {
          const targetId = confirmed?.clienteId || String(crmClienteFicha?.id || crmClienteSelId || "").trim();
          setCrmRegistrarOpen(false);
          const balances = confirmed?.balances;
          if (balances && Number.isFinite(balances.free_after) && Number.isFinite(balances.normal_after)) {
            syncCrmResultSnapshot({ id: targetId,
              minutos_free_pendientes: balances.free_after,
              minutos_normales_pendientes: balances.normal_after,
            });
          }
          if (targetId !== visibleClientRef.current) { void searchCRM(true); return; }
          // La operación confirmada prevalece sobre cualquier borrador anterior.
          balanceEdited.current = false;
          ++fichaFetchVersion.current;
          // La misma transacción que escribe la nota devuelve el saldo final.
          // Mostrarlo inmediatamente; los reintentos duplicados no traen recibo.
          if (balances && Number.isFinite(balances.free_after) && Number.isFinite(balances.normal_after)) {
            setCrmEditMinFree(String(balances.free_after));
            setCrmEditMinNormales(String(balances.normal_after));
            setCrmClienteFicha((previous: any) => previous?.id === targetId ? {
              ...previous, minutos_free_pendientes: balances.free_after,
              minutos_normales_pendientes: balances.normal_after,
            } : previous);
          }
          // Releer también el saldo actual por si hubo otra operación posterior.
          const [refreshed] = await Promise.all([openCRMFicha(targetId), loadCRMEtiquetas()]);
          if (visibleClientRef.current !== targetId) return;
          void searchCRM(true);
          setCrmFichaMsg(refreshed
            ? (message || "✅ Llamada registrada correctamente")
            : "✅ Operación registrada. No se pudo recargar la ficha; vuelve a abrirla para comprobarla.");
        }}
      />


      <div className="tc-card" style={{ borderRadius: 20, overflow: "hidden" }}>
        <div className="tc-row" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div>
            <div className="tc-title">📋 Resultados CRM</div>
            {crmNextCursor !== null ? <button type="button" className="tc-btn" disabled={crmLoading}
              onClick={() => { void searchCRM(false, crmRankFilter, true); }}>
              {crmLoading ? "Cargando…" : "Cargar más clientes"}
            </button> : null}
            <div className="tc-sub" style={{ marginTop: 6 }}>Listado operativo con acceso rápido a ficha</div>
            {crmPriorityTag ? (
              <div className={era.priorityOrder}>
                <span className={era.priorityTag}>{crmPriorityTag}</span>
                <span>Orden: mayor gasto · más compras · actividad reciente</span>
                <span className="tc-sub">Histórico de compras registradas. Los clientes sin compras quedan al final.</span>
              </div>
            ) : null}
          </div>
          <div className="tc-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="tc-chip">Clientes: {crmRows.length}</span>
            {crmMsg ? <span className="tc-chip">{crmMsg}</span> : null}
          </div>
        </div>

        <div className="tc-hr" />

        {crmRankFilter && !crmReferralCode.trim() ? (
          <div className="tc-card" style={{ marginBottom: 12, padding: 14, borderRadius: 18, background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.08)" }}>
            <div className="tc-row" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div>
                <div className="tc-title" style={{ fontSize: 18 }}>Vista de rango: {rankLabel(crmRankFilter)}</div>
                <div className="tc-sub" style={{ marginTop: 6 }}>Aquí tienes todos los clientes del rango seleccionado.</div>
              </div>
              <button className="tc-btn" onClick={clearRankClientsFilter} disabled={crmLoading}>Quitar filtro de rango</button>
            </div>
          </div>
        ) : null}

        <div style={{ overflowX: "auto" }}>
          <table className="tc-table">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Teléfono</th>
                <th>País</th>
                <th>Código de referido</th>
                <th>Etiquetas</th>
                <th>Estado web</th>
                <th>Rango</th>
                <th>Min free</th>
                <th>Min normales</th>
                <th>Deuda</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {(crmRows || []).map((r: any) => {
                const etiquetas = r.etiquetas || r.tags || r.labels || r.crm_tags || r.crm_etiquetas || [];
                const etiquetasTexto = Array.isArray(etiquetas)
                  ? etiquetas.map((x: any) => typeof x === "string" ? x : x?.nombre || x?.label || x?.name || x?.tag || "").filter(Boolean).join(", ")
                  : "";

                const webMeta = clientWebMeta(r);
                const webBadge = clientWebBadge(r);
                const hasPriority = Boolean(crmPriorityTag)
                  && typeof r.prioridad_gasto_total === "number" && Number.isFinite(r.prioridad_gasto_total)
                  && typeof r.prioridad_compras === "number" && Number.isInteger(r.prioridad_compras)
                  && r.prioridad_gasto_total >= 0 && r.prioridad_compras >= 0;
                const priorityActivity = r.prioridad_ultima_actividad_at ? new Date(r.prioridad_ultima_actividad_at) : null;
                const priorityActivityLabel = priorityActivity && Number.isFinite(priorityActivity.getTime())
                  ? priorityActivity.toLocaleString("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
                  : null;

                return (
                  <tr key={r.id}>
                    <td>
                      <b>{[r.nombre, r.apellido].filter(Boolean).join(" ") || "—"}</b>
                      {hasPriority ? (
                        <div className={era.priorityMetrics}>
                          <span className={r.prioridad_compras > 0 ? era.priorityPurchased : "tc-sub"}>
                            {r.prioridad_compras > 0
                              ? `${eur(r.prioridad_gasto_total)} · ${r.prioridad_compras} ${r.prioridad_compras === 1 ? "compra" : "compras"}`
                              : "Sin compras confirmadas"}
                          </span>
                          {priorityActivityLabel ? <span className="tc-sub" title="Hora de España (Europe/Madrid)">Última actividad: {priorityActivityLabel}</span> : null}
                        </div>
                      ) : null}
                    </td>
                    <td>{r.telefono || "—"}</td>
                    <td>{r.pais || "—"}</td>
                    <td>{r.codigo_referido || "—"}</td>
                    <td>{etiquetasTexto || "—"}</td>
                    <td>
                      <div style={{ display: "grid", gap: 6 }}>
                        <span className="tc-chip" style={{ background: webBadge.bg, border: webBadge.border, color: webBadge.color, width: "fit-content" }}>
                          {webBadge.label}
                        </span>
                        <span className="tc-sub">
                          {webMeta.lastAccessAt ? `Último acceso: ${formatWebDateTime(webMeta.lastAccessAt)}` : webMeta.lastActivityAt ? `Actividad: ${formatWebDateTime(webMeta.lastActivityAt)}` : "Sin acceso detectado"}
                        </span>
                        <span className="tc-sub">Accesos: {webMeta.accessCount}</span>
                      </div>
                    </td>
                    <td>{rankChip(r.rango_efectivo || r.rango_actual, r, mode === "admin")}</td>
                    <td>{formatCrmMinutes(r.minutos_free_pendientes)}</td>
                    <td>{formatCrmMinutes(r.minutos_normales_pendientes)}</td>
                    <td>{eur(r.deuda_pendiente || 0)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button className="tc-btn" onClick={() => openCRMFicha(String(r.id || ""))}>Ver ficha</button>
                        <button className="tc-btn tc-btn-gold" onClick={() => sendNumberToSoftphone(String(r.telefono || ""), true)} disabled={!normalizeDialPhone(String(r.telefono || ""))}>
                          Llamar
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {crmRows.length === 0 && (
                <tr>
                  <td colSpan={11} className="tc-muted">Sin resultados.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

