"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { callFiscalApi } from "../fiscal-client";
import { dateTime } from "../fiscal-format";
import styles from "../fiscal.module.css";

export type NumberReviewView = {
  number: number;
  series: number;
  /** A série em revisão é do ambiente de teste. */
  test: boolean;
  attempts: number;
  rejections: { code: string | null; message: string | null; at: string }[];
};

/** Frases da decisão, separadas da tela para o teste conferir o que a pessoa lê antes de escolher. */
export function numberReviewText(review: Pick<NumberReviewView, "number" | "series" | "test" | "attempts">) {
  return {
    title: `O número ${review.number} da nota de consumo foi recusado ${review.attempts} vezes`,
    lead: `A SEFAZ recusou ${review.attempts} tentativas com o número ${review.number} da série ${review.series}${review.test ? " (ambiente de teste)" : ""}. `
      + "Nenhuma nota de consumo é emitida até você decidir o que fazer com esse número. Confira o motivo das recusas abaixo antes de escolher.",
    retry: "Use quando o motivo da recusa já foi corrigido (dados da empresa, produto, configuração). A próxima nota tenta de novo o mesmo número.",
    retire: "Use só quando a SEFAZ recusa o próprio número. Ele fica sem nota para sempre e a contabilidade precisa regularizar esse número na SEFAZ.",
    confirmRetire: `Pular o número ${review.number}? Ele fica sem nota para sempre e a contabilidade precisa regularizar esse número na SEFAZ. Isso não pode ser desfeito.`,
  };
}

/**
 * Decisão sobre o número de nota de consumo que parou a série (POST /gestao/api/fiscal/nfce/numbering).
 * Só administrador decide; quem só consulta vê o aviso e os motivos das recusas.
 */
export function NumberReview({ review, canWrite }: { review: NumberReviewView; canWrite: boolean }) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [feedback, setFeedback] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const text = numberReviewText(review);
  const busy = sending || refreshing;

  async function decide(decision: "retry" | "retire") {
    if (inFlight.current) return;
    if (decision === "retire" && !window.confirm(text.confirmRetire)) return;
    inFlight.current = true;
    setSending(true);
    setFeedback(null);
    const result = await callFiscalApi("/api/fiscal/nfce/numbering", { method: "POST", body: { number: review.number, decision } });
    inFlight.current = false;
    setSending(false);
    if (!result.ok) { setFeedback({ tone: "bad", text: result.message }); return; }
    setFeedback({ tone: "ok", text: typeof result.data.message === "string" && result.data.message.trim() ? result.data.message.trim() : "Decisão registrada." });
    startRefresh(() => router.refresh());
  }

  return <div className={styles.notice} data-tone="bad" role="alert">
    <strong>{text.title}</strong>
    <p>{text.lead}</p>
    <ul className={styles.problemList}>{review.rejections.map((rejection, index) => <li key={`${rejection.at}:${index}`}>
      {dateTime(rejection.at)} · {rejection.message ?? "Motivo não informado"}{rejection.code ? ` (código ${rejection.code})` : ""}
    </li>)}</ul>
    {canWrite ? <>
      <div className={styles.actions}>
        <button type="button" className={styles.button} disabled={busy} onClick={() => void decide("retry")}>Tentar de novo com o número {review.number}</button>
        <button type="button" className={styles.buttonDanger} disabled={busy} onClick={() => void decide("retire")}>Pular o número {review.number}</button>
      </div>
      <p><small>Tentar de novo: {text.retry}</small></p>
      <p><small>Pular o número: {text.retire}</small></p>
    </> : <p><small>Seu acesso permite consultar. A decisão exige um administrador.</small></p>}
    {feedback ? <p className={styles.feedback} data-tone={feedback.tone} role={feedback.tone === "bad" ? "alert" : "status"}>{feedback.text}</p> : null}
  </div>;
}
