"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { PURCHASE_RAFFLE_LEVELS, madridRaffleInput, type PurchaseRaffleWindow } from "@/lib/purchase-raffle";
import styles from "./CentralRafflePanel.module.css";

export type RaffleConfigValues = { starts_at: string; ends_at: string; tickets: number[] };

export default function PurchaseRaffleConfig({ raffle, busy, errorMessage, onClose, onSave }: {
  raffle: PurchaseRaffleWindow;
  busy: boolean;
  errorMessage: string;
  onClose: () => void;
  onSave: (values: RaffleConfigValues) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tickets, setTickets] = useState(() => (raffle.purchase_tickets || [1,1,1]).map(String));
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const start = String(form.get("starts_at") || "");
    const end = String(form.get("ends_at") || "");
    if (end <= start) {
      setError("El cierre debe ser posterior al inicio.");
      return;
    }
    setError("");
    onSave({ starts_at: start, ends_at: end, tickets: tickets.map(Number) });
  }

  return <dialog ref={dialog} className={styles.resetDialog} aria-labelledby="purchase-raffle-config"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form className={styles.configForm} onSubmit={submit}>
      <h3 id="purchase-raffle-config">Configurar sorteo</h3>
      <p>Horario de Madrid. Los números se asignan al registrar una compra en euros durante el sorteo.</p>
      <fieldset disabled={busy}>
        <div className={styles.configDates}>
          <label>Inicio<input type="datetime-local" name="starts_at" defaultValue={madridRaffleInput(raffle.purchase_starts_at)} required /></label>
          <label>Fin<input type="datetime-local" name="ends_at" defaultValue={madridRaffleInput(raffle.purchase_ends_at)} required /></label>
        </div>
        {PURCHASE_RAFFLE_LEVELS.map(({level,range}, index) => <label key={level} className={styles.configTier}>
          <span><strong>Nivel {level}</strong><small>{range}</small></span>
          <span>Números por compra
            <input type="number" inputMode="numeric" min={1} max={10000} step={1} required value={tickets[index]}
              aria-label={`Números por compra de nivel ${level}`}
              onChange={event => setTickets(values => values.map((value, i) => i === index ? event.target.value : value))} />
          </span>
        </label>)}
      </fieldset>
      {(error || errorMessage) && <p className={styles.message} role="alert">{error || errorMessage}</p>}
      <div className={styles.resetActions}>
        <button type="button" className={styles.cancelReset} disabled={busy} onClick={onClose}>Cancelar</button>
        <button type="submit" className={styles.winnersButton} disabled={busy}>{busy ? "Guardando…" : "Guardar configuración"}</button>
      </div>
    </form>
  </dialog>;
}
