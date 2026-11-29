"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./page.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

// Cada disparo faz o servidor ler todas as contas e a coleção de reservas da Stays (a chave da Stays
// é a mesma do sistema principal). Por isso a associação automática roda ao abrir a tela e depois
// no máximo a cada 5 minutos, e não a cada minuto nem a cada troca de aba.
const SYNC_INTERVAL_MS = 5 * 60_000;

/** Trigger a bounded, server-validated sync without delaying the first page render. */
export function ConsumptionAutoAssociation({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let running = false;
    let retry: number | undefined;
    let lastStartedAt = 0;
    const sync = async (force = false) => {
      if (cancelled || running || document.visibilityState !== "visible") return;
      if (!force && lastStartedAt && Date.now() - lastStartedAt < SYNC_INTERVAL_MS) return;
      lastStartedAt = Date.now();
      running = true;
      try {
        const response = await fetch(gestaoPath("/api/consumo/sincronizar"), { method: "POST", cache: "no-store" });
        if (cancelled) return;
        if (!response.ok) {
          setNotice("Associação automática temporariamente indisponível; nenhuma cobrança foi criada nesta tentativa.");
          return;
        }
        const result = await response.json() as { associated?: number; remaining?: number };
        setNotice(result.associated ? `${result.associated} ${result.associated === 1 ? "conta associada" : "contas associadas"} automaticamente.` : "");
        if (result.associated) router.refresh();
        if (result.associated && result.remaining && !cancelled)
          retry = window.setTimeout(() => { void sync(true); }, 1500);
      } catch { if (!cancelled) setNotice("Associação automática temporariamente indisponível; os dados exibidos foram preservados."); }
      finally { running = false; }
    };
    void sync();
    // O relógio confere a cada minuto, mas só dispara quando já se passaram 5 minutos do último disparo.
    const timer = window.setInterval(() => { void sync(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") void sync(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; window.clearInterval(timer); window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisible); };
  }, [enabled, router]);
  return notice ? <p className={styles.reviewNotice} role="status">{notice}</p> : null;
}
