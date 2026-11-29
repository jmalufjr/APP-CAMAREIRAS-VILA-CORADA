"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { callFiscalApi } from "../fiscal-client";
import styles from "../fiscal.module.css";
import { collectionLines, consumptionProbeLine, lodgingProbeLine, type CollectionLine } from "./health-view";

type Outcome = { title: string; tone: "ok" | "bad" | "warn"; lines: CollectionLine[]; note?: string };

/** Os dois botões da Situação: buscar notas novas agora e testar a conexão com os serviços de emissão. */
export function HealthActions({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [running, setRunning] = useState<"collect" | "probe" | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const busy = running !== null || refreshing;

  async function collect() {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning("collect");
    setOutcome(null);
    const result = await callFiscalApi("/api/fiscal/coletar", { method: "POST", body: {} });
    if (result.ok) {
      const lines = collectionLines(result.data);
      const worst = lines.some(line => line.tone === "bad") ? "bad" : lines.some(line => line.tone === "warn") ? "warn" : "ok";
      setOutcome({ title: worst === "ok" ? "Atualização concluída" : "Atualização concluída com avisos", tone: worst, lines,
        note: lines.length ? undefined : "A busca foi feita. Os horários abaixo já mostram o resultado." });
      startRefresh(() => router.refresh());
    } else {
      setOutcome({ title: "A atualização não foi feita", tone: "bad", lines: [], note: result.message });
    }
    inFlight.current = false;
    setRunning(null);
  }

  async function probe() {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning("probe");
    setOutcome(null);
    const [lodging, consumption] = await Promise.all([
      callFiscalApi("/api/fiscal/sefin/preflight"),
      callFiscalApi("/api/fiscal/nfce/status"),
    ]);
    const lines: CollectionLine[] = [
      lodging.ok ? lodgingProbeLine(lodging.data) : { label: "Nota de hospedagem (portal nacional)", tone: "bad", text: lodging.message },
      consumption.ok ? consumptionProbeLine(consumption.data) : { label: "Nota de consumo (SEFAZ)", tone: "bad", text: consumption.message },
    ];
    const worst = lines.some(line => line.tone === "bad") ? "bad" : lines.some(line => line.tone === "warn") ? "warn" : "ok";
    setOutcome({ title: worst === "ok" ? "Conexão funcionando" : "Teste concluído com avisos", tone: worst, lines,
      note: "O teste só confere se os serviços respondem. Ele não emite nem altera nenhuma nota." });
    inFlight.current = false;
    setRunning(null);
  }

  return <div className={styles.healthActions}>
    <div className={styles.actions}>
      <button type="button" className={styles.button} disabled={busy || !canWrite} onClick={collect}>
        {running === "collect" ? "Buscando notas novas…" : "Atualizar agora"}</button>
      <button type="button" className={styles.buttonSecondary} disabled={busy || !canWrite} onClick={probe}>
        {running === "probe" ? "Testando…" : "Testar conexão"}</button>
    </div>
    {!canWrite ? <p className={styles.feedback} data-tone="warn">Seu acesso permite consultar. Atualizar e testar exigem um administrador.</p> : null}
    {running === "collect" ? <p className={styles.feedback} role="status">A busca pode levar até um minuto. Pode continuar usando o sistema.</p> : null}
    {outcome ? <div className={styles.notice} data-tone={outcome.tone} role={outcome.tone === "bad" ? "alert" : "status"}>
      <strong>{outcome.title}</strong>
      {outcome.note ? <p>{outcome.note}</p> : null}
      {outcome.lines.length ? <ul className={styles.resultList}>{outcome.lines.map(line => <li key={line.label}>
        <strong>{line.label}</strong><span>{line.text}</span></li>)}</ul> : null}
    </div> : null}
  </div>;
}
