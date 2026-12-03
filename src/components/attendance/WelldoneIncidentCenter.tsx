"use client";

import { ArrowLeft, Download, FileText, Headphones, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { csvCell, madridDate } from "@/features/accounting/accounting-client";
import { supabaseBrowser } from "@/lib/supabase-browser";
import {
  summarizeWelldoneIncidents,
  WELLDONE_INCIDENT_CENTS_PER_MINUTE,
  WELLDONE_INCIDENT_REASONS,
  type WelldoneIncident,
} from "@/lib/welldone-incidents";
import shared from "./AttendanceIncidentCenter.module.css";
import styles from "./WelldoneIncidentCenter.module.css";

type Report = {
  incidents: WelldoneIncident[];
  workers: { id: string; display_name: string }[];
};

const money = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const minutes = new Intl.NumberFormat("es-ES");
const dateTime = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "short", timeStyle: "short", timeZone: "UTC", hourCycle: "h23",
});
const endpoint = "/api/attendance/welldone-incidents";

const formatTime = (value: string) => dateTime.format(new Date(value.slice(0, 16) + ":00Z"));
const formatMoney = (cents: number) => money.format(cents / 100);

async function request<T>(init?: RequestInit, month?: string): Promise<T> {
  const { data } = await supabaseBrowser().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Inicia sesión de nuevo.");
  const url = month ? `${endpoint}?month=${encodeURIComponent(month)}` : endpoint;
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true) throw new Error(result?.error || "No se pudo completar la operación.");
  return result;
}

