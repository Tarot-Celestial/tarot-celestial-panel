"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Coins, Minus, Plus, Search } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import balanceStyles from "./ClientBalancesPanel.module.css";
import styles from "./ClientCoinsPanel.module.css";

type Client = {
  id: string;
  name: string;
  code: string | null;
  coins: number;
  web: "active" | "blocked" | "unlinked";
  last_access_at: string | null;
};
type Directory = { clients: Client[]; page: number; pages: number; total: number };
type Adjustment = { client: Client; direction: 1 | -1 };

const coinLimit = 2147483647;
const webLabels = { active: "Web activa", blocked: "Bloqueada", unlinked: "Sin cuenta vinculada" };
const formatNumber = new Intl.NumberFormat("es-ES");
const formatDate = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Madrid",
});

class CoinsRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const token = (await supabaseBrowser().auth.getSession()).data.session?.access_token;
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token || ""}`, "Content-Type": "application/json" },
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new CoinsRequestError(data.error || "No se pudo completar la operación.", response.status, data.code);
  }
  return data;
}

function CoinsAdjustmentDialog({ adjustment, onClose, onSaved, onStale }: {
  adjustment: Adjustment;
  onClose: () => void;
  onSaved: (balance: number) => void;
  onStale: (message: string) => void;
}) {
  const { client, direction } = adjustment;
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  const verb = direction === 1 ? "Sumar" : "Quitar";
  const value = Number(amount);
  const maxAmount = Math.min(1_000_000, direction === 1 ? coinLimit - client.coins : client.coins);
  const validAmount = Number.isSafeInteger(value) && value >= 1 && value <= maxAmount;
  const valid = validAmount && reason.trim().length >= 3 && reason.trim().length <= 500;
  const locked = saving || uncertain;

  function close() {
    if (!inFlight.current && !pending.current) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || (!pending.current && !valid)) return;
    const retry = pending.current !== null;
    pending.current ??= JSON.stringify({
      action: direction === 1 ? "add_coins_private" : "remove_coins",
      operation_id: crypto.randomUUID(),
      cliente_id: client.id,
      expected_balance: client.coins,
      amount: value,
      reason: reason.trim(),
    });
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const { adjustment: result } = await request<{ adjustment: { after_balance: number } }>(
        "/api/admin/client-balances", { method: "POST", body: pending.current },
      );
      pending.current = null;
      onSaved(result.after_balance);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "No se pudo confirmar el ajuste.";
      if (failure instanceof CoinsRequestError && ["INSUFFICIENT_COINS", "COIN_BALANCE_CHANGED", "OPERATION_CONFLICT"].includes(failure.code)) {
        pending.current = null;
        onStale(message);
      } else if (failure instanceof CoinsRequestError && failure.status < 500 && !retry) {
        pending.current = null;
        setUncertain(false);
        setError(message);
      } else {
        setUncertain(true);
        setError("Resultado pendiente de confirmar. Reintenta el mismo ajuste para evitar duplicados.");
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="coin-adjustment-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <form className={balanceStyles.adjust} onSubmit={submit}>
      <header>
        <h2 id="coin-adjustment-title">{verb} Coins</h2>
        <p><strong>{client.name}</strong>{client.code ? ` · ${client.code}` : ""}</p>
        <p className={balanceStyles.muted}>El cliente verá el saldo actualizado. El motivo queda en el historial interno.</p>
      </header>
      <fieldset disabled={locked}>
        <label>Cantidad de Coins
          <input type="number" inputMode="numeric" min={1} max={maxAmount} step={1} required autoFocus
            value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        <label>Motivo interno
          <textarea required minLength={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
      </fieldset>
      <div className={balanceStyles.coinsPreview} aria-live="polite">
        <span>Saldo actual <strong>{formatNumber.format(client.coins)} Coins</strong></span>
        <span aria-hidden="true">→</span>
        <span>Saldo resultante <strong>{validAmount ? `${formatNumber.format(client.coins + direction * value)} Coins` : "Indica la cantidad"}</strong></span>
      </div>
      {error && <p role="alert" className={balanceStyles.error}>{error}</p>}
      <footer className={styles.dialogActions}>
        <button type="button" className={styles.secondary} disabled={locked} onClick={close}>Cancelar</button>
        <button type="submit" disabled={saving || (!uncertain && !valid)}>
          {saving ? "Comprobando…" : uncertain ? "Reintentar el mismo ajuste" : `Confirmar y ${verb.toLowerCase()}`}
        </button>
      </footer>
    </form>
  </dialog>;
}

export default function ClientCoinsPanel() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", page: 1 });
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adjustment, setAdjustment] = useState<Adjustment | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query.q, page: String(query.page) });
    setLoading(true);
    setError("");
    void request<Directory>(`/api/admin/client-coins?${params}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (data.page > data.pages) {
          setQuery({ ...query, page: data.pages });
          return;
        }
        setDirectory(data);
      })
      .catch(failure => {
        if (controller.signal.aborted) return;
        setDirectory(null);
        setError(failure instanceof Error ? failure.message : "No se pudieron cargar los saldos.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query]);

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setQuery({ q: search.trim(), page: 1 });
  }

  return <section className={`${balanceStyles.panel} ${styles.panel}`} aria-labelledby="client-coins-title">
    <header className={styles.header}>
      <span className={styles.icon}><Coins size={27} aria-hidden="true" /></span>
      <div>
        <h2 id="client-coins-title">Coins de clientes</h2>
        <p>Consulta los saldos de mayor a menor, el estado de la web y el último ingreso.</p>
      </div>
    </header>
    <form onSubmit={find} className={balanceStyles.search}>
      <label>Buscar cliente
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={100}
          placeholder="Nombre, teléfono o código cliente789" />
      </label>
      <button type="submit"><Search size={16} aria-hidden="true" /> Buscar</button>
    </form>
    {notice && <p className={balanceStyles.pending} role="status">{notice}</p>}
    {error && <p className={balanceStyles.error} role="alert">{error}</p>}
    {loading && <p className={balanceStyles.muted} role="status">Cargando saldos…</p>}
    {directory && <div className={styles.directory} aria-busy={loading}>
      <div className={styles.resultsHeader}>
        <span>{formatNumber.format(directory.total)} {directory.total === 1 ? "cliente" : "clientes"}</span>
        <button type="button" disabled={loading} className={styles.secondary} onClick={() => setQuery({ ...query })}>Actualizar saldos</button>
      </div>
      {directory.clients.length === 0 ? <p className={styles.empty}>No hay clientes que coincidan con la búsqueda.</p> :
        <div className={styles.tableWrap} role="region" aria-label="Saldos de Coins por cliente" tabIndex={0}>
          <table>
            <thead><tr>
              <th scope="col">Cliente</th>
              <th scope="col" aria-sort="descending">Coins disponibles</th>
              <th scope="col">Estado web</th>
              <th scope="col">Último ingreso</th>
              <th scope="col">Ajustar Coins</th>
            </tr></thead>
            <tbody>{directory.clients.map(client => <tr key={client.id}>
              <th scope="row">{client.name}{client.code && <small>{client.code}</small>}</th>
              <td className={styles.balance}>{formatNumber.format(client.coins)}</td>
              <td><span className={styles.webStatus} data-web={client.web}>{webLabels[client.web]}</span></td>
              <td>{client.last_access_at
                ? <time dateTime={client.last_access_at}>{formatDate.format(new Date(client.last_access_at))}</time>
                : "Sin ingreso registrado"}</td>
              <td><div className={styles.rowActions}>
                <button type="button" className={styles.secondary} aria-label={`Sumar Coins a ${client.name}`}
                  disabled={loading || client.coins >= coinLimit} onClick={() => setAdjustment({ client, direction: 1 })}>
                  <Plus size={15} aria-hidden="true" /> Sumar
                </button>
                <button type="button" className={styles.secondary} aria-label={`Quitar Coins a ${client.name}`}
                  disabled={loading || client.coins <= 0} onClick={() => setAdjustment({ client, direction: -1 })}>
                  <Minus size={15} aria-hidden="true" /> Quitar
                </button>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
      {directory.pages > 1 && <nav className={styles.pagination} aria-label="Páginas de clientes">
        <button type="button" className={styles.secondary} disabled={loading || directory.page <= 1}
          onClick={() => setQuery({ ...query, page: directory.page - 1 })}>Anterior</button>
        <span>Página {formatNumber.format(directory.page)} de {formatNumber.format(directory.pages)}</span>
        <button type="button" className={styles.secondary} disabled={loading || directory.page >= directory.pages}
          onClick={() => setQuery({ ...query, page: directory.page + 1 })}>Siguiente</button>
      </nav>}
    </div>}
    {error && <button type="button" className={styles.secondary} onClick={() => setQuery({ ...query })}>Reintentar carga</button>}
    {adjustment && <CoinsAdjustmentDialog adjustment={adjustment} onClose={() => setAdjustment(null)}
      onSaved={balance => {
        setNotice(`Ajuste registrado para ${adjustment.client.name}. Saldo tras el ajuste: ${formatNumber.format(balance)} Coins.`);
        setAdjustment(null);
        setQuery({ ...query });
      }}
      onStale={message => {
        setNotice(message);
        setAdjustment(null);
        setQuery({ ...query });
      }} />}
  </section>;
}
