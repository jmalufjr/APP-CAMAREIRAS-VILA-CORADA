"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import {
  NOTE_KIND_DOCUMENT_LABELS, type NoteKind, type ReservationNotesSummary,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
import { clearReservationMapCache } from "@/gestao/lib/reservations/reservation-map-cache";
import { gestaoPath } from "@/gestao/lib/base-path";
import { loadReservationNotes, notesLoadMessage, postFiscal } from "@/gestao/components/fiscal/note-issue-client";
import { NoteIssueDialog, type NoteIssueOutcome } from "@/gestao/components/fiscal/note-issue-dialog";
import { IssueConfirmation, NoteBlockList, NoteFeedbackLine as Feedback, NoteItemsTable, NoteStateBadge } from "@/gestao/components/fiscal/note-pieces";
import {
  INCLUDED_IN_LODGING_STATE, TEST_NOTE_STATE, lodgingNoteDiffers, noteStateDescription, shownNoteState, testNoteContext,
  type LodgingExpectedAmounts, type ShownNoteState,
} from "@/gestao/components/fiscal/note-state-display";
import { ReservationInvoicePdf } from "./reservation-invoice-pdf";
import {
  CANCEL_REASON_MAX, CANCEL_REASON_MIN, COVERED_BY_LODGING_MESSAGE, OFFICIAL_NOTE_LABEL, TEST_NOTE_WARNING, UNREAD_FEEDBACK,
  accountActionFeedback, accountStateNotes, courtesyLines, cancelReasonError, cleanCancelReason, consumptionAccountActions, consumptionContentsHint, consumptionCoveredByLodging, feedbackForState,
  formatCents, formatDateTime, isOfficialConsumptionNote, isOfficialLodgingNote, isOpenNoteState, isTestEnvironment, issuedAccountWarnings, lodgingActions, lodgingBlocks,
  lodgingBreakdownLines, lodgingContentsText, lodgingXmlHref, notesIntroText, previewBlocks, recipientLabel, sefazAuthorizationText, testOnlyIssue,
  blocksBeyondRoute, needsManualProducts, routeLink,
  type ConsumptionAccountPanel, type LodgingNotePanel, type NoteFeedback, type ReservationNotesPanelData,
} from "./reservation-notes-model";
import { INFORM_PRODUCTS_LABEL, ISSUE_CONSUMPTION_NOTE_LABEL } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import ledger from "./reservation-ledger.module.css";
import styles from "./reservation-notes-panel.module.css";

// As peças abaixo moram em components/fiscal (são as mesmas da confirmação compartilhada com a área fiscal).
export { IssueConfirmation, NoteBlockList, NoteItemsTable, NoteStateBadge };

const sentenceCase = (value: string) => value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1);

/** Nota de verdade já emitida: em verde, para ninguém ficar em dúvida se ela vale. */
function OfficialNote() {
  return <p className={styles.official} role="note"><i aria-hidden="true"/>{OFFICIAL_NOTE_LABEL}</p>;
}

function TestWarning() {
  return <p className={styles.testWarning} role="note"><strong>{TEST_NOTE_WARNING}.</strong> Este sistema está no ambiente de teste das notas de consumo: o que for emitido aqui serve só para conferência.</p>;
}

function ConfirmDialog({ open, title, confirmLabel, busyLabel, busy, disabled = false, danger = false, onConfirm, onClose, children }: {
  open: boolean; title: string; confirmLabel: string; busyLabel: string; busy: boolean; disabled?: boolean; danger?: boolean;
  onConfirm: () => void; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);
  return <dialog ref={ref} className={styles.dialog} aria-labelledby={titleId} onClose={onClose}
    onCancel={event => { if (busy) event.preventDefault(); }}>
    {open ? <>
      <h3 id={titleId}>{title}</h3>
      <div className={styles.dialogBody}>{children}</div>
      <div className={styles.dialogActions}>
        <button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>Voltar</button>
        <button type="button" className={danger ? styles.danger : styles.button} onClick={onConfirm} disabled={busy || disabled} aria-busy={busy}>
          {busy ? busyLabel : confirmLabel}</button>
      </div>
    </> : null}
  </dialog>;
}

