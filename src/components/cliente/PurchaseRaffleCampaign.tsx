"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Ticket } from "lucide-react";
import { useRaffleClock } from "@/hooks/useRaffleClock";
import { madridRaffleDate, PURCHASE_RAFFLE_MIN_EUR, purchaseRafflePhase, raffleTimeLeft, type PurchaseRaffleCampaign } from "@/lib/purchase-raffle";
import { supabaseClienteBrowser } from "@/lib/supabase-browser";
import styles from "@/app/cliente/sorteo/sorteo.module.css";

export function PurchaseRaffleStatus({ campaign, serverOffset, dashboard = false }: {
  campaign: PurchaseRaffleCampaign;
  serverOffset: number;
  dashboard?: boolean;
}) {
  const now = useRaffleClock(true, serverOffset);
  const phase = purchaseRafflePhase(campaign, now);
  if (dashboard && phase !== "active") return null;
  return <section className={styles.campaign} data-phase={phase} aria-label="Estado del sorteo">
    <Ticket aria-hidden="true" size={25} />
    <div>
      <strong>{phase === "active" ? "Sorteo activo" : phase === "scheduled" ? "Sorteo programado" : "Inscripciones cerradas"}</strong>
      {phase === "active" && <p>Consigue números con tus compras de {PURCHASE_RAFFLE_MIN_EUR} € a 99 € registradas durante el sorteo.</p>}
      {phase === "scheduled" && campaign.purchase_starts_at && <p>Empieza el {madridRaffleDate(campaign.purchase_starts_at)} · Hora de Madrid</p>}
    </div>
    {phase === "active" && campaign.purchase_ends_at &&
      <span className={styles.countdown}><small>Tiempo restante</small><strong role="timer">{raffleTimeLeft(campaign.purchase_ends_at, now)}</strong></span>}
    {dashboard && <Link className={styles.campaignLink} href="/cliente/sorteo">Ver mi sorteo</Link>}
  </section>;
}

export default function PurchaseRaffleAnnouncement() {
  const [data, setData] = useState<{ campaign: PurchaseRaffleCampaign; offset: number } | null>(null);
  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    async function refresh() {
      if (document.visibilityState !== "visible") return;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const { data: session } = await supabaseClienteBrowser().auth.getSession();
        const token = session.session?.access_token;
        if (!token || !active) return;
        const response = await fetch("/api/cliente/raffle?campaign=1", {
          cache: "no-store", signal: current.signal, headers: { Authorization: `Bearer ${token}` },
        });
        const result = await response.json();
        if (response.ok && result.ok && active && !current.signal.aborted) {
          setData(result.campaign ? { campaign: result.campaign, offset: result.server_now - Date.now() } : null);
        }
      } catch { /* The raffle page also provides a manual refresh. */ }
    }
    void refresh();
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return data ? <PurchaseRaffleStatus campaign={data.campaign} serverOffset={data.offset} dashboard /> : null;
}
