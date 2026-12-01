"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, CheckCircle2, Coins, ExternalLink, Eye, Globe2, KeyRound, LockKeyhole, Search, ShieldCheck, Sparkles, LockKeyholeOpen, UserRoundCheck, WandSparkles, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import styles from "./ClientWebAdminPanel.module.css";
import PaymentGatewayAdminPanel from "@/components/admin/PaymentGatewayAdminPanel";

const sb = supabaseBrowser();

type ClientWebRow = {
  id: string;
  name: string;
  email: string | null;
  auth_email: string | null;
  phone: string | null;
  business: string;
  web_access: boolean;
  auth_user_id: string | null;
  account_status: "active" | "blocked" | "no_access";
  blocked_until: string | null;
  created_at: string | null;
  crm_created_at: string | null;
  last_sign_in_at: string | null;
  last_activity_at: string | null;
  total_accesses: number;
  automatic_rank: string | null;
  effective_rank: string | null;
  rank_override: null | { intervention_type?: string; ends_at?: string | null; reason?: string | null };
  coins: number;
  minutes_free: number;
  minutes_normal: number;
  minutes_total: number;
  oracle_credits: number;
  oracle_premium_credits: number;
  oracle_free_today: number;
  duplicate_count: number;
  duplicate_reasons: Array<"phone" | "email">;
};

type Props = {
  onOpenCrm: (clientId: string) => void;
  onManageRank: (clientId: string) => void;
};

function rankLabel(rank: string | null) {
  const value = String(rank || "").toLowerCase();
  return value === "diamante" ? "Diamante" : value === "oro" ? "Oro" : value === "plata" ? "Plata" : value === "bronce" ? "Bronce" : "Sin rango";
}

function formatDate(value: string | null, withTime = true) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return withTime ? date.toLocaleString("es-ES") : date.toLocaleDateString("es-ES");
}

function statusLabel(row: ClientWebRow) {
  if (!row.web_access) return "Sin acceso web";
  return row.account_status === "blocked" ? "Bloqueada" : "Activa";
}

