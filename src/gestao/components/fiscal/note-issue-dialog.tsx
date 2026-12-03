"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { parseRecipient } from "@/gestao/lib/integrations/fiscal/invoice";
import {
  CONSUMPTION_NOTE_CONTENTS, TEST_NOTE_WARNING, UNCERTAIN_MESSAGE, consumptionAmountLines, courtesyLines, formatCents, lodgingBreakdownLines,
  type ConsumptionAccountPanel, type LodgingBreakdown, type NoteBlock, type NoteFeedback, type ReservationNotesPanelData,
} from "@/gestao/components/reservations/reservation-notes-model";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import { PaymentChoiceField } from "./consumption-issue-extras";
import { browserIssueTransport, loadReservationNotes, notesLoadMessage } from "./note-issue-client";
import {
  afterIssue, consumerKey, consumptionIssuePlan, consumptionRequestId, issuableAccounts, issueConsumptionNote, issueLodgingNote, lodgingIssuePlan, settleConsumptionRequest,
  withCnpjRejectionHint, type ConsumptionIssuePlan, type IssueResult, type IssueTransport, type LodgingIssuePlan, type NoteIssueKind,
} from "./note-issue-flow";
import { IssueConfirmation, NoteBlockList, NoteFeedbackLine, NoteItemsTable, NoteLines } from "./note-pieces";
import { activePickedClient, identityFromClient, issuedNoteDocumentId, noteLinkRequest, pickedFromClient, type PickedClient } from "./note-client";
import { NoteClientPicker } from "./note-client-picker";
import { CompetenceField, competenceMessage } from "./note-competence-field";
import {
  CONSUMPTION_CNPJ_NOTICE, CONSUMPTION_PHONE_NOTE, NAME_CUT_MESSAGE, NAME_MAX, applyLookupToIdentity, applySuggestedName, caretAfterDigits,
  changeIdentityDocument, changeIdentityEmail, changeIdentityName, changeIdentityPhone, checkIdentity, createTaxIdLookupScheduler, digitsBeforeCaret, documentFieldMessage,
  FOREIGN_GUEST_LABEL, FOREIGN_GUEST_NOTE, foreignGuestByDefault, identityFromGuest, identityFromSaved, nameRequired, lookupCardView, lookupInvalidMessage, lookupStateFor, readTaxId,
  type IdentityCheck, type IdentityNoteKind, type NoteGuest, type NoteIdentity, type TaxIdLookupState,
} from "./note-recipient";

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
 *
 * Quem recebe a nota: CPF ou CNPJ, nome, telefone e e-mail, iguais nas duas notas (ver note-recipient.ts). Os campos
 * já abrem com o titular da reserva (dados da Stays) e são todos editáveis. A nota sai com os dados do beneficiário:
 * nome e CPF/CNPJ obrigatórios, telefone e e-mail opcionais; sem dados, só com o switch "Só passaporte".
 * Número completo e válido dispara a consulta que sugere o nome.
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

const IDLE_LOOKUP: TaxIdLookupState = { status: "idle" };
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
 * Cartãozinho com o que a consulta do CPF ou CNPJ trouxe: razão social, nome fantasia, cidade e a situação (verde
 * ou alerta). Com CPF não existe consulta de nome: o cartão diz "CPF válido." em tom neutro e o hóspede da reserva
 * aparece só no botão "Usar o nome do hóspede (...)", enquanto o campo não tiver esse nome.
 */
