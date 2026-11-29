"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { callFiscalApi } from "../fiscal-client";
import styles from "../fiscal.module.css";
import { collectionOutcome, probeOutcome, type ActionOutcome } from "./health-view";

type Running = "collect" | "probe" | null;

/**
 * As duas ações da área: buscar notas novas agora (POST /gestao/api/fiscal/coletar) e testar a conexão com os
 * serviços de emissão. Uma de cada vez; o mesmo pedido de busca serve à Situação e à Visão geral.
 */
function useHealthActions() {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const [running, setRunning] = useState<Running>(null);
  const [refreshing, startRefresh] = useTransition();
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);

  async function run(kind: Exclude<Running, null>, task: () => Promise<{ outcome: ActionOutcome; refresh: boolean }>) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(kind);
    setOutcome(null);
    try {
      const result = await task();
      setOutcome(result.outcome);
      if (result.refresh) startRefresh(() => router.refresh());
    } finally {
      inFlightRef.current = false;
      setRunning(null);
    }
  }

  const collect = () => run("collect", async () => {
    const result = await callFiscalApi("/api/fiscal/coletar", { method: "POST", body: {} });
    return { outcome: collectionOutcome(result), refresh: result.ok };
  });
  const probe = () => run("probe", async () => {
    const [lodging, consumption] = await Promise.all([
      callFiscalApi("/api/fiscal/sefin/preflight"),
      callFiscalApi("/api/fiscal/nfce/status"),
    ]);
    return { outcome: probeOutcome(lodging, consumption), refresh: false };
  });
  return { collect, probe, running, busy: running !== null || refreshing, outcome };
}

function OutcomeNotice({ outcome }: { outcome: ActionOutcome }) {
  return <div className={styles.notice} data-tone={outcome.tone} role={outcome.tone === "bad" ? "alert" : "status"}>
    <strong>{outcome.title}</strong>
    {outcome.note ? <p>{outcome.note}</p> : null}
    {outcome.lines.length ? <ul className={styles.resultList}>{outcome.lines.map(line => <li key={line.label}>
      <strong>{line.label}</strong><span>{line.text}</span></li>)}</ul> : null}
  </div>;
}

/** Os dois botões da Situação: buscar notas novas agora e testar a conexão com os serviços de emissão. */
export function HealthActions({ canWrite }: { canWrite: boolean }) {
  const { collect, probe, running, busy, outcome } = useHealthActions();
  return <div className={styles.healthActions}>
    <div className={styles.actions}>
      <button type="button" className={styles.button} disabled={busy || !canWrite} onClick={collect}>
        {running === "collect" ? "Buscando notas novas…" : "Atualizar agora"}</button>
      <button type="button" className={styles.buttonSecondary} disabled={busy || !canWrite} onClick={probe}>
        {running === "probe" ? "Testando…" : "Testar conexão"}</button>
    </div>
    {!canWrite ? <p className={styles.feedback} data-tone="warn">Seu acesso permite consultar. Atualizar e testar exigem um administrador.</p> : null}
    {running === "collect" ? <p className={styles.feedback} role="status">A busca pode levar até um minuto. Pode continuar usando o sistema.</p> : null}
    {outcome ? <OutcomeNotice outcome={outcome} /> : null}
  </div>;
}

/** "Atualizar agora" da Visão geral: faz a busca ali mesmo e mostra o resultado, sem mudar de página. */
export function CollectNow() {
  const { collect, running, busy, outcome } = useHealthActions();
  return <div className={styles.collectNow}>
    <button type="button" className={styles.buttonQuiet} disabled={busy} onClick={collect}>
      {running === "collect" ? "Buscando notas novas…" : "Atualizar agora"}</button>
    {running === "collect" ? <p className={styles.feedback} role="status">Pode levar até um minuto.</p> : null}
    {outcome ? <OutcomeNotice outcome={outcome} /> : null}
  </div>;
}