export default function ClientWebAdminPanel({ onOpenCrm, onManageRank }: Props) {
  const [rows, setRows] = useState<ClientWebRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [rank, setRank] = useState("all");
  const [account, setAccount] = useState("all");
  const [access, setAccess] = useState("web");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, total: 0, total_pages: 1 });
  const [totals, setTotals] = useState({ web: 0, active: 0, blocked: 0, without_access: 0 });
  const [selected, setSelected] = useState<ClientWebRow | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [blockMode, setBlockMode] = useState<"temporary" | "indefinite">("temporary");
  const [blockUntil, setBlockUntil] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ClientWebRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const criteria = JSON.stringify([access, account, page, q, rank]);
  const latestCriteria = useRef(criteria);
  latestCriteria.current = criteria;
  const requestVersion = useRef(0);
  const requestAbort = useRef<AbortController | null>(null);
  const token = useCallback(async () => (await sb.auth.getSession()).data.session?.access_token || "", []);

  const load = useCallback(async () => {
    if (latestCriteria.current !== criteria) return;
    const version = ++requestVersion.current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    setLoading(true);
    setError("");
    try {
      const t = await token();
      if (controller.signal.aborted || latestCriteria.current !== criteria) return;
      const params = new URLSearchParams({ page: String(page), page_size: "20", q, rank, account, access });
      const response = await fetch(`/api/admin/client-web?${params}`, { headers: { Authorization: `Bearer ${t}` }, cache: "no-store", signal: controller.signal });
      const json = await response.json();
      if (controller.signal.aborted || version !== requestVersion.current || latestCriteria.current !== criteria) return;
      if (!response.ok || !json?.ok) throw new Error(json?.error || "No se pudieron cargar los clientes web.");
      setRows(Array.isArray(json.rows) ? json.rows : []);
      setPagination(json.pagination || { page: 1, total: 0, total_pages: 1 });
      if (json.totals) setTotals(json.totals);
      setSelected((current) => current ? (json.rows || []).find((row: ClientWebRow) => row.id === current.id) || current : null);
    } catch (e: any) {
      if (!controller.signal.aborted && version === requestVersion.current && latestCriteria.current === criteria) setError(e?.message || "No se pudieron cargar los clientes web.");
    } finally {
      if (!controller.signal.aborted && version === requestVersion.current && latestCriteria.current === criteria) setLoading(false);
    }
  }, [access, account, criteria, page, q, rank, token]);

  const latestLoad = useRef(load);
  latestLoad.current = load;
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), q.trim() ? 250 : 0);
    return () => { window.clearTimeout(timer); ++requestVersion.current; requestAbort.current?.abort(); };
  }, [load, q]);
  useEffect(() => {
    const interval = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(interval);
  }, [load]);

  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 350);
    };
    const channel = sb.channel("admin-client-web-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "crm_clientes" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "client_rank_overrides" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "cliente_oracle_credit_movements" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "cliente_oraculo_diario" }, refresh)
      .subscribe();
    return () => { if (timer) window.clearTimeout(timer); void sb.removeChannel(channel); };
  }, [load]);

  const runAction = async (body: Record<string, unknown>) => {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    try {
      const t = await token();
      const response = await fetch("/api/admin/client-web", {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: selected.id, ...body }),
      });
      const json = await response.json();
      if (!response.ok || !json?.ok) throw new Error(json?.error || "No se pudo completar la acción.");
      setPasswordOpen(false);
      setBlockOpen(false);
      setPassword("");
      setConfirm("");
      setBlockReason("");
      setBlockUntil("");
      setMessage("Cambios aplicados correctamente.");
      await latestLoad.current();
    } catch (e: any) {
      setMessage(e?.message || "No se pudo completar la acción.");
    } finally {
      setBusy(false);
    }
  };

  const deleteDuplicate = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      const t = await token();
      const response = await fetch("/api/admin/client-web", {
        method: "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: deleteTarget.id, action: "delete_duplicate" }),
      });
      const json = await response.json();
      if (!response.ok || !json?.ok) throw new Error(json?.error || "No se pudo eliminar la ficha duplicada.");
      if (selected?.id === deleteTarget.id) setSelected(null);
      setDeleteTarget(null);
      await latestLoad.current();
    } catch (e: any) {
      setDeleteError(e?.message || "No se pudo eliminar la ficha duplicada.");
    } finally {
      setDeleteBusy(false);
    }
  };

  return <section className={styles.root}>
    <div className={styles.hero}>
      <div className={styles.heroIcon}><Globe2 size={26}/></div>
      <div><div className={styles.eyebrow}>CUENTAS DEL PANEL CLIENTE</div><h1>Clientes web</h1><p>Administra accesos web sin duplicar las fichas del CRM ni sus recursos.</p></div>
      <div className={styles.liveBadge}><Sparkles size={14}/> Datos reales</div>
    </div>

    <PaymentGatewayAdminPanel />

    <div className={styles.metrics}>
      <div><UserRoundCheck/><span>Con acceso web</span><strong>{totals.web}</strong></div>
      <div><CheckCircle2/><span>Activas</span><strong>{totals.active}</strong></div>
      <div className={styles.metricDanger}><Ban/><span>Bloqueadas</span><strong>{totals.blocked}</strong></div>
      <div><LockKeyhole/><span>Sin acceso web</span><strong>{totals.without_access}</strong></div>
    </div>

    <div className={styles.toolbar}>
      <label className={styles.search}><Search size={16}/><input value={q} onChange={(e) => { setPage(1); setQ(e.target.value); }} placeholder="Buscar nombre, email o teléfono"/></label>
      <select value={rank} onChange={(e) => { setPage(1); setRank(e.target.value); }}><option value="all">Todos los rangos</option><option value="bronce">Bronce</option><option value="plata">Plata</option><option value="oro">Oro</option><option value="diamante">Diamante</option></select>
      <select value={account} onChange={(e) => { setPage(1); setAccount(e.target.value); }}><option value="all">Cualquier estado</option><option value="active">Cuenta activa</option><option value="blocked">Cuenta bloqueada</option></select>
      <select value={access} onChange={(e) => { setPage(1); setAccess(e.target.value); }}><option value="web">Con acceso web</option><option value="without">Sin acceso web</option><option value="all">Todos los clientes</option></select>
    </div>

    <div className={styles.panel}>
      {loading ? <div className={styles.state}>Cargando cuentas reales…</div> : error ? <div className={`${styles.state} ${styles.error}`}>{error}</div> : rows.length === 0 ? <div className={styles.state}>No hay clientes para estos filtros.</div> : <>
        <div className={styles.tableWrap}><table><thead><tr><th>Cliente</th><th>Cuenta</th><th>Rango</th><th>Recursos</th><th>Último acceso</th><th></th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}>
          <td><div className={styles.clientCell}><span className={styles.avatar}>{row.name.slice(0,1).toUpperCase()}</span><div><strong>{row.name}</strong><small>{row.email || row.auth_email || "Sin email"}</small><small>{row.phone || "Sin teléfono"} · {row.business}</small></div></div></td>
          <td><span className={`${styles.status} ${row.account_status === "blocked" ? styles.blocked : row.account_status === "active" ? styles.active : styles.noAccess}`}>{statusLabel(row)}</span>{row.blocked_until ? <small className={styles.blockUntil}>Hasta {formatDate(row.blocked_until)}</small> : null}</td>
          <td><div className={`${styles.rank} ${styles[`rank_${row.effective_rank || "none"}`] || ""}`}>{rankLabel(row.effective_rank)}</div>{row.rank_override ? <small className={styles.override}>{row.rank_override.intervention_type === "permanent" ? "Administrativo" : "Temporal"}</small> : <small>Automático</small>}</td>
          <td><div className={styles.resources}><span><Coins size={14}/>{row.coins.toLocaleString("es-ES")} Coins</span><span><ShieldCheck size={14}/>{row.minutes_total} min</span><span><WandSparkles size={14}/>{row.oracle_credits} tiradas</span></div></td>
          <td><strong>{formatDate(row.last_sign_in_at)}</strong><small>{row.total_accesses} accesos registrados</small></td>
          <td><div className={styles.rowActions}><button className={styles.detailButton} onClick={() => { setSelected(row); setMessage(""); }}><Eye size={15}/> Ver detalle</button>{row.duplicate_count > 0 && !row.web_access ? <button className={styles.deleteButton} title={`Eliminar ficha duplicada · ${row.duplicate_count} coincidencia${row.duplicate_count === 1 ? "" : "s"}`} aria-label={`Eliminar ficha duplicada de ${row.name}`} onClick={() => { setDeleteTarget(row); setDeleteError(""); }}><X size={16}/></button> : null}</div></td>
        </tr>)}</tbody></table></div>
        <div className={styles.footer}><span>{pagination.total} clientes · Página {pagination.page} de {pagination.total_pages}</span><div><button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Anterior</button><button disabled={page >= pagination.total_pages} onClick={() => setPage((p) => p + 1)}>Siguiente</button></div></div>
      </>}
    </div>

    {selected ? <div className={styles.backdrop} onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}><div className={styles.modal}>
      <div className={styles.modalHeader}><div><div className={styles.eyebrow}>CLIENTE WEB</div><h2>{selected.name}</h2><span className={`${styles.status} ${selected.account_status === "blocked" ? styles.blocked : selected.account_status === "active" ? styles.active : styles.noAccess}`}>{statusLabel(selected)}</span></div><button className={styles.close} onClick={() => setSelected(null)}>×</button></div>
      <div className={styles.detailGrid}>
        <div><span>ID cliente</span><strong>{selected.id}</strong></div><div><span>Email</span><strong>{selected.email || selected.auth_email || "—"}</strong></div><div><span>Teléfono</span><strong>{selected.phone || "—"}</strong></div><div><span>Negocio</span><strong>{selected.business}</strong></div>
        <div><span>Rango efectivo</span><strong>{rankLabel(selected.effective_rank)}{selected.rank_override ? selected.rank_override.intervention_type === "permanent" ? " · Administrativo" : " · Temporal" : ""}</strong></div><div><span>Rango automático</span><strong>{rankLabel(selected.automatic_rank)}</strong></div>
        <div><span>Coins</span><strong>{selected.coins.toLocaleString("es-ES")}</strong></div><div><span>Minutos</span><strong>{selected.minutes_total} <small>({selected.minutes_free} free · {selected.minutes_normal} normales)</small></strong></div><div><span>Tiradas disponibles</span><strong>{selected.oracle_credits} <small>({selected.oracle_free_today} gratis hoy · {selected.oracle_premium_credits} compradas)</small></strong></div>
        <div><span>Cuenta creada</span><strong>{formatDate(selected.created_at)}</strong></div><div><span>Último acceso</span><strong>{formatDate(selected.last_sign_in_at)}</strong></div><div><span>Actividad CRM</span><strong>{formatDate(selected.last_activity_at)}</strong></div>
      </div>
      {selected.blocked_until ? <div className={styles.warning}><Ban size={18}/><div><strong>Acceso bloqueado</strong><span>Hasta {formatDate(selected.blocked_until)}</span></div></div> : null}
      {message ? <div className={styles.message}>{message}</div> : null}
      <div className={styles.modalActions}>
        <button onClick={() => onOpenCrm(selected.id)}><ExternalLink size={15}/> Ver ficha CRM</button>
        <button onClick={() => onManageRank(selected.id)}><ShieldCheck size={15}/> Gestionar rango</button>
        <button onClick={() => { setPasswordOpen(true); setMessage(""); }}><KeyRound size={15}/> {selected.web_access ? "Restablecer contraseña" : "Crear acceso web"}</button>
        {selected.web_access && selected.account_status !== "blocked" ? <button className={styles.dangerButton} onClick={() => { setBlockOpen(true); setMessage(""); }}><Ban size={15}/> Bloquear acceso</button> : null}
        {selected.web_access && selected.account_status === "blocked" ? <button className={styles.successButton} disabled={busy} onClick={() => void runAction({ action: "unblock" })}><LockKeyholeOpen size={15}/> Desbloquear cuenta</button> : null}
      </div>
    </div></div> : null}


    {deleteTarget ? <div className={styles.backdropTop} onMouseDown={(e) => { if (e.target === e.currentTarget && !deleteBusy) setDeleteTarget(null); }}><div className={`${styles.smallModal} ${styles.deleteModal}`}>
      <div className={styles.deleteIcon}><X size={24}/></div>
      <div className={styles.modalHeader}><div><div className={styles.eyebrow}>DUPLICADO DETECTADO</div><h2>Eliminar ficha duplicada</h2></div><button className={styles.close} disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>×</button></div>
      <p>Se ha detectado otra ficha con el mismo {deleteTarget.duplicate_reasons.includes("phone") && deleteTarget.duplicate_reasons.includes("email") ? "teléfono o email" : deleteTarget.duplicate_reasons.includes("phone") ? "teléfono" : "email"}. Esta acción elimina únicamente la ficha seleccionada del CRM.</p>
      <div className={styles.deleteIdentity}><strong>{deleteTarget.name}</strong><span>{deleteTarget.phone || "Sin teléfono"} · {deleteTarget.email || deleteTarget.auth_email || "Sin email"}</span><span>{deleteTarget.coins.toLocaleString("es-ES")} Coins · {deleteTarget.minutes_total} min · {deleteTarget.oracle_credits} tiradas</span></div>
      <div className={styles.preserveNotice}><ShieldCheck size={17}/><span><strong>La otra ficha duplicada se conserva.</strong><br/>No se fusionan automáticamente Coins, minutos, tiradas, compras, notas ni historial. Revisa que esta sea la ficha que quieres borrar.</span></div>
      {deleteError ? <div className={`${styles.message} ${styles.deleteError}`}>{deleteError}</div> : null}
      <div className={styles.dialogActions}><button disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancelar</button><button className={styles.confirmDeleteButton} disabled={deleteBusy} onClick={() => void deleteDuplicate()}>{deleteBusy ? "Eliminando…" : "Eliminar duplicado"}</button></div>
    </div></div> : null}

    {selected && passwordOpen ? <div className={styles.backdropTop}><div className={styles.smallModal}><div className={styles.modalHeader}><div><div className={styles.eyebrow}>ACCESO SEGURO</div><h2>{selected.web_access ? "Restablecer contraseña" : "Crear acceso web"}</h2></div><button className={styles.close} onClick={() => setPasswordOpen(false)}>×</button></div><p>{selected.web_access ? "La contraseña actual nunca se muestra ni se recupera. Solo se establecerá una nueva." : "Se creará o enlazará de forma segura la cuenta web de esta clienta sin duplicar su ficha CRM."}</p><label>Nueva contraseña<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}/></label><label>Confirmar contraseña<input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}/></label>{message ? <div className={styles.message}>{message}</div> : null}<div className={styles.dialogActions}><button onClick={() => setPasswordOpen(false)}>Cancelar</button><button className={styles.primaryButton} disabled={busy || password.length < 8 || password !== confirm} onClick={() => void runAction({ action: selected.web_access ? "password" : "create_access", password, confirm })}>{busy ? (selected.web_access ? "Cambiando…" : "Creando…") : (selected.web_access ? "Cambiar contraseña" : "Crear acceso web")}</button></div></div></div> : null}

    {selected && blockOpen ? <div className={styles.backdropTop}><div className={styles.smallModal}><div className={styles.modalHeader}><div><div className={styles.eyebrow}>CONTROL DE ACCESO</div><h2>Bloquear cuenta</h2></div><button className={styles.close} onClick={() => setBlockOpen(false)}>×</button></div><p>El cliente no podrá iniciar sesión, pero conservará CRM, compras, Coins, minutos, tiradas y rango.</p><label>Tipo de bloqueo<select value={blockMode} onChange={(e) => setBlockMode(e.target.value as "temporary" | "indefinite")}><option value="temporary">Temporal</option><option value="indefinite">Indefinido</option></select></label>{blockMode === "temporary" ? <label>Bloqueado hasta<input type="datetime-local" value={blockUntil} onChange={(e) => setBlockUntil(e.target.value)}/></label> : null}<label>Motivo<textarea rows={3} value={blockReason} onChange={(e) => setBlockReason(e.target.value)} placeholder="Motivo administrativo (opcional)"/></label>{message ? <div className={styles.message}>{message}</div> : null}<div className={styles.dialogActions}><button onClick={() => setBlockOpen(false)}>Cancelar</button><button className={styles.dangerButton} disabled={busy || (blockMode === "temporary" && !blockUntil)} onClick={() => void runAction({ action: "block", mode: blockMode, until: blockMode === "temporary" ? new Date(blockUntil).toISOString() : null, reason: blockReason })}>{busy ? "Bloqueando…" : "Bloquear acceso"}</button></div></div></div> : null}
  </section>;
}
