"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import CelestialUniverse from "@/components/cliente/CelestialUniverse";
import CelestialPortal from "@/components/cliente/CelestialPortal";
import { isUniverseRoute } from "@/components/cliente/universe-motion";
import styles from "@/components/cliente/CelestialUniverse.module.css";
import christmas from "@/components/cliente/ChristmasSeason.module.css";

export default function ClienteUniverseLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "";
  const isHome = pathname === "/cliente/dashboard";
  const isPlanet = isUniverseRoute(pathname) && !isHome && pathname !== "/cliente/runas" && pathname !== "/cliente/sorteo";
  const content = <>
    <div className={christmas.backdrop} aria-hidden="true" />
    <div className={styles.worldContent}>{children}</div>
  </>;

  return (
    <div className={christmas.season} data-christmas-scene={isHome ? "home" : isPlanet ? "planet" : "static"}>
      {isHome ? <CelestialPortal>{content}</CelestialPortal>
        : isPlanet ? <CelestialUniverse pathname={pathname}>{content}</CelestialUniverse>
        : content}
    </div>
  );
}
