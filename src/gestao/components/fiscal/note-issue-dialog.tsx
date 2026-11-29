"use client";

import { useEffect, useId, useRef, useState } from "react";
import { parseRecipient, type Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import {
  CONSUMPTION_NOTE_CONTENTS, LODGING_NOTE_CONTENTS, TEST_NOTE_WARNING, UNCERTAIN_MESSAGE, consumerLabel, courtesyLines, formatCents, lodgingBreakdownLines,
  parseConsumerCpf, recipientLabel, serviceFeeLine,
  type ConsumerCpfResult, type ConsumptionAccountPanel, type LodgingBreakdown, type NoteBlock, type NoteFeedback, type ReservationNotesPanelData,
} from "@/gestao/components/reservations/reservation-notes-model";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import { ManualProductsStep, PaymentChoiceField, manualProductsAccount } from "./consumption-issue-extras";
import { browserIssueTransport, loadReservationNotes, notesLoadMessage } from "./note-issue-client";
import {
  afterIssue, consumptionIssuePlan, consumptionRequestId, issuableAccounts, issueConsumptionNote, issueLodgingNote, lodgingIssuePlan, settleConsumptionRequest,
  withManualProducts,
  type ConsumptionIssuePlan, type IssueResult, type IssueTransport, type LodgingIssuePlan, type ManualProductsChoice, type NoteIssueKind,
} from "./note-issue-flow";
import { IssueConfirmation, NoteBlockList, NoteFeedbackLine, NoteItemsTable } from "./note-pieces";

/**
 * Confirmação de emissão de uma nota, a MESMA no painel "Notas fiscais" da reserva e na seção "Emitir notas" da
 * área fiscal. Montar o componente abre a confirmação; ele relê a reserva, mostra o que vai ser emitido (valor e
 * para quem), emite quando a pessoa confirma e mostra o resultado. onDone é chamado uma vez, quando a pessoa fecha.
 *
 * Uso na área fiscal:
 *   {open ? <NoteIssueDialog reference={row.reference} kind="lodging" onDone={outcome => { setOpen(false); if (outcome.changed) router.refresh(); }}/> : null}
 *   kind="consumption" aceita accountId (uma conta); sem ele, usa a única conta que pode receber nota ou pede a escolha.
 *
 * O valor mostrado vai junto no pedido. Se o servidor for emitir outro valor, nada é enviado e a confirmação
 * reabre com o valor novo ("O valor da nota mudou para R$ X. Confira e confirme de novo.").
 */
export type NoteIssueOutcome = {
  /** Alguma nota ficou emitida. */ issued: boolean;
  /** Algum pedido foi feito: a situação das notas pode ter mudado e a tela de origem deve se atualizar. */ changed: boolean;
  /** Última frase mostrada sobre o pedido (emitida, recusada, sem confirmação...). */ feedback: NoteFeedback | null;
  /** Conta de consumo do último pedido. */ accountId: string | null;
  /** Última leitura das notas da reserva, para a tela de origem não precisar buscar de novo. */ data: ReservationNotesPanelData | null;
};
export type NoteIssueDialogProps = {
  reference: string;
  kind: NoteIssueKind;
  accountId?: string;
  onDone: (outcome: NoteIssueOutcome) => void;
  /** O check-out já passou? A tela de origem informa quando sabe; a rota de emissão confere de qualquer jeito. */
  checkoutPassed?: boolean;
  /** Só para teste: troca a rede. */
  transport?: IssueTransport;
};

const EMPTY_RECIPIENT: Recipient = { document: "", name: "", email: "" };
const TITLES: Record<NoteIssueKind, string> = { lodging: "Emitir nota de hospedagem", consumption: "Emitir nota de consumo" };

// ---------------------------------------------------------------------------------------------------------------
// Conteúdo (sem estado de rede): recebe o plano e avisa o que a pessoa digitou
// ---------------------------------------------------------------------------------------------------------------

function ChangeNotice({ message }: { message?: string | null }) {
  return message ? <p className={styles.notice} role="alert"><strong>{message}</strong></p> : null;
}

export function NotReadyContent({ message, blocks }: { message: string; blocks: readonly NoteBlock[] }) {
  return <>
    <p className={styles.confirmSentence}>{message}</p>
    <NoteBlockList blocks={blocks}/>
    <p className={styles.hint}>Nada foi emitido.</p>
  </>;
}

/**
 * O que a nota de hospedagem que vai ser emitida AGORA leva: sempre e só diárias + extras lançados na reserva.
 * Nenhum consumo entra nela (decisão do dono); o consumo da reserva é dito à parte, como o que fica de fora.
 * includesConsumption e carriesConsumption continuam aceitos por quem já chama, mas não mudam mais a frase.
 */
export function lodgingContentSentence(input: { includesConsumption?: boolean; carriesConsumption?: boolean; consumptionOutsideCents: number | null }): string {
  const outside = typeof input.consumptionOutsideCents === "number" && input.consumptionOutsideCents > 0
    ? `. O consumo da reserva (${formatCents(input.consumptionOutsideCents)}, com a taxa de serviço) fica fora desta nota: `
      + "ele sai na nota de consumo de cada conta, que mostra como a taxa de serviço foi tratada" : "";
  return `${LODGING_NOTE_CONTENTS}${outside}.`;
}

/** "Hospedagem R$ X", "Extras R$ Y", "Valor da nota R$ Z": o que compõe a nota, quando a leitura trouxe a composição. */
export function NoteAmountLines({ breakdown, amountCents }: { breakdown: LodgingBreakdown | null | undefined; amountCents: number }) {
  const lines = lodgingBreakdownLines(breakdown, amountCents);
  if (!lines.length) return null;
  return <dl className={styles.amounts} aria-label="O que compõe o valor da nota">{lines.map(line =>
    <div key={line.label} data-total={line.total ? "true" : undefined}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}</dl>;
}

export function LodgingConfirmContent({ amountCents, consumptionOutsideCents, includesConsumption = false, carriesConsumption = false, breakdown = null, recipient, busy, notice, error, onRecipient }: {
  amountCents: number; consumptionOutsideCents: number | null;
  /** O que compõe o valor (hospedagem, extras e consumo dentro da nota); sem ela, só a frase. */ breakdown?: LodgingBreakdown | null;
  /** A nota leva o consumo da estadia junto (enquanto a nota de consumo de verdade não está ligada). */ includesConsumption?: boolean;
  /** Nota só de hospedagem que leva algum consumo dentro. */ carriesConsumption?: boolean;
  recipient: Recipient; busy: boolean;
  notice?: string | null; error?: string | null; onRecipient: (value: Recipient) => void;
}) {
  const fieldId = useId();
  const parsed = parseRecipient(recipient);
  const change = (field: keyof Recipient) => (event: { target: { value: string } }) => onRecipient({ ...recipient, [field]: event.target.value });
  return <>
    <ChangeNotice message={notice}/>
    <IssueConfirmation amountCents={amountCents} target={parsed ? recipientLabel(parsed) : "quem você informar abaixo"}/>
    <NoteAmountLines breakdown={breakdown} amountCents={amountCents}/>
    <p className={styles.hint}>{lodgingContentSentence({ includesConsumption, carriesConsumption, consumptionOutsideCents })}</p>
    <details className={styles.optional} open={!!(recipient.document || recipient.name || recipient.email)}>
      <summary>Identificar quem recebe a nota <small>(opcional)</small></summary>
      <p className={styles.hint}>Para a nota sair no nome de uma pessoa ou empresa, preencha CPF ou CNPJ e nome. Para emitir sem identificação, deixe tudo em branco.</p>
      <div className={styles.fields}>
        <label htmlFor={`${fieldId}-doc`}><span>CPF ou CNPJ</span><input id={`${fieldId}-doc`} autoComplete="off" inputMode="numeric" maxLength={18} disabled={busy}
          value={recipient.document} onChange={change("document")} aria-invalid={!parsed} aria-describedby={!parsed ? `${fieldId}-error` : undefined}/></label>
        <label htmlFor={`${fieldId}-name`}><span>Nome ou razão social</span><input id={`${fieldId}-name`} autoComplete="off" maxLength={150} disabled={busy}
          value={recipient.name} onChange={change("name")} aria-invalid={!parsed} aria-describedby={!parsed ? `${fieldId}-error` : undefined}/></label>
        <label htmlFor={`${fieldId}-email`}><span>E-mail <small>(opcional)</small></span><input id={`${fieldId}-email`} type="email" autoComplete="off" maxLength={80} disabled={busy}
          value={recipient.email} onChange={change("email")} aria-invalid={!parsed} aria-describedby={!parsed ? `${fieldId}-error` : undefined}/></label>
      </div>
    </details>
    {!parsed ? <p id={`${fieldId}-error`} className={styles.inlineError} role="alert">Confira o CPF ou CNPJ, o nome e o e-mail, ou deixe os três em branco.</p> : null}
    <p className={styles.hint}>Ao confirmar, você declara que conferiu o valor e que não existe outra nota válida para esta estadia, no portal ou em outro sistema. A nota não pode ser editada depois de emitida.</p>
    {error ? <p className={styles.feedback} data-tone="danger" role="alert">{error}</p> : null}
  </>;
}

export function ConsumptionConfirmContent({ account, amountCents, test, nfceProduction = null, cpfInput, cpf, busy, notice, error, onCpf }: {
  account: ConsumptionAccountPanel; amountCents: number; test: boolean; cpfInput: string; cpf: ConsumerCpfResult; busy: boolean;
  /** A nota de consumo está ligada de verdade: só então a confirmação afirma o que sai em cada nota. */ nfceProduction?: boolean | null;
  notice?: string | null; error?: string | null; onCpf: (value: string) => void;
}) {
  const fieldId = useId();
  const preview = account.preview;
  const fee = preview ? serviceFeeLine(preview.serviceFeeCents, preview.serviceFeeMode) : null;
  const courtesy = courtesyLines(preview);
  const paidDay = paymentDay(preview?.paidAt);
  return <>
    <ChangeNotice message={notice}/>
    <IssueConfirmation amountCents={amountCents} target={cpf.ok ? consumerLabel(cpf.cpf) : "o CPF que você informar abaixo"} test={test}/>
    {nfceProduction === true && !test ? <p className={styles.hint}>{CONSUMPTION_NOTE_CONTENTS}. As diárias e os extras lançados na reserva saem na nota de hospedagem.</p> : null}
    {preview ? <p className={styles.hint}>{preview.items.length} {preview.items.length === 1 ? "item" : "itens"} da conta {account.label}
      {paidDay ? `, paga em ${paidDay}${preview.paymentLabel ? ` (${preview.paymentLabel})` : ""}` : ""}.
      {fee ? ` ${fee.label}: ${fee.value}.` : ""} A nota não pode ser editada depois de emitida.</p> : null}
    {courtesy.length ? <ul className={styles.blocks} aria-label="Itens de cortesia, fora da nota">{courtesy.map(line => <li key={line}><span>{line}</span></li>)}</ul> : null}
    {!test ? <p className={styles.hint}>Ao confirmar, você declara que este consumo não saiu em outra nota, no portal ou em outro sistema.</p> : null}
    <div className={styles.cpfField}>
      <label htmlFor={`${fieldId}-cpf`}>CPF na nota <small>(opcional)</small></label>
      <input id={`${fieldId}-cpf`} autoComplete="off" inputMode="numeric" maxLength={14} placeholder="000.000.000-00" disabled={busy}
        value={cpfInput} onChange={event => onCpf(event.target.value)} aria-invalid={!cpf.ok} aria-describedby={`${fieldId}-cpf-help`}/>
      <p id={`${fieldId}-cpf-help`} className={cpf.ok ? styles.hint : styles.inlineError} role={cpf.ok ? undefined : "alert"}>
        {cpf.ok ? "Só preencha se o hóspede pedir o CPF na nota. Em branco, a nota sai sem identificação." : cpf.message}</p>
    </div>
    {preview ? <details className={styles.optional}>
      <summary>Itens da nota <small>({preview.items.length})</small></summary>
      <NoteItemsTable preview={preview}/>
    </details> : null}
    {error ? <p className={styles.feedback} data-tone="danger" role="alert">{error}</p> : null}
  </>;
}

/** Dia do pagamento da conta (DD/MM/AAAA, no horário da pousada); null quando a rota não informou. */
export function paymentDay(paidAt: string | null | undefined): string | null {
  const time = typeof paidAt === "string" ? Date.parse(paidAt) : Number.NaN;
  return Number.isFinite(time) ? new Date(time - 3 * 60 * 60 * 1000).toISOString().slice(0, 10).split("-").reverse().join("/") : null;
}

export function AccountChoiceContent({ message, choices, onChoose }: { message: string; choices: readonly ConsumptionAccountPanel[]; onChoose: (accountId: string) => void }) {
  return <>
    <p className={styles.confirmSentence}>{message}</p>
    <ul className={styles.choices}>{choices.map(entry => <li key={entry.accountId}>
      <button type="button" className={styles.secondary} onClick={() => onChoose(entry.accountId)}>
        {entry.label} · {formatCents(entry.preview?.amountCents)}</button>
    </li>)}</ul>
    <p className={styles.hint}>Cada conta de consumo recebe a sua própria nota.</p>
  </>;
}

export function ResultContent({ feedback, test }: { feedback: NoteFeedback; test?: boolean }) {
  return <>
    <NoteFeedbackLine value={feedback}/>
    {test && feedback.tone !== "danger" ? <p className={styles.testWarning}><strong>{TEST_NOTE_WARNING}.</strong></p> : null}
  </>;
}

// ---------------------------------------------------------------------------------------------------------------
// Diálogo
// ---------------------------------------------------------------------------------------------------------------

type Phase = "loading" | "confirm" | "sending" | "result";

export function NoteIssueDialog({ reference, kind, accountId, onDone, checkoutPassed = true, transport = browserIssueTransport }: NoteIssueDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<ReservationNotesPanelData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chosenAccount, setChosenAccount] = useState<string | null>(accountId ?? null);
  /** Conta do último pedido: depois do resultado, só as OUTRAS contas são oferecidas. */
  const [lastAccount, setLastAccount] = useState<string | null>(null);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [cpfInput, setCpfInput] = useState("");
  /** Forma de pagamento escolhida, quando a conta não tem forma registrada. */
  const [paymentMethod, setPaymentMethod] = useState("");
  /** Produtos informados (e conferidos pelo servidor) para um consumo lançado à mão. */
  const [manualChoice, setManualChoice] = useState<ManualProductsChoice | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Valor novo informado pelo servidor na recusa: é o que a confirmação reaberta mostra e envia. */
  const [seenOverride, setSeenOverride] = useState<number | null>(null);
  const [result, setResult] = useState<NoteFeedback | null>(null);
  const outcome = useRef<NoteIssueOutcome>({ issued: false, changed: false, feedback: null, accountId: accountId ?? null, data: null });
  const finished = useRef(false);
  const inFlight = useRef(false);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);

  // Montar = abrir. Ao desmontar não se chama close(): o evento de fechar chegaria depois e contaria como "a pessoa fechou".
  useEffect(() => {
    const node = ref.current;
    if (node && !node.open) node.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadReservationNotes(reference, controller.signal).then(fresh => {
      if (controller.signal.aborted) return;
      outcome.current.data = fresh;
      setData(fresh); setLoadError(null); setPhase("confirm");
    }).catch(caught => {
      if (controller.signal.aborted) return;
      setLoadError(notesLoadMessage(caught)); setPhase("confirm");
    });
    return () => controller.abort();
  }, [reference, attempt]);

  function finish() {
    if (finished.current) return;
    finished.current = true;
    done.current(outcome.current);
  }
  function close() {
    if (inFlight.current) return;
    const node = ref.current;
    if (node?.open) node.close(); else finish();
  }
  function retryLoad() { setPhase("loading"); setLoadError(null); setNotice(null); setError(null); setSeenOverride(null); setAttempt(value => value + 1); }

  const lodgingPlan: LodgingIssuePlan | null = data && kind === "lodging" ? lodgingIssuePlan(data, checkoutPassed) : null;
  // Consumo lançado à mão: a prévia vem dos produtos informados nesta confirmação (ver consumption-issue-extras.tsx).
  const manualAccount = kind === "consumption" ? manualProductsAccount(data, chosenAccount, manualChoice) : null;
  const consumptionPlan: ConsumptionIssuePlan | null = data && kind === "consumption" ? consumptionIssuePlan(withManualProducts(data, manualChoice), chosenAccount) : null;
  const shownRecipient = recipient ?? (lodgingPlan?.ready ? lodgingPlan.recipient : null) ?? EMPTY_RECIPIENT;
  const parsedRecipient = parseRecipient(shownRecipient);
  const cpf = parseConsumerCpf(cpfInput);
  const lodgingAmount = lodgingPlan?.ready ? seenOverride ?? lodgingPlan.amountCents : null;
  const ready = phase === "confirm" && !loadError && (lodgingPlan?.ready === true || consumptionPlan?.ready === true);
  // Conta paga sem forma de pagamento registrada (ou consumo lançado à mão): a forma é escolhida aqui.
  const paymentOptions = consumptionPlan?.ready ? consumptionPlan.paymentOptions : [];
  const paymentChosen = !paymentOptions.length || paymentOptions.some(option => option.method === paymentMethod);
  const canConfirm = ready && (kind === "lodging" ? !!parsedRecipient && lodgingAmount !== null : cpf.ok && paymentChosen);
  const busy = phase === "sending";

  function settle(outcomeResult: IssueResult, account: string | null) {
    outcome.current = { ...outcome.current, changed: true, accountId: account, data: outcomeResult.data ?? outcome.current.data };
    setLastAccount(account);
    if (outcomeResult.data) setData(outcomeResult.data);
    const step = afterIssue(kind, outcomeResult);
    if (step.phase === "confirm") {
      // Valor ou conta mudou (nada foi enviado): a confirmação reabre com o valor novo. Ou a nota não saiu: mostra o motivo.
      setNotice(step.notice); setError(step.error); setSeenOverride(step.seenAmountCents); setPhase("confirm");
      return;
    }
    outcome.current = { ...outcome.current, feedback: step.feedback, issued: outcome.current.issued || step.issued };
    setNotice(null); setSeenOverride(null); setError(null); setResult(step.feedback); setPhase("result");
  }

  async function confirm() {
    if (inFlight.current || !canConfirm) return;
    inFlight.current = true; setPhase("sending"); setError(null);
    // A partir daqui a situação das notas pode mudar, mesmo que a janela seja fechada antes da resposta.
    outcome.current = { ...outcome.current, changed: true };
    try {
      if (kind === "lodging" && lodgingPlan?.ready && parsedRecipient && lodgingAmount !== null) {
        settle(await issueLodgingNote(transport, { reference, recipient: parsedRecipient, seenAmountCents: lodgingAmount, revision: lodgingPlan.revision }), null);
      } else if (kind === "consumption" && consumptionPlan?.ready && cpf.ok) {
        const { account, amountCents, itemsHash, accountVersion } = consumptionPlan;
        const requestId = consumptionRequestId(account.accountId, cpf.cpf, itemsHash);
        const issued = await issueConsumptionNote(transport, { reference, accountId: account.accountId, consumerCpf: cpf.cpf, requestId,
          seen: { amountCents, itemsHash, accountVersion },
          ...(paymentOptions.length ? { paymentMethod } : {}),
          ...(manualChoice?.accountId === account.accountId ? { manualItems: manualChoice.items } : {}) });
        if (issued.answered) settleConsumptionRequest(account.accountId, cpf.cpf, itemsHash);
        settle(issued, account.accountId);
      }
    } catch {
      settle({ kind: "failed", certain: false, message: UNCERTAIN_MESSAGE, data: null }, chosenAccount);
    } finally {
      inFlight.current = false;
    }
  }

  // No resultado a conta já não está "pronta para emitir": o ambiente de teste vem da leitura, não do plano.
  const test = kind === "consumption" && data?.consumption.environment === "homologation";
  const next = phase === "result" && kind === "consumption" && data ? issuableAccounts(data).filter(entry => entry.accountId !== lastAccount) : [];
  const confirmLabel = busy ? "Enviando…" : notice ? "Confirmar o novo valor e emitir" : "Emitir nota agora";

  return <dialog ref={ref} className={styles.dialog} aria-labelledby={titleId} aria-busy={phase === "loading" || busy}
    onClose={finish} onCancel={event => { if (inFlight.current) event.preventDefault(); }}>
    <h3 id={titleId}>{TITLES[kind]}</h3>
    <div className={styles.dialogBody}>
      {phase === "loading" ? <p className={styles.hint} role="status">Conferindo os valores desta reserva…</p> : null}
      {phase !== "loading" && loadError ? <p className={styles.feedback} data-tone="danger" role="alert">{loadError} Nada foi emitido.</p> : null}
      {phase === "result" && result ? <ResultContent feedback={result} test={test}/> : null}
      {(phase === "confirm" || phase === "sending") && !loadError ? <>
        {lodgingPlan?.ready && lodgingAmount !== null ? <LodgingConfirmContent amountCents={lodgingAmount} consumptionOutsideCents={lodgingPlan.consumptionOutsideCents}
          includesConsumption={lodgingPlan.includesConsumption} carriesConsumption={lodgingPlan.carriesConsumption} breakdown={lodgingPlan.breakdown}
          recipient={shownRecipient} busy={busy} notice={notice} error={error} onRecipient={setRecipient}/> : null}
        {lodgingPlan && !lodgingPlan.ready ? <NotReadyContent message={lodgingPlan.message} blocks={lodgingPlan.blocks}/> : null}
        {manualAccount ? <ManualProductsStep key={manualAccount.accountId} account={manualAccount} busy={busy} choice={manualChoice} post={transport.post} onChoice={setManualChoice}/> : null}
        {consumptionPlan?.ready ? <ConsumptionConfirmContent account={consumptionPlan.account} amountCents={consumptionPlan.amountCents} test={consumptionPlan.test}
          nfceProduction={data?.consumption.nfceProduction}
          cpfInput={cpfInput} cpf={cpf} busy={busy} notice={notice} error={error} onCpf={setCpfInput}/> : null}
        {consumptionPlan?.ready ? <PaymentChoiceField options={paymentOptions} value={paymentMethod} busy={busy} onChange={setPaymentMethod}/> : null}
        {manualAccount && !manualChoice ? null : consumptionPlan && !consumptionPlan.ready ? (consumptionPlan.choices.length
          ? <AccountChoiceContent message={consumptionPlan.message} choices={consumptionPlan.choices} onChoose={setChosenAccount}/>
          : <><ChangeNotice message={notice}/><NotReadyContent message={consumptionPlan.message} blocks={consumptionPlan.blocks}/>
            {error ? <p className={styles.feedback} data-tone="danger" role="alert">{error}</p> : null}</>) : null}
      </> : null}
    </div>
    <div className={styles.dialogActions}>
      <button type="button" className={styles.secondary} onClick={close} disabled={busy}>{ready || busy ? "Voltar" : "Fechar"}</button>
      {phase !== "loading" && loadError ? <button type="button" className={styles.button} onClick={retryLoad}>Tentar de novo</button> : null}
      {phase === "result" && next.length ? <button type="button" className={styles.button}
        onClick={() => { setChosenAccount(next.length === 1 ? next[0].accountId : null); setCpfInput(""); setPaymentMethod(""); setManualChoice(null); setResult(null); setPhase("confirm"); }}>
        Emitir a nota de outra conta</button> : null}
      {ready || busy ? <button type="button" className={styles.button} onClick={() => void confirm()} disabled={busy || !canConfirm} aria-busy={busy}>
        {confirmLabel}</button> : null}
    </div>
  </dialog>;
}

export default NoteIssueDialog;
