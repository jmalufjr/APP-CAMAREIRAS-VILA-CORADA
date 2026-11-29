"use client";

import { createContext, useContext, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, InlineNotice } from "../_ui";
import { NoticeBlock, ResultList } from "../_ui/produtos-situacao-pieces";
import { callFiscalApi } from "../fiscal-client";
import { collectionOutcome, probeOutcome, type ActionOutcome } from "./health-view";
import styles from "./situacao.module.css";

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

/** O resultado de um botão, na faixa de aviso do kit: título, uma frase e, se houver, uma linha por fonte ou serviço. */
export function OutcomeNotice({ outcome }: { outcome: ActionOutcome }) {
  return <NoticeBlock tone={outcome.tone} title={outcome.title}>
    {outcome.note ? <p>{outcome.note}</p> : null}
    {outcome.lines.length ? <ResultList lines={outcome.lines} /> : null}
  </NoticeBlock>;
}

const HealthContext = createContext<ReturnType<typeof useHealthActions> | null>(null);

function useSharedHealthActions() {
  const shared = useContext(HealthContext);
  if (!shared) throw new Error("HealthButtons e HealthOutcome precisam estar dentro de HealthActionsProvider.");
  return shared;
}

/**
 * Liga os botões da Situação (que ficam no cabeçalho da página) ao resultado deles (que aparece no começo do
 * conteúdo). Envolve a página inteira; quem desenha são HealthButtons e HealthOutcome.
 */
export function HealthActionsProvider({ children }: { children: ReactNode }) {
  const actions = useHealthActions();
  return <HealthContext.Provider value={actions}>{children}</HealthContext.Provider>;
}

/** Os dois botões da Situação: buscar notas novas agora e testar a conexão com os serviços de emissão. */
export function HealthButtons({ canWrite }: { canWrite: boolean }) {
  const { collect, probe, running, busy } = useSharedHealthActions();
  return <>
    <Button variant="primary" icon="refresh" disabled={busy || !canWrite} onClick={collect}>
      {running === "collect" ? "Buscando notas novas…" : "Atualizar agora"}</Button>
    <Button variant="secondary" disabled={busy || !canWrite} onClick={probe}>
      {running === "probe" ? "Testando…" : "Testar conexão"}</Button>
  </>;
}

/** O que os botões responderam: enquanto busca, o aviso de espera; depois, o resultado. Vazio antes do primeiro clique. */
export function HealthOutcome() {
  const { running, outcome } = useSharedHealthActions();
  if (running === "collect") return <InlineNotice title="Buscando notas novas">A busca pode levar até um minuto. Pode continuar usando o sistema.</InlineNotice>;
  if (running === "probe") return <InlineNotice title="Testando a conexão">Conferindo se os serviços de emissão respondem. Nenhuma nota é emitida nem alterada.</InlineNotice>;
  return outcome ? <OutcomeNotice outcome={outcome} /> : null;
}

/** "Atualizar agora" da Visão geral: faz a busca ali mesmo e mostra o resultado, sem mudar de página. */
export function CollectNow() {
  const { collect, running, busy, outcome } = useHealthActions();
  return <div className={styles.collectNow}>
    <Button size="sm" icon="refresh" disabled={busy} onClick={collect}>
      {running === "collect" ? "Buscando notas novas…" : "Atualizar agora"}</Button>
    {running === "collect" ? <p className={styles.hint} role="status">Pode levar até um minuto.</p> : null}
    {outcome ? <OutcomeNotice outcome={outcome} /> : null}
  </div>;
}
