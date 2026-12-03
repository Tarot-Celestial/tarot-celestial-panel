export const WELLDONE_INCIDENT_REASONS = {
  silence: "Silencio durante la consulta",
  internet: "Problema de conexión a internet",
  power: "Corte de electricidad",
  unannounced_booking: "Reserva sin aviso",
  quality: "Calidad de atención insuficiente",
  overtime: "Consulta excedió el tiempo indicado",
  other: "Otro motivo",
} as const;

export const WELLDONE_INCIDENT_CENTS_PER_MINUTE = 11;

export type WelldoneIncidentReason = keyof typeof WELLDONE_INCIDENT_REASONS;

export type WelldoneIncident = {
  id: string;
  worker_name: string;
  reason: WelldoneIncidentReason;
  notes: string;
  call_reference: string;
  starts_at: string;
  ends_at: string;
  consultation_minutes: number;
  affected_minutes: number;
};

export function summarizeWelldoneIncidents(incidents: WelldoneIncident[]) {
  return incidents.reduce(
    (summary, row) => ({
      consultationMinutes: summary.consultationMinutes + row.consultation_minutes,
      affectedMinutes: summary.affectedMinutes + row.affected_minutes,
      amountCents: summary.amountCents + row.affected_minutes * WELLDONE_INCIDENT_CENTS_PER_MINUTE,
    }),
    { consultationMinutes: 0, affectedMinutes: 0, amountCents: 0 },
  );
}