function XmlDownload({ href, fileName, label = "Baixar XML" }: { href: string; fileName: string; label?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "error" | "denied">("idle");
  async function download() {
    if (state === "loading") return;
    setState("loading");
    try {
      const response = await fetch(href, { cache: "no-store" });
      if (response.status === 401 || response.status === 403) { setState("denied"); return; }
      const type = response.headers.get("content-type") ?? "";
      if (!response.ok || type.includes("json") || type.includes("html")) throw new Error("XML_UNAVAILABLE");
      const blob = await response.blob();
      if (blob.size < 50 || blob.size > 8_000_000) throw new Error("XML_INVALID");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = fileName; anchor.rel = "noopener";
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setState("idle");
    } catch {
      setState("error");
    }
  }
  return <>
    <button type="button" className={styles.secondary} onClick={() => void download()} disabled={state === "loading"} aria-busy={state === "loading"}>
      {state === "loading" ? "Baixando…" : label}</button>
    {state === "error" ? <span className={styles.inlineError} role="alert">Não foi possível baixar o XML agora. Isso não altera a nota.</span> : null}
    {state === "denied" ? <span className={styles.inlineError} role="alert">Seu acesso não permite baixar o XML. Peça a um administrador.</span> : null}
  </>;
}

type CardShell = { busy: boolean; feedback?: NoteFeedback | null };

/// ---- Hospedagem (NFS-e) ----

export function LodgingNoteCard({ lodging, canWrite, checkoutPassed, stage, busy, feedback, expected, onIssue, onCheck }: CardShell & {
  lodging: LodgingNotePanel; canWrite: boolean; checkoutPassed: boolean;
  /** Estágio da estadia, o mesmo que os selos usam: reserva cancelada sem nota não tem o que emitir. */
  stage?: string | null;
  /** Valor atual da reserva, para avisar quando a nota emitida ficou diferente. */
  expected?: LodgingExpectedAmounts | null;
  /** Abre a confirmação de emissão. */ onIssue: () => void; onCheck: () => Promise<void>;
}) {
  const fieldId = useId();
  const blocks = lodgingBlocks(lodging, checkoutPassed);
  const actions = lodgingActions(lodging, canWrite, blocks.length > 0);
  // O mesmo estado do selo do topo, da lista e do mapa.
  const shown = shownNoteState("lodging", lodging.state, { stage, checkoutPassed });
  // Reserva cancelada sem nota: o selo diz "Não se aplica" e o cartão não oferece emissão.
  const nothingToIssue = shown === "not_applicable" && lodging.state !== "not_applicable";
  const open = isOpenNoteState(lodging.state) && !nothingToIssue;
  const canPrepare = canWrite && open;
  // O XML da nota de hospedagem é só para administrador (a rota recusa os demais).
  const xmlHref = canWrite ? lodgingXmlHref(lodging) : null;
  const issuedCents = lodging.invoiceAmountCents ?? lodging.amountCents;
  const differs = lodging.status === "issued" && lodgingNoteDiffers({ state: "issued", amountCents: issuedCents, scope: lodging.scope }, expected);
  const currentCents = lodging.scope === "lodging_only" ? expected?.lodgingOnlyCents : expected?.totalCents;
  const explained = lodging.blocks.map(entry => entry.message);
  // "Hospedagem R$ X" e "Extras R$ Y" antes do valor da nota, quando a rota trouxe a composição.
  const parts = lodgingBreakdownLines(lodging.breakdown, lodging.amountCents).filter(line => !line.total);
  return <article className={styles.card} aria-labelledby={`${fieldId}-title`} aria-busy={busy}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>Hospedagem</p><h3 id={`${fieldId}-title`}>{NOTE_KIND_DOCUMENT_LABELS.lodging}</h3></div>
      <NoteStateBadge kind="lodging" state={shown}/>
    </header>
    <dl className={styles.facts}>
      {parts.map(line => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
      <div><dt>Valor da nota</dt><dd>{formatCents(lodging.amountCents, shown === "not_applicable" ? "—" : "A conferir")}</dd></div>
      <div><dt>Quem recebe a nota</dt><dd>{lodging.recipient ? sentenceCase(recipientLabel(lodging.recipient)) : "Não informado"}</dd></div>
      {lodging.number && (lodging.status === "issued" || lodging.status === "cancelled") ? <div><dt>Número</dt><dd>NFS-e {lodging.number}</dd></div> : null}
    </dl>
    {isOfficialLodgingNote(lodging) ? <OfficialNote/> : null}
    <p className={styles.hint}>{lodgingContentsText(lodging)}</p>

    {differs ? <p className={styles.notice} role="note"><strong>Confira a diferença de valor.</strong> Esta nota foi emitida por {formatCents(issuedCents)}, mas a reserva hoje daria uma nota de {formatCents(currentCents)}.
      {" "}A nota emitida não muda sozinha: confira com a contabilidade se é preciso cancelar no portal e emitir de novo.</p> : null}
    {lodging.state === "unavailable" ? <p className={styles.notice}>{noteStateDescription("lodging", "unavailable")}. Isso não quer dizer que a nota não existe.</p> : null}
    {lodging.state === "not_applicable" ? <p className={styles.hint}>{explained.length ? explained.join(" ") : `${noteStateDescription("lodging", "not_applicable")}.`}</p> : null}
    {nothingToIssue ? <p className={styles.hint}>{stage === "canceled" ? "Reserva cancelada: não há nota de hospedagem a emitir." : `${noteStateDescription("lodging", "not_applicable")}.`}</p> : null}
    {lodging.state === "rejected" ? <p className={styles.notice}>A última tentativa foi recusada e a nota não chegou a ser emitida. Revise quem recebe a nota e emita de novo.</p> : null}
    {lodging.state === "cancelled" ? <p className={styles.notice}>Esta nota foi cancelada e continua guardada no histórico. Se precisar, emita uma nova.</p> : null}
    {lodging.state === "processing" ? <p className={styles.notice}>A nota foi enviada e a resposta ainda não chegou. Consulte o resultado; não é preciso enviar de novo.</p> : null}
    {!open && !nothingToIssue && !["issued", "unavailable", "not_applicable", "processing"].includes(lodging.state)
      ? <p className={styles.hint}>{explained.length ? explained.join(" ") : `${noteStateDescription("lodging", lodging.state)}.`}</p> : null}

    {canPrepare ? <NoteBlockList blocks={blocks}/> : null}
    {canPrepare && !blocks.length && !actions.issue ? <p className={styles.notice}>Não foi possível calcular o valor desta nota agora. Atualize para tentar de novo; nada foi enviado.</p> : null}
    {!canWrite && open ? <p className={styles.hint}>Seu acesso permite consultar. Emitir a nota exige um administrador.</p> : null}

    <div className={styles.actions}>
      {canPrepare ? <button type="button" className={styles.button} disabled={busy || !actions.issue} onClick={onIssue}>
        {lodging.state === "cancelled" ? "Emitir nova nota" : "Emitir nota"}</button> : null}
      {actions.query ? <button type="button" className={styles.button} disabled={busy} aria-busy={busy} onClick={() => void onCheck()}>
        {busy ? "Consultando…" : "Consultar resultado"}</button> : null}
      {actions.files && lodging.invoiceId ? <ReservationInvoicePdf id={lodging.invoiceId} number={lodging.number} cancelled={lodging.status === "cancelled"}
        label={lodging.status === "cancelled" ? "Ver PDF da nota cancelada" : "Ver PDF"} quiet={lodging.status === "cancelled"}/> : null}
      {actions.files && xmlHref ? <XmlDownload href={xmlHref} fileName={`nfse-${lodging.number ?? "hospedagem"}.xml`}/> : null}
      {actions.files && xmlHref && lodging.status === "cancelled" ? <XmlDownload href={`${xmlHref}${xmlHref.includes("?") ? "&" : "?"}tipo=cancelamento`}
        fileName={`nfse-${lodging.number ?? "hospedagem"}-cancelamento.xml`} label="Baixar XML do cancelamento"/> : null}
    </div>
    {canPrepare && actions.issue ? <p className={styles.hint}>Ao clicar, você confere o valor e escolhe quem recebe a nota antes de enviar.</p> : null}
    {lodging.status === "issued" ? <div className={styles.cancelBox}>
      <strong>Precisa cancelar?</strong>
      <p className={styles.hint}>A nota de hospedagem é cancelada no portal nacional da nota de serviço. Depois de cancelar lá, confirme aqui para liberar uma nova emissão. Este botão só consulta: não cancela nem emite nada.</p>
      {actions.cancel ? <button type="button" className={styles.secondary} disabled={busy} aria-busy={busy} onClick={() => void onCheck()}>
        {busy ? "Consultando…" : "Já cancelei no portal — conferir"}</button> : null}
    </div> : null}
    <Feedback value={feedback}/>
    {lodging.description || lodging.manageHref ? <details className={styles.details}><summary>Detalhes</summary>
      {lodging.description ? <p className={styles.hint}>Texto do serviço na nota: {lodging.description}</p> : null}
      {lodging.manageHref ? <p className={styles.hint}><Link className={styles.textLink} href={lodging.manageHref}>Ver esta nota na área fiscal <span aria-hidden="true">→</span></Link></p> : null}
    </details> : null}
  </article>;
}

// ---- Consumo (NFC-e) ----

export function ConsumptionAccountCard({ account, canWrite, test, busy, feedback, covered = false, onIssue, onQuery, onCancel }: CardShell & {
  account: ConsumptionAccountPanel; canWrite: boolean; test: boolean;
  /** A nota de hospedagem já levou o consumo desta reserva: nada de nota de consumo nova. */ covered?: boolean;
  /** Abre a confirmação de emissão desta conta. */ onIssue: () => void; onQuery: (documentId: string) => Promise<void>;
  onCancel: (documentId: string, reason: string) => Promise<boolean>;
}) {
  const fieldId = useId();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const { preview, document: note } = account;
  const actions = consumptionAccountActions(account, canWrite, covered);
  const blocks = previewBlocks(preview);
  const openState = isOpenNoteState(account.state);
  const reasonError = cancelReasonError(reason);
  const amountCents = openState ? preview?.amountCents ?? null : note?.amountCents ?? preview?.amountCents ?? null;
  const number = note?.number !== null && note?.number !== undefined ? String(note.number) : null;
  const testNote = account.state === TEST_NOTE_STATE || (note?.status === "issued" && note.environment === "homologation");
  // No ambiente de teste, conta cujo consumo sai na nota de hospedagem ainda pode receber uma nota de teste.
  const testOnly = testOnlyIssue(account);
  const startable = openState || testOnly;
  const canStart = startable && canWrite && !!preview && !covered;
  const stateNotes = accountStateNotes(account);
  // Consumo pendente: onde resolver o motivo, e a ação "Informar produtos" do consumo lançado à mão.
  const pendingLink = startable ? routeLink(account) : null;
  const informProducts = canWrite && !covered && needsManualProducts(account);
  // Nota de verdade (produção) emitida: vale, e mostra a autorização da SEFAZ quando a rota trouxe.
  const official = !testNote && isOfficialConsumptionNote(note);
  const authorization = official ? sefazAuthorizationText(note) : null;

  async function confirmCancel() {
    if (!note || reasonError) return;
    const done = await onCancel(note.id, cleanCancelReason(reason));
    if (done) setReason("");
    setCancelling(false);
  }

  return <section className={styles.account} aria-labelledby={`${fieldId}-title`} aria-busy={busy}>
    <header className={styles.accountHeader}>
      <h4 id={`${fieldId}-title`}>{account.label}</h4>
      <NoteStateBadge kind="consumption" state={account.state}/>
    </header>
    <dl className={styles.facts}>
      <div><dt>{openState || note ? "Valor da nota" : "Valor do consumo"}</dt><dd>{formatCents(amountCents)}</dd></div>
      {note && !openState ? <div><dt>Consumidor</dt><dd>{note.consumerIdentified ? "Com CPF na nota" : "Sem CPF na nota"}</dd></div> : null}
      {preview?.paymentLabel ? <div><dt>Pagamento</dt><dd>{preview.paymentLabel}{formatDateTime(preview.paidAt) ? ` · ${formatDateTime(preview.paidAt)}` : ""}</dd></div> : null}
      {number && (note?.status === "issued" || note?.status === "cancelled") ? <div><dt>Número</dt><dd>NFC-e {number}</dd></div> : null}
      {authorization ? <div><dt>Autorização da SEFAZ</dt><dd>{authorization}</dd></div> : null}
    </dl>

    {official ? <OfficialNote/> : null}
    {testNote ? <p className={styles.testWarning} role="note"><strong>{TEST_NOTE_WARNING}.</strong> Esta nota foi emitida no ambiente de teste e não vale como nota do consumo.</p> : null}
    {account.state === "unavailable" ? <p className={styles.notice}>{noteStateDescription("consumption", "unavailable")}. Isso não quer dizer que a nota não existe.</p> : null}
    {account.state === "rejected" ? <p className={styles.notice}>A última tentativa foi recusada e a nota não foi emitida{note?.rejectionMessage ? `: ${note.rejectionMessage.replace(/[.\s]+$/, "")}.` : "."} Depois de corrigir, emita de novo.</p> : null}
    {account.state === "cancelled" ? <p className={styles.notice}>A nota desta conta foi cancelada{formatDateTime(note?.cancelledAt) ? ` em ${formatDateTime(note?.cancelledAt)}` : ""}{note?.cancellationReason ? `. Motivo: ${note.cancellationReason.replace(/[.\s]+$/, "")}.` : "."}</p> : null}
    {account.state === "processing" ? <p className={styles.notice}>A nota foi enviada e a confirmação ainda não chegou. Consulte o resultado; não é preciso enviar de novo.</p> : null}
    {stateNotes.map(message => <p key={message} className={styles.hint}>{message}</p>)}
    {pendingLink && !informProducts ? <p className={styles.hint}><Link className={styles.textLink} href={pendingLink.href}>{pendingLink.label} <span aria-hidden="true">→</span></Link></p> : null}
    {issuedAccountWarnings(account).map(entry => <p key={entry.code} className={styles.notice} role="note"><strong>Atenção:</strong> {entry.message}</p>)}
    {openState && !preview ? <p className={styles.notice}>{account.previewError ?? "Não foi possível montar a prévia desta conta agora."} Atualize para tentar de novo; nada foi enviado.</p> : null}

    {preview && preview.items.length ? <details className={styles.optional} open={openState}>
      <summary>{openState || note ? "Itens da nota" : "Itens da conta"} <small>({preview.items.length})</small></summary>
      <NoteItemsTable preview={preview}/>
    </details> : null}
    {courtesyLines(preview).map(line => <p key={line} className={styles.hint}>{line}</p>)}

    {startable && !covered ? <NoteBlockList blocks={blocksBeyondRoute(account).filter(entry => !stateNotes.includes(entry.message))}/> : null}
    {startable && !covered && preview && !blocks.length && !preview.canIssue ? <p className={styles.notice}>Esta conta ainda não pode receber nota. Atualize a página para conferir de novo.</p> : null}
    {!canWrite && openState ? <p className={styles.hint}>Seu acesso permite consultar. Emitir a nota exige um administrador.</p> : null}

    <div className={styles.actions}>
      {canStart ? <button type="button" className={styles.button} disabled={busy || !(actions.issue || informProducts)} onClick={onIssue}>
        {informProducts ? INFORM_PRODUCTS_LABEL : testOnly ? "Emitir nota de teste" : account.state === "cancelled" ? "Emitir nova nota de consumo" : ISSUE_CONSUMPTION_NOTE_LABEL}</button> : null}
      {actions.query && note ? <button type="button" className={account.state === "processing" ? styles.button : styles.secondary} disabled={busy} aria-busy={busy}
        onClick={() => void onQuery(note.id)}>{busy ? "Consultando…" : account.state === "rejected" ? "Conferir a recusa na SEFAZ" : "Consultar resultado"}</button> : null}
      {actions.files && note ? <>
        <ReservationInvoicePdf kind="nfce" id={note.id} number={number} cancelled={note.status === "cancelled"} test={test || note.environment === "homologation"}
          label={note.status === "cancelled" ? "Ver PDF da nota cancelada" : "Ver PDF"} quiet={note.status === "cancelled"}/>
        <XmlDownload href={gestaoPath(`/api/fiscal/nfce/${encodeURIComponent(note.id)}/xml`)} fileName={`nfce-${number ?? "consumo"}.xml`}/>
        {note.status === "cancelled" && canWrite ? <XmlDownload href={account.cancellationXmlHref ?? gestaoPath(`/api/fiscal/nfce/${encodeURIComponent(note.id)}/xml?tipo=cancelamento`)}
          fileName={`nfce-${number ?? "consumo"}-cancelamento.xml`} label="Baixar XML do cancelamento"/> : null}
      </> : null}
      {actions.cancel ? <button type="button" className={styles.dangerQuiet} disabled={busy} onClick={() => setCancelling(true)}>Cancelar nota</button> : null}
    </div>
    {canStart && actions.issue ? <p className={styles.hint}>{testOnly ? "Neste ambiente de teste você pode emitir uma nota de teste desta conta. Ela não tem valor fiscal e não muda a nota de hospedagem. "
      : ""}Ao clicar, você confere o valor e informa o CPF (se o hóspede pedir) antes de enviar.</p> : null}
    {canStart && informProducts ? <p className={styles.hint}>Ao clicar, você escolhe os produtos deste consumo (da lista do frigobar e do bar), com quantidade e preço, e depois confere a nota antes de enviar.</p> : null}
    {note?.status === "issued" && actions.query ? <p className={styles.hint}>“Consultar resultado” só confere a situação desta nota na SEFAZ (por exemplo, depois de um cancelamento sem resposta). Não emite nem cancela nada.</p> : null}
    <Feedback value={feedback}/>

    {note ? <details className={styles.details}><summary>Detalhes</summary>
      <dl className={styles.technical}>
        <div><dt>Série e número</dt><dd>{note.series ?? "—"} / {note.number ?? "—"}</dd></div>
        <div><dt>Ambiente</dt><dd>{note.environment === "homologation" ? "Teste (sem valor fiscal)" : note.environment === "production" ? "Produção" : "—"}</dd></div>
        {note.accessKey ? <div><dt>Chave de acesso</dt><dd className={styles.code}>{note.accessKey}</dd></div> : null}
        {note.protocol ? <div><dt>Protocolo</dt><dd className={styles.code}>{note.protocol}</dd></div> : null}
        {formatDateTime(note.issuedAt) ? <div><dt>Emitida em</dt><dd>{formatDateTime(note.issuedAt)}</dd></div> : null}
        {note.rejectionCode ? <div><dt>Código da recusa</dt><dd className={styles.code}>{note.rejectionCode}</dd></div> : null}
      </dl>
    </details> : null}

    <ConfirmDialog open={cancelling} title="Cancelar nota de consumo" confirmLabel="Cancelar a nota" busyLabel="Cancelando…" busy={busy} danger
      disabled={reasonError !== null} onClose={() => setCancelling(false)} onConfirm={() => void confirmCancel()}>
      <p className={styles.confirmSentence}>Você vai cancelar a NFC-e {number ?? ""} de {formatCents(note?.amountCents)}. O cancelamento é definitivo e fica registrado na SEFAZ.</p>
      {test || testNote ? <p className={styles.testWarning}><strong>{TEST_NOTE_WARNING}.</strong></p> : null}
      <label className={styles.reason} htmlFor={`${fieldId}-reason`}><span>Motivo do cancelamento</span>
        <textarea id={`${fieldId}-reason`} rows={3} maxLength={CANCEL_REASON_MAX} value={reason} disabled={busy} onChange={event => setReason(event.target.value)}
          aria-invalid={reason.length > 0 && reasonError !== null} aria-describedby={`${fieldId}-reason-help`}
          placeholder="Ex.: nota emitida com o CPF errado, a pedido do hóspede."/></label>
      <p id={`${fieldId}-reason-help`} className={reason.length > 0 && reasonError ? styles.inlineError : styles.hint}>
        {reasonError ?? `Motivo com ${cleanCancelReason(reason).length} caracteres.`} Mínimo de {CANCEL_REASON_MIN}, máximo de {CANCEL_REASON_MAX}.</p>
    </ConfirmDialog>
  </section>;
}

export function ConsumptionNoteCard({ consumption, lodging, canWrite, busyKey, feedback, onIssue, onQuery, onCancel }: {
  consumption: ReservationNotesPanelData["consumption"]; lodging: Pick<LodgingNotePanel, "state" | "scope"> & Partial<Pick<LodgingNotePanel, "status">>; canWrite: boolean;
  busyKey: string | null; feedback: Readonly<Record<string, NoteFeedback | undefined>>;
  /** Abre a confirmação de emissão da conta. */ onIssue: (accountId: string) => void;
  onQuery: (accountId: string, documentId: string) => Promise<void>;
  onCancel: (accountId: string, documentId: string, reason: string) => Promise<boolean>;
}) {
  const titleId = useId();
  const test = isTestEnvironment(consumption.environment);
  const covered = consumptionCoveredByLodging(lodging, consumption.environment);
  const waiting = consumption.accounts.some(entry => isOpenNoteState(entry.state));
  // Com o consumo já dentro da nota de hospedagem, o cartão não pode dizer "Pendente".
  const shown: ShownNoteState = covered && isOpenNoteState(consumption.state) ? INCLUDED_IN_LODGING_STATE : consumption.state;
  return <article className={styles.card} aria-labelledby={titleId}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>Consumo</p><h3 id={titleId}>{NOTE_KIND_DOCUMENT_LABELS.consumption}</h3></div>
      <NoteStateBadge kind="consumption" state={shown}/>
    </header>
    {test ? <TestWarning/> : null}
    <p className={styles.hint}>{consumptionContentsHint(consumption.nfceProduction)} Cada conta de consumo paga recebe a sua própria nota.</p>
    <NoteBlockList blocks={consumption.blocks}/>
    {waiting && covered ? <p className={styles.notice} role="note">{COVERED_BY_LODGING_MESSAGE}</p> : null}
    {consumption.hasTestNote && !test && shown !== TEST_NOTE_STATE ? <p className={styles.testWarning} role="note"><strong>Há nota de teste para este consumo.</strong> Ela não tem valor fiscal e não conta como nota emitida.</p> : null}
    {consumption.state === "unavailable" && !consumption.accounts.length ? <p className={styles.notice}>{noteStateDescription("consumption", "unavailable")}. Isso não quer dizer que não há consumo ou que a nota não existe.</p> : null}
    {consumption.state !== "unavailable" && !consumption.accounts.length ? <p className={styles.empty}>Esta reserva não tem consumo de bar ou frigobar registrado. Não há nota de consumo a emitir.</p> : null}
    {consumption.truncated ? <p className={styles.notice}>Esta reserva tem mais contas de consumo do que cabem aqui. <Link className={styles.textLink} href={gestaoPath("/fiscal/emitidas")}>Ver todas em Notas emitidas <span aria-hidden="true">→</span></Link></p> : null}
    {consumption.accounts.map(entry => <ConsumptionAccountCard key={`${entry.accountId}:${entry.document?.id ?? "nova"}:${entry.state}`} account={entry} canWrite={canWrite} test={test}
      covered={covered} busy={busyKey !== null} feedback={feedback[entry.accountId]}
      onIssue={() => onIssue(entry.accountId)} onQuery={documentId => onQuery(entry.accountId, documentId)}
      onCancel={(documentId, reason) => onCancel(entry.accountId, documentId, reason)}/>)}
  </article>;
}

/** Cartão enquanto os dados completos não chegaram: mostra o estado que a página já leu, sem nenhuma ação. */
export function NoteCardPlaceholder({ kind, state, error }: { kind: NoteKind; state: ShownNoteState | null; error?: boolean }) {
  return <article className={styles.card} aria-busy={!error}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>{kind === "lodging" ? "Hospedagem" : "Consumo"}</p><h3>{NOTE_KIND_DOCUMENT_LABELS[kind]}</h3></div>
      {state ? <NoteStateBadge kind={kind} state={state}/> : null}
    </header>
    {state ? <p className={styles.hint}>{noteStateDescription(kind, state)}.</p> : null}
    {error ? null : <div className={styles.skeleton} aria-hidden="true"><span/><span/><span/></div>}
  </article>;
}

// ---------------------------------------------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------------------------------------------

export function ReservationNotesPanel({ reference, initial, checkoutPassed, stage, environment, nfceProduction, expected, stamp }: {
  reference: string;
  /** Estágio da estadia (o mesmo dos selos do topo): o cartão mostra o mesmo estado que eles. */
  stage?: string | null;
  /** Selos que a página já leu: aparecem na hora, enquanto o painel busca o resto. */
  initial?: ReservationNotesSummary | null;
  /** O check-out já passou? Calculado no servidor; a rota de emissão confere de novo. */
  checkoutPassed: boolean;
  /** Ambiente das notas de consumo lidas pela página (para os selos iniciais). */
  environment?: string | null;
  /** A nota de consumo está ligada de verdade, pelo que a página já leu: vale para o cabeçalho enquanto o painel busca o resto. */
  nfceProduction?: boolean | null;
  /** Valor atual da reserva, para avisar quando a nota de hospedagem emitida ficou diferente. */
  expected?: LodgingExpectedAmounts | null;
  /** Muda quando a página é atualizada com valores novos (preço, consumo lançado): o painel relê as notas. */
  stamp?: string;
}) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [refresh, setRefresh] = useState(0);
  const requestKey = `${reference}:${refresh}`;
  const [data, setData] = useState<ReservationNotesPanelData | null>(null);
  const [load, setLoad] = useState<{ key: string; error: string | null } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, NoteFeedback | undefined>>({});
  const [issuing, setIssuing] = useState<{ kind: "lodging" } | { kind: "consumption"; accountId: string } | null>(null);
  const inFlight = useRef(false);
  // A página foi atualizada com valores novos (preço ou consumo mudou em outra parte da ficha): relê as notas.
  // Emitir, consultar ou cancelar uma nota não muda os valores da reserva, então a atualização que o próprio
  // painel pede depois de uma ação não dispara esta releitura.
  const [seenStamp, setSeenStamp] = useState(stamp);
  if (stamp !== seenStamp) {
    setSeenStamp(stamp);
    setRefresh(value => value + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    loadReservationNotes(reference, controller.signal).then(fresh => {
      if (controller.signal.aborted) return;
      setData(fresh); setLoad({ key: requestKey, error: null });
    }).catch(caught => {
      if (controller.signal.aborted) return;
      setLoad({ key: requestKey, error: notesLoadMessage(caught) });
    });
    return () => controller.abort();
  }, [reference, requestKey]);

  const loading = load?.key !== requestKey;
  const error = !loading ? load?.error ?? null : null;

  /** Uma ação por vez no painel inteiro: o botão fica desabilitado e um segundo clique não faz nada. */
  async function run<T>(key: string, fallback: T, action: () => Promise<T>): Promise<T> {
    if (inFlight.current) return fallback;
    inFlight.current = true; setBusyKey(key); setFeedback(current => ({ ...current, [key]: undefined }));
    try { return await action(); }
    finally { inFlight.current = false; setBusyKey(null); }
  }
  /** Avisa o resto da página (selos do topo) e o mapa de que a situação das notas mudou. */
  function announceChange() {
    // O mapa guarda a última resposta na memória da aba: depois de mexer numa nota ela não vale mais.
    clearReservationMapCache();
    startRefresh(() => router.refresh());
  }
  /** Relê o painel depois de uma ação e atualiza os selos do topo da página. */
  async function reread(): Promise<ReservationNotesPanelData | null> {
    const fresh = await loadReservationNotes(reference).catch(() => null);
    if (fresh) setData(fresh);
    announceChange();
    return fresh;
  }
  const say = (key: string, value: NoteFeedback) => setFeedback(current => ({ ...current, [key]: value }));

  /** A confirmação foi fechada: mostra no cartão o que aconteceu e atualiza o resto da página. */
  function issueDone(outcome: NoteIssueOutcome) {
    const target = issuing;
    setIssuing(null);
    if (!target || !outcome.changed) return;
    if (outcome.data) setData(outcome.data); else setRefresh(value => value + 1);
    const key = target.kind === "lodging" ? "lodging" : outcome.accountId ?? target.accountId;
    setFeedback(current => ({ ...current, [key]: outcome.feedback ?? undefined }));
    announceChange();
  }

  const checkLodging = () => run<void>("lodging", undefined, async () => {
    if (!data) return;
    const wasIssued = data.lodging.status === "issued";
    const result = await postFiscal("/api/fiscal/issuance", { action: "check", reference, revision: data.lodging.revision,
      ...(data.lodging.invoiceId ? { invoiceId: data.lodging.invoiceId } : {}) }, "Não foi possível consultar agora. Nada foi alterado.");
    if (!result.ok) { say("lodging", { tone: "danger", message: result.message }); return; }
    const fresh = await reread();
    if (result.body.status === "no_cancellation" || (wasIssued && fresh?.lodging.status === "issued"))
      say("lodging", { tone: "pending", message: "Consulta feita: o portal não registra cancelamento desta nota. Nada foi alterado." });
    else say("lodging", fresh ? feedbackForState("lodging", fresh.lodging.state) : UNREAD_FEEDBACK);
  });

  const queryConsumption = (accountId: string, documentId: string) => run<void>(accountId, undefined, async () => {
    const result = await postFiscal(`/api/fiscal/nfce/${encodeURIComponent(documentId)}/query`, {}, "Não foi possível consultar agora. Nada foi alterado.");
    const fresh = await reread();
    say(accountId, accountActionFeedback(accountId, fresh, result));
  });

  const cancelConsumption = (accountId: string, documentId: string, reason: string) => run<boolean>(accountId, false, async () => {
    const result = await postFiscal(`/api/fiscal/nfce/${encodeURIComponent(documentId)}/cancel`, { reason },
      "Não foi possível cancelar a nota. Confira a situação antes de tentar de novo.");
    const fresh = await reread();
    say(accountId, accountActionFeedback(accountId, fresh, result));
    return result.ok;
  });

  const startIssue = (target: NonNullable<typeof issuing>) => { if (busyKey === null) setIssuing(target); };
  const initialTest = testNoteContext(initial, environment);
  const initialState = (kind: NoteKind) => initial ? shownNoteState(kind, initial[kind].state, { stage, checkoutPassed, testEnvironment: initialTest.testEnvironment }) : null;
  // A regra das duas notas só é afirmada com a nota de consumo ligada de verdade. Desligada ou em teste, o consumo
  // sai na nota de hospedagem; e antes de os dados chegarem vale o que a página já leu (sem isso, a frase neutra).
  const intro = notesIntroText(data ? data.consumption.nfceProduction : nfceProduction);

  return <section className={`${ledger.section} ${styles.panel}`} id="notas" aria-labelledby="reservation-notes-title" aria-busy={loading && !data}>
    <header className={ledger.heading}>
      <div><span>Notas fiscais da reserva</span><h2 id="reservation-notes-title">Hospedagem e consumo</h2></div>
      <p>{intro} Nada é emitido sozinho: cada nota só sai depois que você confirma.</p>
    </header>
    <div className={styles.toolbar}>
      <span className={styles.hint} role="status">{loading ? "Conferindo a situação das notas…" : error ? "" : "Situação conferida agora."}</span>
      <button type="button" className={styles.ghost} onClick={() => setRefresh(value => value + 1)} disabled={loading || busyKey !== null}>
        {loading && data ? "Atualizando…" : "Atualizar"}</button>
    </div>
    {error ? <div className={styles.loadError} role="alert">
      <p>{error}{data ? " Os dados abaixo podem estar desatualizados." : " Nenhuma nota foi emitida ou alterada."}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={() => setRefresh(value => value + 1)}>Tentar novamente</button>
        <Link className={styles.ghost} href={gestaoPath(`/fiscal/emissao?reserva=${encodeURIComponent(reference)}`)}>Abrir na área fiscal</Link>
      </div>
    </div> : null}
    <div className={styles.cards}>
      {data ? <>
        <LodgingNoteCard key={`${data.lodging.invoiceId ?? "nova"}:${data.lodging.revision}`} lodging={data.lodging} canWrite={data.canWrite}
          checkoutPassed={checkoutPassed} stage={stage} busy={busyKey !== null} feedback={feedback.lodging} expected={expected}
          onIssue={() => startIssue({ kind: "lodging" })} onCheck={checkLodging}/>
        <ConsumptionNoteCard consumption={data.consumption} lodging={data.lodging} canWrite={data.canWrite} busyKey={busyKey} feedback={feedback}
          onIssue={accountId => startIssue({ kind: "consumption", accountId })} onQuery={queryConsumption} onCancel={cancelConsumption}/>
      </> : <>
        <NoteCardPlaceholder kind="lodging" state={initialState("lodging")} error={!!error}/>
        <NoteCardPlaceholder kind="consumption" state={initialState("consumption")} error={!!error}/>
      </>}
    </div>
    {issuing ? <NoteIssueDialog reference={reference} kind={issuing.kind} accountId={issuing.kind === "consumption" ? issuing.accountId : undefined}
      checkoutPassed={checkoutPassed} onDone={issueDone}/> : null}
  </section>;
}