export function LookupCard({ lookup, kind = "lodging", currentName = "", busy = false, onUseName, guest }: {
  lookup: TaxIdLookupState; kind?: IdentityNoteKind;
  /** Titular da reserva: numa nota de reserva o nome é obrigatório, e as frases da consulta pedem o nome. */ guest?: NoteGuest | null;
  /** O que está no campo "Nome na nota": com o nome sugerido já lá, o botão não aparece. */ currentName?: string;
  busy?: boolean; onUseName?: () => void;
}) {
  const view = lookupCardView(lookup, kind, guest);
  if (!view) return null;
  const suggestion = view.suggestion;
  const offer = !!suggestion && !!onUseName && currentName.trim() !== suggestion.name.slice(0, NAME_MAX[kind]).trim();
  return <div className={styles.lookupCard} data-tone={view.tone} role="status" aria-live="polite">
    {view.title ? <strong>{view.title}</strong> : null}
    {view.lines.length ? <dl>{view.lines.map(line => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}</dl> : null}
    {view.status ? <span className={styles.lookupStatus} data-ok={view.tone === "warn" ? "false" : "true"}><i aria-hidden="true"/>{view.status}</span> : null}
    {view.message ? <p>{view.message}</p> : null}
    {offer ? <button type="button" className={styles.ghost} disabled={busy} onClick={onUseName}>{suggestion.button}</button> : null}
  </div>;
}

/**
 * "Quem recebe a nota": CPF ou CNPJ, nome, telefone e e-mail, sempre à vista e editáveis (pedido de 03/12/2026).
 * Na nota de uma reserva, nome e CPF/CNPJ são obrigatórios; telefone e e-mail, opcionais. O resultado da consulta
 * do número aparece com um número completo e válido.
 */
export function RecipientFields({ kind, identity, check, lookup = IDLE_LOOKUP, busy, onIdentity, guest, foreignGuest = false, onForeignGuest }: {
  kind: IdentityNoteKind; identity: NoteIdentity; check: IdentityCheck; lookup?: TaxIdLookupState; busy: boolean; onIdentity: (value: NoteIdentity) => void;
  /** Titular da reserva (Stays). undefined = a tela não informou; null = não foi possível ler o cadastro. */ guest?: NoteGuest | null;
  /** Switch "Só passaporte": ligado, a nota sai sem dados e o campo some. Sem onForeignGuest, o switch não aparece. */
  foreignGuest?: boolean; onForeignGuest?: (on: boolean) => void;
}) {
  const fieldId = useId();
  /** A pessoa saiu do campo (ou ele já veio preenchido): só aí 11 números que não fecham um CPF viram erro. */
  const [left, setLeft] = useState(true);
  // A máscara regrava o campo inteiro: sem isto, corrigir um número no meio jogava o cursor para o fim.
  const documentInput = useRef<HTMLInputElement>(null);
  const caretDigits = useRef<number | null>(null);
  useLayoutEffect(() => {
    const node = documentInput.current;
    const digits = caretDigits.current;
    caretDigits.current = null;
    if (!node || digits === null || node.ownerDocument.activeElement !== node) return;
    const position = caretAfterDigits(node.value, digits);
    node.setSelectionRange(position, position);
  });
  const reading = readTaxId(identity.document);
  // Enquanto a pessoa digita, 11 números que não fecham um CPF ainda não são erro, mas a frase já avisa (ver documentFieldMessage).
  const { error: documentError, help: documentHelp, warn: documentWarn } = documentFieldMessage(reading, check, !left, guest);
  const guestDocument = !!guest?.cpf && reading.status === "valid" && reading.digits === guest.cpf;
  // Enquanto a consulta busca o nome, a falta dele ainda não é erro.
  const waitingName = lookup.status === "loading" && !identity.name.trim();
  const nameError = !check.ok && check.field === "name" && !waitingName ? check.message : null;
  const emailError = !check.ok && check.field === "email" ? check.message : null;
  const phoneError = !check.ok && check.field === "phone" ? check.message : null;
  const showLookup = reading.status === "valid" && !documentError;
  // Só a nota de consumo corta o nome em 60 letras; o aviso some quando a pessoa mexe no nome.
  const nameCut = kind === "consumption" && identity.nameCut === true;
  const foreignSwitch = onForeignGuest ? <label className={styles.foreignSwitch}>
    <input type="checkbox" role="switch" checked={foreignGuest} disabled={busy} onChange={event => onForeignGuest(event.target.checked)}/>
    <span className={styles.foreignTrack} aria-hidden="true"/>
    <span>{FOREIGN_GUEST_LABEL}</span>
  </label> : null;
  if (foreignGuest) return <div className={styles.recipientBox} role="group" aria-labelledby={`${fieldId}-title`}>
    <p id={`${fieldId}-title`} className={styles.recipientTitle}>Quem recebe a nota</p>
    {foreignSwitch}
    <p className={styles.notice} role="note">{FOREIGN_GUEST_NOTE}</p>
  </div>;
  return <div className={styles.recipientBox} role="group" aria-labelledby={`${fieldId}-title`}>
    <p id={`${fieldId}-title`} className={styles.recipientTitle}>Quem recebe a nota</p>
    <div className={styles.field}>
      <label htmlFor={`${fieldId}-doc`}>CPF ou CNPJ na nota{guest !== undefined ? null : <> <small>(opcional)</small></>}</label>
      <input ref={documentInput} id={`${fieldId}-doc`} autoComplete="off" inputMode="numeric" maxLength={24} placeholder="Só os números" disabled={busy}
        value={identity.document} onBlur={() => setLeft(true)}
        onChange={event => {
          setLeft(false);
          caretDigits.current = digitsBeforeCaret(event.target.value, event.target.selectionStart);
          onIdentity(changeIdentityDocument(identity, event.target.value));
        }}
        aria-invalid={documentError !== null} aria-describedby={documentHelp ? `${fieldId}-doc-help` : undefined}/>
      {documentHelp ? <p id={`${fieldId}-doc-help`} className={documentError ? styles.inlineError : documentWarn ? styles.inlineWarn : styles.hint}
        role={documentError ? "alert" : documentWarn ? "status" : undefined}>{documentHelp}</p> : null}
      {guestDocument ? <p className={styles.hint}>{guest?.fromGuestForm ? "Indicado pelo hóspede na ficha enviada pelo link." : "CPF do titular da reserva, do cadastro da Stays."}</p> : null}
    </div>
    {foreignSwitch}
    {showLookup ? <>
      {kind === "consumption" && reading.kind === "cnpj" ? <p className={styles.notice} role="note">{CONSUMPTION_CNPJ_NOTICE}</p> : null}
      <LookupCard lookup={lookup} kind={kind} guest={guest} currentName={identity.name} busy={busy} onUseName={() => onIdentity(applySuggestedName(kind, identity, lookup))}/>
    </> : null}
    <div className={styles.field}>
      <label htmlFor={`${fieldId}-name`}>Nome na nota{nameRequired(kind, reading.kind, guest) ? null : <> <small>(opcional)</small></>}</label>
      <input id={`${fieldId}-name`} autoComplete="off" maxLength={NAME_MAX[kind]} disabled={busy} placeholder={waitingName ? "Buscando o nome…" : undefined}
        value={identity.name} onChange={event => onIdentity(changeIdentityName(identity, event.target.value))}
        aria-invalid={nameError !== null} aria-describedby={nameError ? `${fieldId}-name-help` : nameCut ? `${fieldId}-name-cut` : undefined}/>
      {nameError ? <p id={`${fieldId}-name-help`} className={styles.inlineError} role="alert">{nameError}</p> : null}
      {nameCut && !nameError ? <p id={`${fieldId}-name-cut`} className={styles.hint}>{NAME_CUT_MESSAGE}</p> : null}
    </div>
    <div className={styles.field}>
      <label htmlFor={`${fieldId}-phone`}>Telefone <small>(opcional)</small></label>
      <input id={`${fieldId}-phone`} type="tel" autoComplete="off" inputMode="tel" maxLength={24} disabled={busy} placeholder="Com DDD"
        value={identity.phone ?? ""} onChange={event => onIdentity(changeIdentityPhone(identity, event.target.value))}
        aria-invalid={phoneError !== null} aria-describedby={phoneError ? `${fieldId}-phone-help` : kind === "consumption" ? `${fieldId}-phone-note` : undefined}/>
      {phoneError ? <p id={`${fieldId}-phone-help`} className={styles.inlineError} role="alert">{phoneError}</p>
        : kind === "consumption" ? <p id={`${fieldId}-phone-note`} className={styles.hint}>{CONSUMPTION_PHONE_NOTE}</p> : null}
    </div>
    <div className={styles.field}>
      <label htmlFor={`${fieldId}-email`}>E-mail <small>(opcional)</small></label>
      <input id={`${fieldId}-email`} type="email" autoComplete="off" maxLength={kind === "consumption" ? 60 : 80} disabled={busy}
        value={identity.email} onChange={event => onIdentity(changeIdentityEmail(identity, event.target.value))}
        aria-invalid={emailError !== null} aria-describedby={emailError ? `${fieldId}-email-help` : undefined}/>
      {emailError ? <p id={`${fieldId}-email-help`} className={styles.inlineError} role="alert">{emailError}</p> : null}
    </div>
  </div>;
}

/**
 * O que a nota de hospedagem que vai ser emitida AGORA leva, em frases curtas: sempre e só diárias + extras lançados
 * na reserva. Nenhum consumo entra nela (decisão do dono); o consumo da reserva é dito à parte, como o que fica de fora.
 * includesConsumption e carriesConsumption continuam aceitos por quem já chama, mas não mudam mais as frases.
 */
export function lodgingContentSentences(input: { includesConsumption?: boolean; carriesConsumption?: boolean; consumptionOutsideCents: number | null }): string[] {
  const inside = "Entra nesta nota: diárias e extras lançados na reserva.";
  const outside = typeof input.consumptionOutsideCents === "number" && input.consumptionOutsideCents > 0
    ? `Fica de fora: o consumo da reserva (${formatCents(input.consumptionOutsideCents)}, com a taxa de serviço), que sai na nota de consumo.` : null;
  return outside ? [inside, outside] : [inside];
}

/** "Hospedagem R$ X", "Extras R$ Y", "Valor da nota R$ Z": o que compõe a nota, quando a leitura trouxe a composição. */
export function NoteAmountLines({ breakdown, amountCents }: { breakdown: LodgingBreakdown | null | undefined; amountCents: number }) {
  return <NoteLines lines={lodgingBreakdownLines(breakdown, amountCents)}/>;
}

export function LodgingConfirmContent({ amountCents, consumptionOutsideCents, includesConsumption = false, carriesConsumption = false, breakdown = null, identity, lookup = IDLE_LOOKUP,
  busy, notice, error, onIdentity, guest, foreignGuest = false, onForeignGuest, clientPicker = null, competence = null }: {
  /** Data de competência (NFS-e): o valor e a troca; null = a leitura não trouxe (o servidor usa o check-out). */
  competence?: { value: string; checkOutDate: string | null; onChange: (value: string) => void } | null;
  /** "Cliente cadastrado": escolher ou cadastrar o cliente da nota (some com o switch "Só passaporte"). */ clientPicker?: ReactNode;
  /** Titular da reserva (Stays): a nota não sai sem identificação, salvo com o switch "Só passaporte". */ guest?: NoteGuest | null;
  foreignGuest?: boolean; onForeignGuest?: (on: boolean) => void;
  amountCents: number; consumptionOutsideCents: number | null;
  /** O que compõe o valor (hospedagem, extras e consumo dentro da nota); sem ela, só a frase. */ breakdown?: LodgingBreakdown | null;
  /** A nota leva o consumo da estadia junto (enquanto a nota de consumo de verdade não está ligada). */ includesConsumption?: boolean;
  /** Nota só de hospedagem que leva algum consumo dentro. */ carriesConsumption?: boolean;
  /** O que está nos campos de quem recebe a nota. */ identity: NoteIdentity;
  /** Consulta do número que está no campo (sem ela, a pessoa só digita o nome). */ lookup?: TaxIdLookupState;
  busy: boolean; notice?: string | null; error?: string | null; onIdentity: (value: NoteIdentity) => void;
}) {
  const check = checkIdentity("lodging", identity, lookupInvalidMessage(lookup), guest, foreignGuest);
  return <>
    <ChangeNotice message={notice}/>
    <IssueConfirmation amountCents={amountCents} target={check.target}/>
    <NoteAmountLines breakdown={breakdown} amountCents={amountCents}/>
    {competence ? <CompetenceField value={competence.value} checkOutDate={competence.checkOutDate} busy={busy} onChange={competence.onChange}/> : null}
    {foreignGuest ? null : clientPicker}
    <RecipientFields kind="lodging" identity={identity} check={check} lookup={lookup} busy={busy} onIdentity={onIdentity} guest={guest}
      foreignGuest={foreignGuest} onForeignGuest={onForeignGuest}/>
    {lodgingContentSentences({ includesConsumption, carriesConsumption, consumptionOutsideCents }).map(sentence => <p key={sentence} className={styles.hint}>{sentence}</p>)}
    <p className={styles.hint}>Ao confirmar, você declara que conferiu o valor e que não existe outra nota válida para esta estadia, no portal ou em outro sistema. A nota não pode ser editada depois de emitida.</p>
    {error ? <p className={styles.feedback} data-tone="danger" role="alert">{error}</p> : null}
  </>;
}

export function ConsumptionConfirmContent({ account, amountCents, test, nfceProduction = null, identity, lookup = IDLE_LOOKUP, busy, notice, error, onIdentity, payment = null, guest, foreignGuest = false, onForeignGuest, clientPicker = null }: {
  /** "Cliente cadastrado": escolher ou cadastrar o cliente da nota (some com o switch "Só passaporte"). */ clientPicker?: ReactNode;
  /** Titular da reserva (Stays): a nota não sai sem identificação, salvo com o switch "Só passaporte". */ guest?: NoteGuest | null;
  foreignGuest?: boolean; onForeignGuest?: (on: boolean) => void;
  account: ConsumptionAccountPanel; amountCents: number; test: boolean;
  /** Campo da forma de pagamento (conta paga sem forma registrada): fica logo abaixo de quem recebe a nota. */ payment?: ReactNode;
  /** A nota de consumo está ligada de verdade: só então a confirmação afirma o que sai em cada nota. */ nfceProduction?: boolean | null;
  /** O que está nos campos de quem recebe a nota. */ identity: NoteIdentity;
  /** Consulta do número que está no campo (sem ela, a pessoa só digita o nome). */ lookup?: TaxIdLookupState;
  busy: boolean; notice?: string | null; error?: string | null; onIdentity: (value: NoteIdentity) => void;
}) {
  const preview = account.preview;
  const courtesy = courtesyLines(preview);
  const paidDay = paymentDay(preview?.paidAt);
  const check = checkIdentity("consumption", identity, lookupInvalidMessage(lookup), guest, foreignGuest);
  return <>
    <ChangeNotice message={notice}/>
    <IssueConfirmation amountCents={amountCents} target={check.target} test={test}/>
    <NoteLines lines={preview && preview.amountCents === amountCents ? consumptionAmountLines(preview) : []}/>
    {foreignGuest ? null : clientPicker}
    <RecipientFields kind="consumption" identity={identity} check={check} lookup={lookup} busy={busy} onIdentity={onIdentity} guest={guest}
      foreignGuest={foreignGuest} onForeignGuest={onForeignGuest}/>
    {payment}
    {nfceProduction === true && !test ? <p className={styles.hint}>{CONSUMPTION_NOTE_CONTENTS}. As diárias e os extras lançados na reserva saem na nota de hospedagem.</p> : null}
    {preview ? <p className={styles.hint}>{preview.items.length} {preview.items.length === 1 ? "item" : "itens"} da conta {account.label}
      {paidDay ? `, paga em ${paidDay}${preview.paymentLabel ? ` (${preview.paymentLabel})` : ""}` : ""}. A nota não pode ser editada depois de emitida.</p> : null}
    {courtesy.length ? <ul className={styles.blocks} aria-label="Itens de cortesia, fora da nota">{courtesy.map(line => <li key={line}><span>{line}</span></li>)}</ul> : null}
    {!test ? <p className={styles.hint}>Ao confirmar, você declara que este consumo não saiu em outra nota, no portal ou em outro sistema.</p> : null}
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
  /** O que a pessoa digitou em "Quem recebe a nota"; null = ainda não mexeu (vale quem já estava salvo na nota). */
  const [typedIdentity, setTypedIdentity] = useState<NoteIdentity | null>(null);
  /** Switch "Só passaporte"; null = a pessoa não mexeu (vale o que a Stays tem do titular). */
  const [foreignChoice, setForeignChoice] = useState<boolean | null>(null);
  /** Última resposta da consulta do CPF ou CNPJ. */
  const [settledLookup, setSettledLookup] = useState<TaxIdLookupState>(IDLE_LOOKUP);
  /** Cliente cadastrado escolhido (ou cadastrado) na confirmação; vale enquanto o CPF/CNPJ do campo for o dele. */
  const [pickedClient, setPickedClient] = useState<PickedClient | null>(null);
  /** Quem recebeu a nota no último pedido: depois da nota emitida, é vinculada a esse cliente no cadastro. */
  const issuedFor = useRef<{ check: IdentityCheck; picked: PickedClient | null } | null>(null);
  /** Forma de pagamento escolhida, quando a conta não tem forma registrada. */
  const [paymentMethod, setPaymentMethod] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Valor novo informado pelo servidor na recusa: é o que a confirmação reaberta mostra e envia. */
  const [seenOverride, setSeenOverride] = useState<number | null>(null);
  /** Data de competência escolhida na confirmação; null = a pessoa não mexeu (vale a salva na nota ou o check-out). */
  const [competenceChoice, setCompetenceChoice] = useState<string | null>(null);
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
  const consumptionPlan: ConsumptionIssuePlan | null = data && kind === "consumption" ? consumptionIssuePlan(data, chosenAccount) : null;
  // Titular da reserva na Stays: as notas saem em nome dele (ver NoteGuest). Tomador já salvo numa nota de
  // hospedagem preparada vale primeiro; sem ele, a confirmação abre com o titular.
  const guest: NoteGuest | null = data?.guest ?? null;
  const saved = lodgingPlan?.ready && lodgingPlan.recipient?.document ? identityFromSaved(lodgingPlan.recipient) : null;
  const identity = typedIdentity ?? saved ?? identityFromGuest(kind, guest);
  const foreignGuest = foreignChoice ?? (!saved && foreignGuestByDefault(guest));
  const reading = readTaxId(identity.document);
  const lookupFn = transport.lookup;
  const lookup = lookupFn ? lookupStateFor(reading, settledLookup) : IDLE_LOOKUP;
  const check = checkIdentity(kind, identity, lookupInvalidMessage(lookup), guest, foreignGuest);
  const lodgingAmount = lodgingPlan?.ready ? seenOverride ?? lodgingPlan.amountCents : null;
  const ready = phase === "confirm" && !loadError && (lodgingPlan?.ready === true || consumptionPlan?.ready === true);
  // Conta paga sem forma de pagamento registrada: a forma é escolhida aqui.
  const paymentOptions = consumptionPlan?.ready ? consumptionPlan.paymentOptions : [];
  const paymentChosen = !paymentOptions.length || paymentOptions.some(option => option.method === paymentMethod);
  const competence = lodgingPlan?.ready ? competenceChoice ?? lodgingPlan.competence : null;
  const competenceOk = !competence || competenceMessage(competence) === null;
  const canConfirm = ready && check.ok && (kind === "lodging" ? lodgingAmount !== null && competenceOk : paymentChosen);
  const busy = phase === "sending";
  const clientsTransport = transport.clients;
  const clientPicker = clientsTransport ? <NoteClientPicker reference={reference} identity={identity} busy={busy} transport={clientsTransport}
    picked={pickedClient} onClear={() => setPickedClient(null)}
    onPick={client => { setTypedIdentity(identityFromClient(kind, client)); setPickedClient(pickedFromClient(client)); }}/> : null;

  // A consulta do CPF ou CNPJ: espera a pessoa parar de digitar, cancela a anterior e nunca trava a emissão.
  const latestIdentity = useRef(identity);
  useEffect(() => { latestIdentity.current = identity; });
  const [scheduler] = useState(() => lookupFn ? createTaxIdLookupScheduler({
    lookup: (digits, signal) => lookupFn(digits, reference, signal),
    onSettled: state => {
      setSettledLookup(state);
      // O nome que veio da consulta entra no campo, a menos que a pessoa já tenha digitado um.
      if (state.status === "done") setTypedIdentity(current => applyLookupToIdentity(kind, current ?? latestIdentity.current, state.digits, state.result));
    },
  }) : null);
  const lookupDigits = reading.status === "valid" ? reading.digits : null;
  useEffect(() => {
    if (!scheduler || !lookupDigits) return;
    scheduler.request(lookupDigits);
    return () => scheduler.cancel();
  }, [scheduler, lookupDigits]);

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
    // Nota emitida: guarda no cadastro de clientes de quem é (melhor esforço, nunca muda o resultado mostrado).
    const clients = transport.clients;
    const link = step.issued && clients ? noteLinkRequest({ reference, kind, documentId: issuedNoteDocumentId(kind, outcomeResult.data, account),
      picked: issuedFor.current?.picked ?? null, check: issuedFor.current?.check ?? null }) : null;
    if (clients && link) void clients.link(link).catch(() => undefined);
    setNotice(null); setSeenOverride(null); setError(null); setResult(step.feedback); setPhase("result");
  }

  async function confirm() {
    if (inFlight.current || !canConfirm || !check.ok) return;
    // Quem recebe a nota de hospedagem passa pela mesma conferência da rota: em branco ou CPF/CNPJ com nome.
    const recipient = kind === "lodging" ? parseRecipient({ document: check.document ?? "", name: check.name ?? "", email: check.email ?? "", phone: check.phone ?? "" }) : null;
    if (kind === "lodging" && !recipient) return;
    inFlight.current = true; setPhase("sending"); setError(null);
    issuedFor.current = { check, picked: activePickedClient(identity, pickedClient) };
    // A partir daqui a situação das notas pode mudar, mesmo que a janela seja fechada antes da resposta.
    outcome.current = { ...outcome.current, changed: true };
    try {
      if (kind === "lodging" && lodgingPlan?.ready && recipient && lodgingAmount !== null) {
        settle(await issueLodgingNote(transport, { reference, recipient, seenAmountCents: lodgingAmount, revision: lodgingPlan.revision, foreignGuest, competence }), null);
      } else if (kind === "consumption" && consumptionPlan?.ready) {
        const { account, amountCents, itemsHash, accountVersion } = consumptionPlan;
        const consumer = consumerKey(check.document, check.name, check.email, check.phone);
        const requestId = consumptionRequestId(account.accountId, consumer, itemsHash);
        const issued = await issueConsumptionNote(transport, { reference, accountId: account.accountId, consumerDocument: check.document, consumerName: check.name,
          consumerEmail: check.email, consumerPhone: check.phone, requestId, foreignGuest,
          seen: { amountCents, itemsHash, accountVersion },
          ...(paymentOptions.length ? { paymentMethod } : {}), ...(account.source === "manual" ? { source: "manual" as const } : {}) });
        if (issued.answered) settleConsumptionRequest(account.accountId, consumer, itemsHash);
        settle(withCnpjRejectionHint(issued, account.accountId, check.document), account.accountId);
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
          identity={identity} lookup={lookup} busy={busy} notice={notice} error={error} onIdentity={setTypedIdentity} guest={guest}
          foreignGuest={foreignGuest} onForeignGuest={setForeignChoice} clientPicker={clientPicker}
          competence={competence !== null ? { value: competence, checkOutDate: lodgingPlan.checkOutDate, onChange: setCompetenceChoice } : null}/> : null}
        {lodgingPlan && !lodgingPlan.ready ? <NotReadyContent message={lodgingPlan.message} blocks={lodgingPlan.blocks}/> : null}
        {consumptionPlan?.ready ? <ConsumptionConfirmContent account={consumptionPlan.account} amountCents={consumptionPlan.amountCents} test={consumptionPlan.test}
          nfceProduction={data?.consumption.nfceProduction}
          identity={identity} lookup={lookup} busy={busy} notice={notice} error={error} onIdentity={setTypedIdentity} guest={guest} foreignGuest={foreignGuest} onForeignGuest={setForeignChoice}
          clientPicker={clientPicker}
          payment={<PaymentChoiceField options={paymentOptions} value={paymentMethod} busy={busy} onChange={setPaymentMethod}/>}/> : null}
        {consumptionPlan && !consumptionPlan.ready ? (consumptionPlan.choices.length
          ? <AccountChoiceContent message={consumptionPlan.message} choices={consumptionPlan.choices} onChoose={chosen => { setChosenAccount(chosen); setPaymentMethod(""); }}/>
          : <><ChangeNotice message={notice}/><NotReadyContent message={consumptionPlan.message} blocks={consumptionPlan.blocks}/>
            {error ? <p className={styles.feedback} data-tone="danger" role="alert">{error}</p> : null}</>) : null}
      </> : null}
    </div>
    <div className={styles.dialogActions}>
      <button type="button" className={styles.secondary} onClick={close} disabled={busy}>{ready || busy ? "Voltar" : "Fechar"}</button>
      {phase !== "loading" && loadError ? <button type="button" className={styles.button} onClick={retryLoad}>Tentar de novo</button> : null}
      {phase === "result" && next.length ? <button type="button" className={styles.button}
        onClick={() => { setChosenAccount(next.length === 1 ? next[0].accountId : null); setTypedIdentity(null); setPickedClient(null); setPaymentMethod(""); setResult(null); setPhase("confirm"); }}>
        Emitir a nota de outra conta</button> : null}
      {ready || busy ? <button type="button" className={styles.button} onClick={() => void confirm()} disabled={busy || !canConfirm} aria-busy={busy}>
        {confirmLabel}</button> : null}
    </div>
  </dialog>;
}

export default NoteIssueDialog;
