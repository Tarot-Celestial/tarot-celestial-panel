"use client";

import { useEffect, useState } from "react";

export function useRaffleClock(enabled: boolean, serverOffset = 0) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled, serverOffset]);
  return now + serverOffset;
}

export function useRafflePhaseClock(start: string | null | undefined, end: string | null | undefined, serverOffset: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      const localNow = Date.now();
      const serverNow = localNow + serverOffset;
      setNow(localNow);
      const boundary = [start, end].map(value => Date.parse(value || "")).find(value => value > serverNow);
      if (boundary !== undefined) timer = setTimeout(update, Math.min(boundary - serverNow, 2147483647));
    }
    update();
    return () => clearTimeout(timer);
  }, [start, end, serverOffset]);
  return now + serverOffset;
}