function downloadReport(month: string, incidents: WelldoneIncident[]) {
  const rate = WELLDONE_INCIDENT_CENTS_PER_MINUTE;
  const totals = summarizeWelldoneIncidents(incidents);
  const decimalEuro = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  const rows = [
    ["Tarotista", "Motivo", "Observación", "Inicio (Europe/Madrid)", "Fin (Europe/Madrid)", "Referencia de llamada",
      "Minutos de consulta", "Minutos afectados", "Tarifa (€/min)", "Importe estimado (€)"],
    ...incidents.map(row => [
      row.worker_name, WELLDONE_INCIDENT_REASONS[row.reason], row.notes,
      row.starts_at.slice(0, 16).replace("T", " "), row.ends_at.slice(0, 16).replace("T", " "), row.call_reference,
      row.consultation_minutes, row.affected_minutes, decimalEuro(rate), decimalEuro(row.affected_minutes * rate),
    ]),
    ["TOTAL DEL MES", "", "", "", "", "", totals.consultationMinutes, totals.affectedMinutes, "", decimalEuro(totals.amountCents)],
  ];
  const csv = rows.map(row => row.map(csvCell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `incidencias-welldone-${month}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function WelldoneIncidentCenter({ initialMonth, onBack }: { initialMonth: string; onBack: () => void }) {
  const [month, setMonth] = useState(initialMonth || madridDate().slice(0, 7));
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; report?: Report; error?: string }>();
  const [reason, setReason] = useState("");
  const [consultationMinutes, setConsultationMinutes] = useState("");
  const [affectedMinutes, setAffectedMinutes] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [saved, setSaved] = useState(false);
  const requestId = useRef<string>();
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const key = `${month}:${revision}`;
  const current = loaded?.key === key ? loaded : undefined;
  const report = current?.report;
  const workers = loaded?.report?.workers || [];
  const totals = report ? summarizeWelldoneIncidents(report.incidents) : null;

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (!month) return;
    const controller = new AbortController();
    request<Report>({ signal: controller.signal }, month).then(next => {
      if (!controller.signal.aborted) setLoaded({ key, report: next });
    }).catch(error => {
      if (!controller.signal.aborted) setLoaded({ key, error: error.message });
    });
    return () => controller.abort();
  }, [key, month]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const startsAt = String(fields.starts_at);
    const endsAt = String(fields.ends_at);
    setFormError("");
    setSaved(false);
    if (endsAt < startsAt || (endsAt === startsAt && Number(affectedMinutes) > 0)) {
      setFormError("Revisa el inicio y el fin del periodo afectado.");
      return;
    }

    inFlight.current = true;
    setSaving(true);
    try {
      requestId.current ??= crypto.randomUUID();
      await request({
        method: "POST",
        body: JSON.stringify({
          ...fields, id: requestId.current,
          consultation_minutes: Number(consultationMinutes),
          affected_minutes: Number(affectedMinutes),
        }),
      });
      requestId.current = undefined;
      form.reset();
      setReason("");
      setConsultationMinutes("");
      setAffectedMinutes("");
      setMonth(startsAt.slice(0, 7));
      setRevision(value => value + 1);
      setSaved(true);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "No se pudo guardar la incidencia.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <section className={`${shared.shell} ${styles.center}`}>
    <header className={shared.hero}>
      <div>
        <span className={shared.eyebrow}><Headphones size={15} aria-hidden /> WELLDONE</span>
        <h2 tabIndex={-1} ref={heading}>Incidencia Welldone</h2>
        <p>Registra problemas de consulta y prepara el informe mensual.</p>
      </div>
      <div className={shared.heroActions}>
        <button type="button" className={shared.secondary} onClick={onBack} disabled={saving}>
          <ArrowLeft size={16} aria-hidden /> Volver a incidencias
        </button>
      </div>
    </header>

    <div className={styles.grid}>
      <section className={`${shared.card} ${styles.entry}`} aria-labelledby="welldone-entry">
        <h3 id="welldone-entry">Registrar incidencia</h3>
        <form className={shared.form} onSubmit={save}>
          <fieldset className={styles.fields} disabled={saving}>
            <div className={styles.selectField}>
              <label htmlFor="welldone-worker">Tarotista</label>
              <select id="welldone-worker" name="worker_id" required>
                <option value="">Selecciona una tarotista</option>
                {workers.map(worker => <option value={worker.id} key={worker.id}>{worker.display_name}</option>)}
              </select>
            </div>
            <div className={styles.selectField}>
              <label htmlFor="welldone-reason">Motivo</label>
              <select id="welldone-reason" name="reason" required value={reason} onChange={event => setReason(event.target.value)}>
                <option value="">Selecciona un motivo</option>
                {Object.entries(WELLDONE_INCIDENT_REASONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </div>
            <label>Observación
              <textarea name="notes" rows={3} maxLength={2000} required={reason === "other"} placeholder="Describe qué ocurrió" />
            </label>
            <div className={styles.interval}>
              <p>Periodo afectado · Hora de Madrid</p>
              <label>Inicio<input name="starts_at" type="datetime-local" required /></label>
              <label>Fin<input name="ends_at" type="datetime-local" required /></label>
            </div>
            <div className={styles.minuteFields}>
              <label>Minutos de la consulta
                <input type="number" min={0} step={1} required value={consultationMinutes}
                  onChange={event => setConsultationMinutes(event.target.value)} />
              </label>
              <label>Minutos afectados
                <input type="number" min={0} max={consultationMinutes || undefined} step={1} required value={affectedMinutes}
                  onChange={event => setAffectedMinutes(event.target.value)} />
              </label>
            </div>
            <label>Referencia de llamada (opcional)
              <input name="call_reference" maxLength={120} />
            </label>
            <p className={styles.estimate}>Importe estimado <strong>{formatMoney(Number(affectedMinutes) * WELLDONE_INCIDENT_CENTS_PER_MINUTE)}</strong></p>
            <button type="submit" className={shared.submit} disabled={!workers.length || saving}>
              {saving ? "Guardando…" : "Guardar incidencia"}
            </button>
          </fieldset>
          {formError && <p className={shared.error} role="alert">{formError}</p>}
          {saved && <p className={shared.success} role="status">Incidencia registrada.</p>}
        </form>
      </section>

      <section className={`${shared.card} ${styles.report}`} aria-labelledby="welldone-report">
        <div className={styles.reportHead}>
          <div>
            <h3 id="welldone-report"><FileText size={17} aria-hidden /> Informe mensual</h3>
            <p>{formatMoney(WELLDONE_INCIDENT_CENTS_PER_MINUTE)} por minuto afectado</p>
          </div>
          <div className={styles.reportActions}>
            <label>Mes del informe
              <input type="month" value={month} onChange={event => setMonth(event.target.value)} />
            </label>
            <button type="button" className={shared.secondary} aria-label="Actualizar informe" title="Actualizar informe"
              disabled={Boolean(month && !current)} onClick={() => setRevision(value => value + 1)}>
              <RefreshCw size={16} aria-hidden />
            </button>
            <button type="button" className={shared.primary} disabled={!report?.incidents.length}
              onClick={() => report && downloadReport(month, report.incidents)}>
              <Download size={16} aria-hidden /> Descargar CSV
            </button>
          </div>
        </div>

        {!month && <p className={shared.empty}>Selecciona el mes del informe.</p>}
        {month && !current && <p className={shared.loading} role="status">Cargando informe…</p>}
        {current?.error && <p className={shared.error} role="alert">{current.error}</p>}
        {report && totals && <>
          <dl className={styles.stats}>
            <div><dt>Incidencias</dt><dd>{minutes.format(report.incidents.length)}</dd></div>
            <div><dt>Min. de consulta</dt><dd>{minutes.format(totals.consultationMinutes)}</dd></div>
            <div><dt>Min. afectados</dt><dd>{minutes.format(totals.affectedMinutes)}</dd></div>
            <div><dt>Importe estimado</dt><dd>{formatMoney(totals.amountCents)}</dd></div>
          </dl>

          {report.incidents.length ? <div className={styles.tableWrap} role="region" aria-label="Detalle de incidencias" tabIndex={0}>
            <table className={styles.table}>
              <thead><tr>
                <th scope="col">Tarotista y periodo</th><th scope="col">Motivo y observación</th>
                <th scope="col">Min. consulta</th><th scope="col">Min. afectados</th><th scope="col">Importe</th>
              </tr></thead>
              <tbody>
                {report.incidents.map(row => <tr key={row.id}>
                  <th scope="row">
                    <strong>{row.worker_name}</strong>
                    <time dateTime={row.starts_at}>{formatTime(row.starts_at)}</time>
                    <time dateTime={row.ends_at}>a {formatTime(row.ends_at)}</time>
                    {row.call_reference && <small>Ref. {row.call_reference}</small>}
                  </th>
                  <td><strong>{WELLDONE_INCIDENT_REASONS[row.reason]}</strong>{row.notes && <small>{row.notes}</small>}</td>
                  <td>{minutes.format(row.consultation_minutes)}</td>
                  <td>{minutes.format(row.affected_minutes)}</td>
                  <td>{formatMoney(row.affected_minutes * WELLDONE_INCIDENT_CENTS_PER_MINUTE)}</td>
                </tr>)}
              </tbody>
            </table>
          </div> : <p className={shared.empty}>Todavía no hay incidencias en este mes.</p>}
        </>}
      </section>
    </div>
  </section>;
}
