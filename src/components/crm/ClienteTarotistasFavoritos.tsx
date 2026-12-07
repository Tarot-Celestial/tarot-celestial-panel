"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Plus, Star, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { MAX_MANUAL_TAROTIST_NAME, normalizeManualTarotistName, type FavoriteTarotist, type FavoriteTarotistOption } from "@/lib/client-favorite-tarotists";
import styles from "./CRMNuevaEra.module.css";

const endpoint = "/api/central/my-clients/favorites";
const messages: Record<string, string> = {
  NO_AUTH: "Tu sesión ha caducado o no tiene acceso a favoritos.",
  CLIENT_NOT_FOUND: "La ficha de esta clienta ya no está disponible.",
  INVALID_TAROTIST: "Esa persona ya no está disponible en el equipo.",
  INVALID_MANUAL_NAME: "Escribe un nombre válido de hasta 80 caracteres.",
  ALREADY_FAVORITE: "Este nombre ya está guardado para la clienta.",
};

async function request<T>(query: string, init: RequestInit, fallback: string): Promise<T> {
  const token = (await supabaseBrowser().auth.getSession()).data.session?.access_token;
  if (!token) throw new Error(messages.NO_AUTH);
  const response = await fetch(endpoint + query, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(messages[data?.error] || fallback);
  return data;
}

type FavoritesData = { favorites: FavoriteTarotist[]; available_tarotists: FavoriteTarotistOption[] };

export default function ClienteTarotistasFavoritos({ clientId }: { clientId: string }) {
  const sectionId = useId();
  const [data, setData] = useState<FavoritesData | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState("");
  const [manualName, setManualName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const query = "?client_id=" + encodeURIComponent(clientId);
    request<FavoritesData>(query, { signal: controller.signal }, "No se pudieron consultar los favoritos.")
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [clientId, attempt]);

  const name = normalizeManualTarotistName(manualName);
  const selectedIds = new Set(data?.favorites.map(favorite => favorite.tarotist_id));

  async function change(method: "POST" | "DELETE", fields: Record<string, string>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const fallback = method === "POST" ? "No se pudo guardar el favorito." : "No se pudo quitar el favorito.";
    try {
      const { favorite } = await request<{ favorite?: FavoriteTarotist }>("", {
        method,
        body: JSON.stringify({ client_id: clientId, ...fields }),
      }, fallback);
      setData(current => {
        if (!current) return current;
        const favorites = favorite
          ? [...current.favorites, favorite]
          : current.favorites.filter(item => item.id !== fields.favorite_id);
        return { ...current, favorites };
      });
      if (favorite) {
        setNotice(`${favorite.name} se añadió a favoritos.`);
        setOpen(false);
        setSelection("");
        setManualName("");
      } else {
        setNotice("Favorito quitado.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!selection || (selection === "manual" && !name)) return;
    void change("POST", selection === "manual" ? { manual_name: name } : { tarotist_id: selection });
  }

  return (
    <section className={`tc-card ${styles.favoriteCard}`} aria-labelledby={sectionId}>
      <div className={styles.favoriteHeader}>
        <h2 className="tc-title" id={sectionId}><Star size={17} aria-hidden="true" />Tarotistas favoritos</h2>
        <button type="button" className={`tc-btn ${styles.favoriteButton}`} aria-expanded={open} aria-controls={`${sectionId}-form`} disabled={!data || busy}
          onClick={() => { setOpen(!open); setError(""); setNotice(""); }}>
          {open ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
          {open ? "Cerrar" : "Añadir favorito"}
        </button>
      </div>
      {!data && !error ? <p className="tc-sub" role="status">Cargando favoritos…</p> : null}
      {data && !data.favorites.length ? <p className="tc-sub">Esta clienta todavía no tiene tarotistas favoritos.</p> : null}
      {data?.favorites.length ? (
        <ul className={styles.favoriteList}>
          {data.favorites.map(favorite => (
            <li className={styles.favoriteChip} key={favorite.id}>
              <span>{favorite.name}</span>
              {favorite.tarotist_id === null ? <small>Manual</small> : null}
              <button type="button" className={styles.favoriteRemove} aria-label={`Quitar a ${favorite.name} de favoritos`} disabled={busy}
                onClick={() => void change("DELETE", { favorite_id: favorite.id })}><X size={15} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      ) : null}
      {open && data ? (
        <form className={styles.favoriteForm} id={`${sectionId}-form`} onSubmit={add}>
          <label className="tc-sub">Tarotista
            <select className="tc-input" value={selection} onChange={event => setSelection(event.target.value)} disabled={busy} required>
              <option value="">Selecciona del equipo</option>
              {data.available_tarotists.map(worker => (
                <option key={worker.id} value={worker.id} disabled={selectedIds.has(worker.id)}>{worker.name}</option>
              ))}
              <option value="manual">Escribir un nombre manualmente</option>
            </select>
          </label>
          {selection === "manual" ? (
            <label className="tc-sub">Nombre de la tarotista
              <input className="tc-input" value={manualName} onChange={event => setManualName(event.target.value)} disabled={busy} maxLength={MAX_MANUAL_TAROTIST_NAME} required />
            </label>
          ) : null}
          <button type="submit" className="tc-btn" disabled={busy || !selection || (selection === "manual" && !name)}>
            {busy ? "Guardando…" : "Guardar favorito"}
          </button>
        </form>
      ) : null}
      {error ? <p className={styles.favoriteError} role="alert">{error}</p> : null}
      {!data && error ? <button type="button" className="tc-btn" onClick={() => { setError(""); setAttempt(value => value + 1); }}>Volver a consultar</button> : null}
      {notice ? <p className="tc-sub" role="status">{notice}</p> : null}
    </section>
  );
}
