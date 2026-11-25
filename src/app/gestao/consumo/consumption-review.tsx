"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ConsumptionExclusion, ConsumptionReviewState } from "@/gestao/lib/integrations/consumos/consumption-review.server";
import styles from "./page.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export type DestinationOption = { externalId: string; reference: string; guest: string; dates: string };
type Props = { accountId: string; version: number; totalCents: number; suggestedId: string | null;
  importedId: string | null; importedReference: string | null; importedAmountCents: number | null;
  importedSourceAmountCents: number | null; importedVersion: number | null; importedStatus: string | null;
  distributedCents: number; localReview: ConsumptionReviewState | null; exclusion: ConsumptionExclusion | null;
  readOnly: boolean; sourceReady: boolean; eligible: boolean; candidates: DestinationOption[] };
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

export function ConsumptionReview(props: Props) {
  const { accountId, version, totalCents, suggestedId, importedId, importedReference, importedAmountCents,
    importedSourceAmountCents, importedVersion, importedStatus, distributedCents, localReview, exclusion,
    readOnly, sourceReady, eligible, candidates } = props;
  const router = useRouter();
  const associatedId = localReview?.state === "linked" || localReview?.state === "finalized"
    ? localReview.reservationExternalId : importedStatus === "active" ? importedId : null;
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const associated = candidates.find(item => item.externalId === associatedId);
  const suggested = candidates.find(item => item.externalId === suggestedId);
  const associatedReference = associated?.reference ?? localReview?.reservationReference ?? importedReference;
  const sourceChanged = localReview && (localReview.sourceVersion !== version || localReview.sourceTotalCents !== totalCents);
  const chargeChanged = associatedId && eligible && (importedStatus !== "active"
    || importedSourceAmountCents !== totalCents || importedVersion !== version);
  const finalized = localReview?.state === "finalized";
  const excluded = exclusion?.excluded === true;

  async function send(url: string, body: Record<string, unknown>, message: string) {
    setBusy(true); setError(""); setSuccess("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error ?? "Não foi possível salvar a alteração.");
      }
      setReviewed(false); setSuccess(message); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar a alteração."); }
    finally { setBusy(false); }
  }

  function reviewAction(action: "link" | "reopen") {
    if (readOnly || busy || !sourceReady || (action === "link" && !associated)) return;
    if (action === "reopen" && !window.confirm("Reabrir esta conta finalizada? A decisão ficará registrada no histórico.")) return;
    if (action === "link" && !reviewed) return;
    void send(gestaoPath("/api/consumo/revisao"), { action, accountId, reference: associated?.reference ?? null,
      expectedVersion: version, expectedTotalCents: totalCents, expectedRevision: localReview?.revision ?? 0 },
    action === "link" ? "Cobrança atualizada na reserva. Nenhum pagamento foi registrado."
      : "Conta reaberta para revisão.");
  }

  function manage(action: "dissociate" | "exclude" | "restore") {
    if (readOnly || busy || !sourceReady) return;
    if (action !== "restore") {
      const description = action === "exclude" ? "Excluir esta conta da operação local? Ela ficará na aba Excluídos."
        : "Desassociar esta reserva? A cobrança local sem recebimento será cancelada.";
      if (!window.confirm(`${description} O sistema de origem não será alterado.`)) return;
    }
    void send(gestaoPath("/api/consumo/gerenciar"), { action, accountId,
      expectedReviewRevision: localReview?.revision ?? 0, expectedExclusionRevision: exclusion?.revision ?? 0 },
    action === "exclude" ? "Conta movida para Excluídos." : action === "restore"
      ? "Conta restaurada. Associe uma reserva para voltar a cobrar." : "Reserva desassociada.");
  }

  return <div className={styles.review}>
    {excluded ? <div className={styles.reviewLine}>
      <div><strong>Excluída localmente</strong><small>A conta continua intacta no aplicativo de origem.</small></div>
      {!readOnly && <button className={styles.reviewButton} type="button" disabled={busy || !sourceReady}
        onClick={() => manage("restore")}>{busy ? "Salvando…" : "Restaurar"}</button>}
    </div> : <>
      <div className={styles.reviewLine}>
        <div className={styles.reviewDestination}>
          <strong>{associatedId ? "Reserva associada" : totalCents === 0 && eligible === false && !suggestedId
            ? "Sem cobrança" : "Associação automática"}</strong>
          {associatedId ? <span>{associatedReference ?? "Reserva a conferir"}
            {associated?.guest ? ` · ${associated.guest}` : ""}</span>
            : totalCents === 0 && eligible === false ? <small>Conta sem valor; nenhuma cobrança será lançada.</small>
              : suggestedId && sourceReady && suggested
                ? <small>ID Stays identificado: {suggested.reference} · {suggested.guest} · {suggested.dates}. Associação automática pendente; conflitos financeiros exigem revisão.</small>
                : suggestedId ? <small>ID Stays informado, mas reserva ou suíte ainda não verificada. Nenhuma cobrança foi criada.</small>
                  : <small>Sem ID Stays informado pelo app. Solicite a correção na origem; não há associação por aproximação.</small>}
        </div>
        {associatedId && <div className={styles.reviewActions}>
          {associatedReference && <Link className={styles.reservationLink}
            href={gestaoPath(`/reservas/${encodeURIComponent(associatedReference)}`)}>Ir para reserva</Link>}
          {!readOnly && !finalized && <button className={styles.reviewSecondary} type="button"
            disabled={busy || !sourceReady || distributedCents > 0} onClick={() => manage("dissociate")}>Desassociar</button>}
        </div>}
      </div>
      {eligible && associated && chargeChanged && !readOnly && <label className={styles.reviewCheck}>
        <input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)}/>
        Conferi os itens alterados na origem e a cobrança local. Esta atualização não registra pagamento.
      </label>}
      {associatedId && suggestedId && associatedId !== suggestedId &&
        <p className={styles.reviewNotice}>A reserva associada difere do ID informado no app. Nenhuma mudança automática será aplicada.</p>}
      {sourceChanged && <p className={styles.reviewNotice}>A conta mudou no app depois da conferência. Compare os itens antes de atualizar.</p>}
      {associatedId && chargeChanged && !finalized && !readOnly && <button className={styles.reviewSecondary} type="button"
        disabled={busy || !sourceReady || !associated || !reviewed} onClick={() => reviewAction("link")}>Atualizar cobrança</button>}
      {associatedId && importedStatus === "active" && <p className={styles.financialLine}>
        Cobrança {money(importedAmountCents ?? 0)} <span>·</span> recebido {money(distributedCents)} <span>·</span>
        pendente {money(Math.max(0, (importedAmountCents ?? 0) - distributedCents))}
      </p>}
      {finalized ? <button className={styles.reviewSecondary} type="button" disabled={busy || readOnly || !sourceReady}
        onClick={() => reviewAction("reopen")}>Reabrir conferência anterior</button> : null}
      {!readOnly && !finalized && <div className={styles.reviewFooter}>
        <small>{associatedId ? "A entrada financeira é conferida em Transações." : eligible
          ? "Conta fechada: a cobrança é lançada após validação automática." : "Conta aberta ou zerada: não há cobrança local."}</small>
        <button className={styles.excludeButton} type="button" disabled={busy || !sourceReady || distributedCents > 0}
          onClick={() => manage("exclude")}>Excluir</button>
      </div>}
    </>}
    {error && <p className={styles.reviewError} role="alert">{error}</p>}
    {success && <p className={styles.reviewSuccess} role="status">{success}</p>}
  </div>;
}
