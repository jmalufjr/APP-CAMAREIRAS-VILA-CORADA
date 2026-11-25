"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function ReservationAutoRefresh({ seconds = 60, description, syncingLabel = "Sincronizando alterações…" }:
  { seconds?: number; description?: string; syncingLabel?: string }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      startTransition(() => router.refresh());
    }, seconds * 1_000);
    return () => window.clearInterval(interval);
  }, [router, seconds, startTransition]);

  return <span className="syncPulse" aria-live="polite">
    <i className={refreshing ? "refreshing" : ""} />
    {refreshing ? syncingLabel : description ?? `Novas reservas e alterações de datas, status e valores são atualizadas a cada ${seconds}s`}
  </span>;
}
