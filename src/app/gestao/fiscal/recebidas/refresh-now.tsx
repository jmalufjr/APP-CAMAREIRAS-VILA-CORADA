"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, InlineNotice } from "../_ui";
import { callFiscalApi } from "../fiscal-client";
import { collectionOutcome, type ActionOutcome } from "../situacao/health-view";
import styles from "./received.module.css";

/**
 * "Atualizar agora" da linha da SEFAZ em Notas recebidas: pede a busca de notas novas ali mesmo
 * (POST /gestao/api/fiscal/coletar, o mesmo pedido da Situação e da Visão geral), mostra o resultado em frases e
 * recarrega a lista. Um pedido de cada vez. As peças ficam soltas porque entram direto na linha (SyncLine).
 */
export function RefreshNow() {
  const router = useRouter();
  const inFlightRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);

  async function collect() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(true);
    setOutcome(null);
    try {
      const result = await callFiscalApi("/api/fiscal/coletar", { method: "POST", body: {} });
      setOutcome(collectionOutcome(result));
      if (result.ok) startRefresh(() => router.refresh());
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  }

  return <>
    <Button variant="secondary" size="sm" icon="refresh" disabled={running || refreshing} onClick={collect}>
      {running ? "Buscando notas novas…" : "Atualizar agora"}</Button>
    {running ? <p className={styles.syncResult} role="status">A busca pode levar até um minuto. Pode continuar usando o sistema.</p> : null}
    {outcome ? <div className={styles.syncResult}>
      <InlineNotice tone={outcome.tone} title={outcome.title}>{outcome.note}</InlineNotice>
      {outcome.lines.length ? <ul className={styles.syncLines}>{outcome.lines.map(line => <li key={line.label}>
        <strong>{line.label}</strong><span>{line.text}</span></li>)}</ul> : null}
    </div> : null}
  </>;
}
