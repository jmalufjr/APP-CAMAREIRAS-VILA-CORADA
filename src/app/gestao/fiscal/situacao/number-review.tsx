"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, InlineNotice, Stack } from "../_ui";
import { ConfirmDialog } from "../_ui/produtos-situacao-client";
import { NoticeBlock, NoticeList } from "../_ui/produtos-situacao-pieces";
import { callFiscalApi } from "../fiscal-client";
import { dateTime } from "../fiscal-format";
import styles from "./situacao.module.css";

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
  const retireQuestion = `Pular o número ${review.number}?`;
  const retireConsequence = "Ele fica sem nota para sempre e a contabilidade precisa regularizar esse número na SEFAZ. Isso não pode ser desfeito.";
  return {
    retireQuestion,
    retireConsequence,
    title: `O número ${review.number} da nota de consumo foi recusado ${review.attempts} vezes`,
    lead: `A SEFAZ recusou ${review.attempts} tentativas com o número ${review.number} da série ${review.series}${review.test ? " (ambiente de teste)" : ""}. `
      + "Nenhuma nota de consumo é emitida até você decidir o que fazer com esse número. Confira o motivo das recusas abaixo antes de escolher.",
    retry: "Use quando o motivo da recusa já foi corrigido (dados da empresa, produto, configuração). A próxima nota tenta de novo o mesmo número.",
    retire: "Use só quando a SEFAZ recusa o próprio número. Ele fica sem nota para sempre e a contabilidade precisa regularizar esse número na SEFAZ.",
    /** A pergunta e a consequência juntas, como aparecem na janela de confirmação. */
    confirmRetire: `${retireQuestion} ${retireConsequence}`,
  };
}

/**
 * Decisão sobre o número de nota de consumo que parou a série (POST /gestao/api/fiscal/nfce/numbering).
 * Só administrador decide; quem só consulta vê o aviso e os motivos das recusas. Pular o número não tem volta,
 * por isso pede uma segunda confirmação numa janela.
 */
export function NumberReview({ review, canWrite }: { review: NumberReviewView; canWrite: boolean }) {
  const router = useRouter();
  const inFlight = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [feedback, setFeedback] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const text = numberReviewText(review);
  const busy = sending || refreshing;

  async function decide(decision: "retry" | "retire") {
    if (inFlight.current) return;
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

  return <Stack>
    <NoticeBlock tone="bad" role="alert" title={text.title}>
      <p>{text.lead}</p>
      <NoticeList items={review.rejections.map(rejection =>
        `${dateTime(rejection.at)} · ${rejection.message ?? "Motivo não informado"}${rejection.code ? ` (código ${rejection.code})` : ""}`)} />
      {canWrite ? <div className={styles.decision}>
        <div className={styles.choices}>
          <div className={styles.choice}>
            <Button variant="primary" disabled={busy} onClick={() => void decide("retry")}>Tentar de novo com o número {review.number}</Button>
            <p>{text.retry}</p>
          </div>
          <div className={styles.choice}>
            <Button variant="danger" disabled={busy} onClick={() => dialogRef.current?.showModal()}>Pular o número {review.number}</Button>
            <p>{text.retire}</p>
          </div>
        </div>
      </div> : <p>Seu acesso permite consultar. A decisão exige um administrador.</p>}
    </NoticeBlock>
    {feedback ? <InlineNotice tone={feedback.tone}>{feedback.text}</InlineNotice> : null}
    {canWrite ? <ConfirmDialog dialogRef={dialogRef} context="Numeração da nota de consumo" title={text.retireQuestion}
      confirmLabel="Pular este número" danger onConfirm={() => { dialogRef.current?.close(); void decide("retire"); }}>
      <p>{text.retireConsequence}</p>
    </ConfirmDialog> : null}
  </Stack>;
}
