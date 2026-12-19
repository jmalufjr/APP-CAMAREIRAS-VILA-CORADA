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
import {
  IssueConfirmation, NoteBlockList, NoteFeedbackLine as Feedback, NoteIcon, NoteItemsTable, NoteLines, NoteStateBadge,
} from "@/gestao/components/fiscal/note-pieces";
import { MASKED_DOCUMENT_NOTE, maskedNoteTargetLabel, noteTargetLabel } from "@/gestao/components/fiscal/note-recipient";
import {
  INCLUDED_IN_LODGING_STATE, TEST_NOTE_STATE, lodgingNoteDiffers, noteStateDescription, shownNoteState, testNoteContext,
  type LodgingExpectedAmounts, type ShownNoteState,
} from "@/gestao/components/fiscal/note-state-display";
import { ReservationInvoicePdf } from "./reservation-invoice-pdf";
import {
  CANCEL_REASON_MAX, CANCEL_REASON_MIN, COVERED_BY_LODGING_MESSAGE, OFFICIAL_NOTE_LABEL, TEST_NOTE_WARNING, UNREAD_FEEDBACK,
  accountActionFeedback, accountStateNotes, courtesyLines, cancelReasonError, cleanCancelReason, consumptionAccountActions, consumptionAmountLines, consumptionContentsHint, consumptionCoveredByLodging,
  feedbackForState, formatCents, formatDateTime, isOfficialConsumptionNote, isOfficialLodgingNote, isOpenNoteState, isTestEnvironment, issuedAccountWarnings, issuedNoteFacts,
  lodgingActions, lodgingBlocks, lodgingBreakdownLines, lodgingWaiverPanelActions, lodgingContentsText, lodgingXmlHref, noteConsumerLabel, notesIntroText, previewBlocks, testOnlyIssue,
  blocksBeyondRoute, routeLink, LODGING_CANCEL_MOTIVES, type LodgingCancelCode,
  type ConsumptionAccountPanel, type LodgingNotePanel, type NoteAmountLine, type NoteFact, type NoteFeedback, type ReservationNotesPanelData,
} from "./reservation-notes-model";
import { ISSUE_CONSUMPTION_NOTE_LABEL } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import {
  LODGING_WAIVER_CONFIRM_TEXT, LODGING_WAIVER_MARK_ACTION, LODGING_WAIVER_NOTE_MAX, LODGING_WAIVER_UNDO_ACTION, LODGING_WAIVER_UNDO_TEXT,
} from "@/gestao/lib/integrations/fiscal/lodging-waiver";
import ledger from "./reservation-ledger.module.css";
import styles from "./reservation-notes-panel.module.css";

// As peças abaixo moram em components/fiscal (são as mesmas da confirmação compartilhada com a área fiscal).
export { IssueConfirmation, NoteBlockList, NoteItemsTable, NoteStateBadge };

/**
 * Painel "Notas fiscais" da reserva: dois cartões irmãos (hospedagem e consumo) com a MESMA estrutura, de cima
 * para baixo: cabeçalho (tipo + situação), valor em destaque, detalhamento em linhas, quem recebe a nota,
 * identificação da nota emitida, avisos, "Detalhes" e a barra de ações no rodapé.
 *
 * A barra de ações tem sempre a mesma ordem: [Emitir nota] [Ver PDF] [Baixar XML] e, separado à direita,
 * [Cancelar nota] (com confirmação). "Consultar resultado" fica dentro de "Detalhes"; só ganha destaque, fora
 * dela, quando a nota está "Aguardando resposta".
 */

/** Frase curta ao lado do botão de emitir: clicar abre a conferência, não envia nada. */
export const ISSUE_HINT = "Você confere o valor e quem recebe antes de enviar.";
/** Barra de ações de uma nota enviada e ainda sem resposta: a consulta está em destaque, logo acima. */
const AWAITING_BAR_NOTE = "Aguardando a resposta da nota.";
/** Quem recebe a nota, enquanto ela não foi emitida e ninguém foi informado. */
const RECIPIENT_TO_CHOOSE = { value: "A definir ao emitir", note: "Nome e CPF ou CNPJ obrigatórios; telefone e e-mail, opcionais." };

/** Nota de verdade já emitida: em verde, para ninguém ficar em dúvida se ela vale. */
function OfficialNote() {
  return <p className={styles.official} role="note"><i aria-hidden="true"/>{OFFICIAL_NOTE_LABEL}</p>;
}

function TestWarning() {
  return <p className={styles.testWarning} role="note"><strong>{TEST_NOTE_WARNING}.</strong> Ambiente de teste: o que for emitido aqui serve só para conferência.</p>;
}

// ---------------------------------------------------------------------------------------------------------------
// Blocos que os dois cartões usam, na mesma ordem
// ---------------------------------------------------------------------------------------------------------------

/** Valor em destaque. */
function AmountBlock({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return <div className={styles.amountBlock}><span>{label}</span><strong>{value}</strong>{note ? <small>{note}</small> : null}</div>;
}

/** Detalhamento em linhas. Só o total, sozinho, não é desenhado: o valor já está em destaque logo acima. */
function BreakdownLines({ lines }: { lines: readonly NoteAmountLine[] }) {
  return lines.some(line => !line.total) ? <NoteLines lines={lines}/> : null;
}

function RecipientBlock({ value, note }: { value: string; note?: string | null }) {
  return <div className={styles.recipient}><span>Quem recebe a nota</span><strong>{value}</strong>{note ? <small>{note}</small> : null}</div>;
}

/** Identificação da nota emitida: número, data e hora, protocolo e, na nota de verdade, o aviso de que ela vale. */
function IssuedIdentity({ facts, official, cancelled = false }: { facts: readonly NoteFact[]; official: boolean; /** Os dados são de uma nota cancelada. */ cancelled?: boolean }) {
  if (!facts.length && !official) return null;
  return <div className={styles.identity} data-official={official ? "true" : undefined}>
    {official ? <OfficialNote/> : null}
    {cancelled && !official ? <p className={styles.identityTitle}>Nota cancelada</p> : null}
    {facts.length ? <dl className={styles.idFacts}>{facts.map(fact =>
      <div key={fact.label}><dt>{fact.label}</dt><dd className={fact.code ? styles.code : undefined}>{fact.value}</dd></div>)}</dl> : null}
  </div>;
}

/**
 * "Consultar resultado" em destaque, fora de "Detalhes". Aparece em dois casos: nota enviada e ainda sem resposta
 * (sem children) e logo depois de uma ação que terminou em aviso ou erro (children com a frase): as frases do
 * sistema mandam usar este botão, então ele tem de estar à vista junto delas.
 */
function AwaitingAnswer({ busy, onQuery, label = "Consultar resultado", children }: { busy: boolean; onQuery: () => void; label?: string; children?: ReactNode }) {
  return <div className={styles.awaiting} role="note">
    <p>{children ?? <><strong>A nota foi enviada.</strong> A resposta ainda não chegou; não é preciso enviar de novo.</>}</p>
    <button type="button" className={styles.button} disabled={busy} aria-busy={busy} onClick={onQuery}>
      <NoteIcon name="refresh"/>{busy ? "Consultando…" : label}</button>
  </div>;
}
/** A frase da última ação manda usar "Consultar resultado" (ou consultar de novo). */
function feedbackAsksToQuery(feedback: NoteFeedback | null | undefined): boolean {
  return !!feedback && feedback.tone !== "success" && /consultar resultado|consulte (de novo|o resultado)/i.test(feedback.message);
}
/** O que a consulta faz, para ninguém ter receio de clicar. */
const QUERY_ONLY_HINT = "A consulta só confere a situação desta nota na SEFAZ. Não emite nem cancela nada.";

/**
 * Barra de ações do rodapé do cartão, sempre na mesma ordem: emitir, PDF, XML e, separado à direita, cancelar.
 * Sem nenhuma ação, diz isso em uma frase curta, para os dois cartões terminarem do mesmo jeito.
 */
function ActionBar({ children, cancel, empty, emptyNote = "Nenhuma ação para esta nota agora." }: {
  children?: ReactNode; cancel?: ReactNode; /** Não há nenhuma ação a mostrar. */ empty: boolean; /** O que dizer quando não há ação. */ emptyNote?: string;
}) {
  return <footer className={styles.actionBar}>
    {empty ? <p className={styles.barNote}>{emptyNote}</p> : <>
      <div className={styles.barMain}>{children}</div>
      {cancel ? <div className={styles.barEnd}>{cancel}</div> : null}
    </>}
  </footer>;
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

function XmlDownload({ href, fileName, label = "Baixar XML", quiet = false }: { href: string; fileName: string; label?: string; /** Dentro de "Detalhes". */ quiet?: boolean }) {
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
    <button type="button" className={quiet ? styles.ghost : styles.secondary} onClick={() => void download()} disabled={state === "loading"} aria-busy={state === "loading"}>
      <NoteIcon name="download"/>{state === "loading" ? "Baixando…" : label}</button>
    {state === "error" ? <span className={styles.inlineError} role="alert">Não foi possível baixar o XML agora. Isso não altera a nota.</span> : null}
    {state === "denied" ? <span className={styles.inlineError} role="alert">Seu acesso não permite baixar o XML. Peça a um administrador.</span> : null}
  </>;
}

type CardShell = { busy: boolean; feedback?: NoteFeedback | null };

// ---------------------------------------------------------------------------------------------------------------
// Hospedagem (NFS-e)
// ---------------------------------------------------------------------------------------------------------------

/** O que a pessoa lê antes de cancelar a nota de hospedagem: o cancelamento vai para o portal e não tem volta. */
export function LodgingCancelContent({ number, amountCents }: { number: string | null; amountCents?: number | null }) {
  const amount = formatCents(amountCents ?? null, "");
  return <>
    <p className={styles.confirmSentence}>Cancelar a nota de hospedagem{number ? ` NFS-e ${number}` : ""}{amount ? ` de ${amount}` : ""} no portal nacional da nota de serviço?</p>
    <p className={styles.hint}>O cancelamento é definitivo: a nota deixa de valer e fica no histórico. Depois dá para emitir uma nota nova.
      {" "}Se o prazo da prefeitura já passou, o portal recusa e nada muda aqui.</p>
  </>;
}

export function LodgingNoteCard({ lodging, canWrite, checkoutPassed, stage, busy, feedback, expected, onIssue, onCheck, onCancel, onWaiver }: CardShell & {
  lodging: LodgingNotePanel; canWrite: boolean; checkoutPassed: boolean;
  /** Estágio da estadia, o mesmo que os selos usam: reserva cancelada sem nota não tem o que emitir. */
  stage?: string | null;
  /** Valor atual da reserva, para avisar quando a nota emitida ficou diferente. */
  expected?: LodgingExpectedAmounts | null;
  /** Abre a confirmação de emissão. */ onIssue: () => void; onCheck: () => Promise<void>;
  /** Cancela a nota emitida no portal (motivo 1, 2 ou 9 e o texto); true = cancelada. Sem ele, o diálogo só confere. */
  onCancel?: (code: LodgingCancelCode, reason: string) => Promise<boolean>;
  /** Marca ("mark") ou desfaz ("remove") a cortesia 100% sem nota; true = deu certo. Sem ele, os botões não aparecem. */
  onWaiver?: (mode: "mark" | "remove", note: string) => Promise<boolean>;
}) {
  const fieldId = useId();
  const [cancelling, setCancelling] = useState(false);
  const [cancelCode, setCancelCode] = useState<LodgingCancelCode | "">("");
  const [cancelReason, setCancelReason] = useState("");
  const cancelReasonProblem = cancelReasonError(cancelReason);
  const [waiving, setWaiving] = useState<"mark" | "remove" | null>(null);
  const [waiverNote, setWaiverNote] = useState("");
  const waiverActions = onWaiver ? lodgingWaiverPanelActions(lodging, canWrite) : { waive: false, unwaive: false };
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
  const differs = lodging.status === "issued" && lodgingNoteDiffers({ state: "issued", amountCents: issuedCents, scope: lodging.scope, oldRule: lodging.oldRule }, expected);
  const currentCents = lodging.scope === "lodging_only" ? expected?.lodgingOnlyCents : expected?.totalCents;
  const explained = lodging.blocks.map(entry => entry.message);
  const sent = lodging.status === "issued" || lodging.status === "cancelled";
  const identified = !!lodging.recipient?.document && !!lodging.recipient.name;
  // Nota já enviada: o nome como foi digitado e o documento em parte, igual ao cartão de consumo. Antes de enviar,
  // o documento inteiro, para a pessoa conferir.
  const recipient = identified ? (sent ? { value: maskedNoteTargetLabel(lodging.recipient!.document, lodging.recipient!.name), note: MASKED_DOCUMENT_NOTE }
    : { value: noteTargetLabel(lodging.recipient!.document, lodging.recipient!.name), note: null })
    : open ? RECIPIENT_TO_CHOOSE : { value: lodging.recipient ? "Sem identificação" : "Não informado", note: null };
  const showPdf = actions.files && !!lodging.invoiceId;
  const showXml = actions.files && !!xmlHref;
  const cancelXmlHref = showXml && lodging.status === "cancelled" ? `${xmlHref}${xmlHref!.includes("?") ? "&" : "?"}tipo=cancelamento` : null;

  async function confirmCancel() {
    if (!onCancel) { await onCheck(); setCancelling(false); return; }
    if (!cancelCode || cancelReasonProblem) return;
    // Deu certo ou não, a confirmação fecha: o resultado aparece no cartão (feedback).
    const done = await onCancel(cancelCode, cleanCancelReason(cancelReason));
    if (done) { setCancelCode(""); setCancelReason(""); }
    setCancelling(false);
  }
  async function checkInstead() {
    await onCheck();
    setCancelling(false);
  }
  function openWaiver(mode: "mark" | "remove") { setWaiverNote(""); setWaiving(mode); }
  async function confirmWaiver() {
    if (!waiving || !onWaiver) return;
    // Deu certo ou não, a confirmação fecha: o resultado aparece no cartão (feedback).
    await onWaiver(waiving, waiverNote);
    setWaiving(null);
  }

  return <article className={styles.card} data-kind="lodging" aria-labelledby={`${fieldId}-title`} aria-busy={busy}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>Hospedagem</p><h3 id={`${fieldId}-title`}>{NOTE_KIND_DOCUMENT_LABELS.lodging}</h3></div>
      <NoteStateBadge kind="lodging" state={shown} large/>
    </header>
    <div className={styles.sheet}>
      {/* A mesma linha que, no cartão de consumo, traz o nome da conta: os dois cartões ficam alinhados. */}
      <header className={styles.sheetHeader}><h4>{lodging.scope === "total" ? "Diárias, extras e consumo" : "Diárias e extras"}</h4></header>
      <AmountBlock label="Valor da nota" value={formatCents(lodging.amountCents, shown === "not_applicable" ? "—" : "A conferir")}/>
      <BreakdownLines lines={lodgingBreakdownLines(lodging.breakdown, lodging.amountCents)}/>
      <RecipientBlock value={recipient.value} note={recipient.note}/>
      <IssuedIdentity official={isOfficialLodgingNote(lodging)} cancelled={lodging.status === "cancelled"}
        facts={sent ? issuedNoteFacts({ prefix: "NFS-e", number: lodging.number, issuedAt: lodging.issuedAt }) : []}/>
      <p className={styles.caption}>{lodgingContentsText(lodging)}</p>

      {differs ? <p className={styles.notice} role="note"><strong>Confira a diferença de valor.</strong> Esta nota foi emitida por {formatCents(issuedCents)}, mas a reserva hoje daria uma nota de {formatCents(currentCents)}.
        {" "}A nota emitida não muda sozinha: confira com a contabilidade se é preciso cancelar no portal e emitir de novo.</p> : null}
      {lodging.state === "unavailable" ? <p className={styles.notice}>{noteStateDescription("lodging", "unavailable")}. Isso não quer dizer que a nota não existe.</p> : null}
      {lodging.state === "not_applicable" ? <p className={styles.hint}>{explained.length ? explained.join(" ") : `${noteStateDescription("lodging", "not_applicable")}.`}</p> : null}
      {nothingToIssue ? <p className={styles.hint}>{stage === "canceled" ? "Reserva cancelada: não há nota de hospedagem a emitir." : `${noteStateDescription("lodging", "not_applicable")}.`}</p> : null}
      {lodging.state === "rejected" ? <p className={styles.notice}>A última tentativa foi recusada e a nota não chegou a ser emitida. Revise quem recebe a nota e emita de novo.</p> : null}
      {lodging.state === "cancelled" ? <p className={styles.notice}>Esta nota foi cancelada e continua guardada no histórico. Se precisar, emita uma nova.</p> : null}
      {actions.query ? <AwaitingAnswer busy={busy} onQuery={() => void onCheck()}/> : null}
      {lodging.state === "processing" && !actions.query ? <p className={styles.notice}>A nota foi enviada e a resposta ainda não chegou. Não é preciso enviar de novo.</p> : null}
      {!open && !nothingToIssue && !["issued", "unavailable", "not_applicable", "processing"].includes(lodging.state)
        ? <p className={styles.hint}>{explained.length ? explained.join(" ") : `${noteStateDescription("lodging", lodging.state)}.`}</p> : null}

      {canPrepare ? <NoteBlockList blocks={blocks}/> : null}
      {canPrepare && !blocks.length && !actions.issue ? <p className={styles.notice}>Não foi possível calcular o valor desta nota agora. Atualize para tentar de novo; nada foi enviado.</p> : null}
      {!canWrite && open ? <p className={styles.hint}>Seu acesso permite consultar. Emitir a nota exige um administrador.</p> : null}
      <Feedback value={feedback}/>

      {lodging.description || lodging.manageHref || cancelXmlHref ? <details className={styles.details}><summary>Detalhes</summary>
        <div className={styles.detailsBody}>
          {lodging.description ? <p className={styles.hint}>Texto do serviço na nota: {lodging.description}</p> : null}
          {cancelXmlHref ? <div className={styles.detailsActions}><XmlDownload quiet href={cancelXmlHref}
            fileName={`nfse-${lodging.number ?? "hospedagem"}-cancelamento.xml`} label="Baixar XML do cancelamento"/></div> : null}
          {lodging.manageHref ? <p className={styles.hint}><Link className={styles.textLink} href={lodging.manageHref}>Ver esta nota na área fiscal <span aria-hidden="true">→</span></Link></p> : null}
        </div>
      </details> : null}

      {canPrepare && actions.issue ? <p className={styles.barHint}>{ISSUE_HINT}</p> : null}
      <ActionBar empty={!canPrepare && !showPdf && !showXml && !actions.cancel && !waiverActions.waive && !waiverActions.unwaive}
        emptyNote={actions.query ? AWAITING_BAR_NOTE : undefined}
        cancel={actions.cancel ? <button type="button" className={styles.dangerQuiet} disabled={busy} onClick={() => setCancelling(true)}>Cancelar nota</button> : null}>
        {canPrepare ? <button type="button" className={styles.button} disabled={busy || !actions.issue} onClick={onIssue}>
          {lodging.state === "cancelled" ? "Emitir nova nota" : "Emitir nota"}</button> : null}
        {showPdf ? <ReservationInvoicePdf id={lodging.invoiceId!} number={lodging.number} cancelled={lodging.status === "cancelled"} label="Ver PDF" triggerClassName={styles.secondary}/> : null}
        {showXml ? <XmlDownload href={xmlHref!} fileName={`nfse-${lodging.number ?? "hospedagem"}.xml`}/> : null}
        {waiverActions.waive ? <button type="button" className={styles.secondary} disabled={busy} onClick={() => openWaiver("mark")}>{LODGING_WAIVER_MARK_ACTION}</button> : null}
        {waiverActions.unwaive ? <button type="button" className={styles.secondary} disabled={busy} onClick={() => openWaiver("remove")}>{LODGING_WAIVER_UNDO_ACTION}</button> : null}
      </ActionBar>
    </div>

    <ConfirmDialog open={waiving !== null} title={waiving === "remove" ? LODGING_WAIVER_UNDO_ACTION : LODGING_WAIVER_MARK_ACTION}
      confirmLabel={waiving === "remove" ? "Desfazer cortesia" : "Confirmar cortesia"} busyLabel="Gravando…" busy={busy}
      onClose={() => setWaiving(null)} onConfirm={() => void confirmWaiver()}>
      <p className={styles.confirmSentence}>{waiving === "remove" ? LODGING_WAIVER_UNDO_TEXT : LODGING_WAIVER_CONFIRM_TEXT}</p>
      {waiving === "mark" ? <label className={styles.reason} htmlFor={`${fieldId}-waiver-note`}><span>Observação (opcional)</span>
        <textarea id={`${fieldId}-waiver-note`} rows={2} maxLength={LODGING_WAIVER_NOTE_MAX} value={waiverNote} disabled={busy}
          onChange={event => setWaiverNote(event.target.value)} placeholder="Ex.: cortesia autorizada pela direção."/></label> : null}
    </ConfirmDialog>

    {onCancel ? <ConfirmDialog open={cancelling} title="Cancelar nota de hospedagem" confirmLabel="Cancelar a nota" busyLabel="Cancelando…" busy={busy} danger
      disabled={!cancelCode || cancelReasonProblem !== null} onClose={() => setCancelling(false)} onConfirm={() => void confirmCancel()}>
      <LodgingCancelContent number={lodging.number} amountCents={issuedCents}/>
      <label className={styles.reason} htmlFor={`${fieldId}-cancel-code`}><span>Motivo</span>
        <select id={`${fieldId}-cancel-code`} value={cancelCode} disabled={busy} onChange={event => setCancelCode(event.target.value as LodgingCancelCode | "")}>
          <option value="">Escolha o motivo</option>
          {LODGING_CANCEL_MOTIVES.map(motive => <option key={motive.code} value={motive.code}>{motive.label}</option>)}
        </select></label>
      <label className={styles.reason} htmlFor={`${fieldId}-cancel-reason`}><span>Explique o cancelamento</span>
        <textarea id={`${fieldId}-cancel-reason`} rows={3} maxLength={CANCEL_REASON_MAX} value={cancelReason} disabled={busy} onChange={event => setCancelReason(event.target.value)}
          aria-invalid={cancelReason.length > 0 && cancelReasonProblem !== null} aria-describedby={`${fieldId}-cancel-reason-help`}
          placeholder="Ex.: nota emitida com o valor errado, será emitida de novo."/></label>
      <p id={`${fieldId}-cancel-reason-help`} className={cancelReason.length > 0 && cancelReasonProblem ? styles.inlineError : styles.hint}>
        {cancelReasonProblem ?? `Explicação com ${cleanCancelReason(cancelReason).length} caracteres.`} Mínimo de {CANCEL_REASON_MIN}, máximo de {CANCEL_REASON_MAX}.</p>
      <p className={styles.hint}>Já cancelou no portal? <button type="button" className={styles.ghost} disabled={busy} onClick={() => void checkInstead()}>Só conferir no portal</button></p>
    </ConfirmDialog> : <ConfirmDialog open={cancelling} title="Cancelar nota de hospedagem" confirmLabel="Já cancelei no portal — conferir" busyLabel="Consultando…" busy={busy}
      onClose={() => setCancelling(false)} onConfirm={() => void confirmCancel()}>
      <p className={styles.confirmSentence}>A nota de hospedagem{lodging.number ? ` NFS-e ${lodging.number}` : ""} é cancelada no portal nacional da nota de serviço.</p>
      <p className={styles.hint}>Depois de cancelar lá, confirme aqui para liberar uma nova emissão. Este botão só consulta: não cancela nem emite nada.</p>
    </ConfirmDialog>}
  </article>;
}

// ---------------------------------------------------------------------------------------------------------------
// Consumo (NFC-e)
// ---------------------------------------------------------------------------------------------------------------

/** O que a pessoa lê antes de cancelar a nota de consumo: o cancelamento é definitivo. */
export function ConsumptionCancelSentence({ number, amountCents }: { number: string | null; amountCents: number | null | undefined }) {
  return <p className={styles.confirmSentence}>Você vai cancelar a NFC-e {number ?? ""} de {formatCents(amountCents)}. O cancelamento é definitivo e fica registrado na SEFAZ.</p>;
}

export function ConsumptionAccountCard({ account, canWrite, test, busy, feedback, covered = false, single = false, caption, notices = null, onIssue, onQuery, onCancel }: CardShell & {
  account: ConsumptionAccountPanel; canWrite: boolean; test: boolean;
  /** A nota de hospedagem já levou o consumo desta reserva: nada de nota de consumo nova. */ covered?: boolean;
  /** Única conta da reserva: a situação já está no cabeçalho do cartão. */ single?: boolean;
  /** Frase do que entra na nota (uma vez por cartão). */ caption?: string | null;
  /** Avisos da reserva inteira (só na primeira conta), logo depois da frase do que entra na nota. */ notices?: ReactNode;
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
  // Consumo pendente: onde resolver o motivo.
  const pendingLink = startable ? routeLink(account) : null;
  // Nota de verdade (produção) emitida: vale, e mostra a autorização da SEFAZ quando a rota trouxe.
  const official = !testNote && isOfficialConsumptionNote(note);
  const sent = !!note && (note.status === "issued" || note.status === "cancelled");
  const production = note?.environment === "production";
  const facts = sent ? issuedNoteFacts({ prefix: "NFC-e", number, issuedAt: production ? note.issuedAt : null, protocol: production ? note.protocol : null }) : [];
  /** O que o bloco de identificação já mostra: "Detalhes" não repete. */
  const shownFacts = new Set(facts.map(fact => fact.label));
  const paid = preview?.paymentLabel ? `Pago com ${preview.paymentLabel}${formatDateTime(preview.paidAt) ? ` · ${formatDateTime(preview.paidAt)}` : ""}` : null;
  // Nota já enviada: quem recebeu, com o documento mascarado. Se a rota não pôde ler o cliente agora, fica a frase geral.
  const recipient = note && !openState ? (account.consumer ? { value: noteConsumerLabel(account.consumer), note: MASKED_DOCUMENT_NOTE }
    : { value: note.consumerIdentified ? "Com CPF ou CNPJ na nota" : "Sem identificação", note: null })
    : canStart ? RECIPIENT_TO_CHOOSE : { value: "Sem identificação", note: null };
  const awaiting = account.state === "processing" && actions.query && !!note;
  // Frase que manda consultar (cancelamento sem resposta, nota sem confirmação...): o botão sai de "Detalhes" e fica
  // à vista, junto da frase. Fora disso (e fora de "Aguardando resposta"), continua em "Detalhes".
  const queryUpfront = actions.query && !!note && !awaiting && feedbackAsksToQuery(feedback);
  const queryInDetails = actions.query && !!note && !awaiting && !queryUpfront;
  const queryLabel = account.state === "rejected" ? "Conferir a recusa na SEFAZ" : "Consultar resultado";
  const showFiles = actions.files && !!note;
  const cancelXml = showFiles && note.status === "cancelled" && canWrite;

  async function confirmCancel() {
    if (!note || reasonError) return;
    const done = await onCancel(note.id, cleanCancelReason(reason));
    if (done) setReason("");
    setCancelling(false);
  }

  return <section className={styles.sheet} aria-labelledby={`${fieldId}-title`} aria-busy={busy}>
    <header className={styles.sheetHeader}>
      <h4 id={`${fieldId}-title`}>{account.label}</h4>
      {paid ? <small>{paid}</small> : null}
      {single ? null : <NoteStateBadge kind="consumption" state={account.state}/>}
    </header>
    <AmountBlock label={openState || note ? "Valor da nota" : "Valor do consumo"} value={formatCents(amountCents)}/>
    <BreakdownLines lines={consumptionAmountLines(preview, openState ? null : note)}/>
    <RecipientBlock value={recipient.value} note={recipient.note}/>
    <IssuedIdentity official={official} cancelled={note?.status === "cancelled"} facts={facts}/>
    {caption ? <p className={styles.caption}>{caption}</p> : null}
    {notices}

    {testNote ? <p className={styles.testWarning} role="note"><strong>{TEST_NOTE_WARNING}.</strong> Esta nota foi emitida no ambiente de teste e não vale como nota do consumo.</p> : null}
    {account.state === "unavailable" ? <p className={styles.notice}>{noteStateDescription("consumption", "unavailable")}. Isso não quer dizer que a nota não existe.</p> : null}
    {account.state === "rejected" ? <p className={styles.notice}>A última tentativa foi recusada e a nota não foi emitida{note?.rejectionMessage ? `: ${note.rejectionMessage.replace(/[.\s]+$/, "")}.` : "."} Depois de corrigir, emita de novo.</p> : null}
    {account.state === "cancelled" ? <p className={styles.notice}>A nota desta conta foi cancelada{formatDateTime(note?.cancelledAt) ? ` em ${formatDateTime(note?.cancelledAt)}` : ""}{note?.cancellationReason ? `. Motivo: ${note.cancellationReason.replace(/[.\s]+$/, "")}.` : "."}</p> : null}
    {awaiting ? <AwaitingAnswer busy={busy} onQuery={() => void onQuery(note.id)}/> : null}
    {account.state === "processing" && !awaiting ? <p className={styles.notice}>A nota foi enviada e a confirmação ainda não chegou. Não é preciso enviar de novo.</p> : null}
    {stateNotes.map(message => <p key={message} className={styles.hint}>{message}</p>)}
    {pendingLink ? <p className={styles.hint}><Link className={styles.textLink} href={pendingLink.href}>{pendingLink.label} <span aria-hidden="true">→</span></Link></p> : null}
    {issuedAccountWarnings(account).map(entry => <p key={entry.code} className={styles.notice} role="note"><strong>Atenção:</strong> {entry.message}</p>)}
    {openState && !preview ? <p className={styles.notice}>{account.previewError ?? "Não foi possível montar a prévia desta conta agora."} Atualize para tentar de novo; nada foi enviado.</p> : null}

    {preview && preview.items.length ? <details className={styles.optional} open={preview.items.some(item => item.blocks.length > 0)}>
      <summary>{openState || note ? "Itens da nota" : "Itens da conta"} <small>({preview.items.length})</small></summary>
      <NoteItemsTable preview={preview}/>
    </details> : null}
    {courtesyLines(preview).map(line => <p key={line} className={styles.hint}>{line}</p>)}

    {startable && !covered ? <NoteBlockList blocks={blocksBeyondRoute(account).filter(entry => !stateNotes.includes(entry.message))}/> : null}
    {startable && !covered && preview && !blocks.length && !preview.canIssue ? <p className={styles.notice}>Esta conta ainda não pode receber nota. Atualize a página para conferir de novo.</p> : null}
    {!canWrite && openState ? <p className={styles.hint}>Seu acesso permite consultar. Emitir a nota exige um administrador.</p> : null}
    <Feedback value={feedback}/>
    {queryUpfront ? <AwaitingAnswer busy={busy} label={queryLabel} onQuery={() => void onQuery(note.id)}>{QUERY_ONLY_HINT}</AwaitingAnswer> : null}

    {note ? <details className={styles.details}><summary>Detalhes</summary>
      <div className={styles.detailsBody}>
        <dl className={styles.technical}>
          <div><dt>Série e número</dt><dd>{note.series ?? "—"} / {note.number ?? "—"}</dd></div>
          {/* Nota de verdade não ganha linha de "ambiente": o que ela é já está dito no bloco verde. Só a nota de teste é marcada. */}
          {note.environment === "homologation" ? <div><dt>Tipo</dt><dd>Nota de teste (sem valor fiscal)</dd></div> : null}
          {note.accessKey ? <div><dt>Chave de acesso</dt><dd className={styles.code}>{note.accessKey}</dd></div> : null}
          {/* Protocolo e data da emissão já estão no bloco de identificação, logo acima; aqui só entram quando ele não os mostra (nota de teste). */}
          {note.protocol && !shownFacts.has("Protocolo") ? <div><dt>Protocolo</dt><dd className={styles.code}>{note.protocol}</dd></div> : null}
          {formatDateTime(note.issuedAt) && !shownFacts.has("Emitida em") ? <div><dt>Emitida em</dt><dd>{formatDateTime(note.issuedAt)}</dd></div> : null}
          {note.rejectionCode ? <div><dt>Código da recusa</dt><dd className={styles.code}>{note.rejectionCode}</dd></div> : null}
        </dl>
        {queryInDetails || cancelXml ? <div className={styles.detailsActions}>
          {queryInDetails ? <button type="button" className={styles.ghost} disabled={busy} aria-busy={busy} onClick={() => void onQuery(note.id)}>
            <NoteIcon name="refresh"/>{busy ? "Consultando…" : queryLabel}</button> : null}
          {cancelXml ? <XmlDownload quiet href={account.cancellationXmlHref ?? gestaoPath(`/api/fiscal/nfce/${encodeURIComponent(note.id)}/xml?tipo=cancelamento`)}
            fileName={`nfce-${number ?? "consumo"}-cancelamento.xml`} label="Baixar XML do cancelamento"/> : null}
        </div> : null}
        {queryInDetails ? <p className={styles.hint}>{QUERY_ONLY_HINT}</p> : null}
      </div>
    </details> : null}

    {canStart && actions.issue ? <p className={styles.barHint}>{testOnly ? "Nota de teste: ela não tem valor fiscal e não muda a nota de hospedagem. " : ""}{ISSUE_HINT}</p> : null}
    <ActionBar empty={!canStart && !showFiles && !actions.cancel} emptyNote={awaiting ? AWAITING_BAR_NOTE : undefined}
      cancel={actions.cancel ? <button type="button" className={styles.dangerQuiet} disabled={busy} onClick={() => setCancelling(true)}>Cancelar nota</button> : null}>
      {canStart ? <button type="button" className={styles.button} disabled={busy || !actions.issue} onClick={onIssue}>
        {testOnly ? "Emitir nota de teste" : account.state === "cancelled" ? "Emitir nova nota de consumo" : ISSUE_CONSUMPTION_NOTE_LABEL}</button> : null}
      {showFiles ? <>
        <ReservationInvoicePdf kind="nfce" id={note.id} number={number} cancelled={note.status === "cancelled"} test={test || note.environment === "homologation"}
          label="Ver PDF" triggerClassName={styles.secondary}/>
        <XmlDownload href={gestaoPath(`/api/fiscal/nfce/${encodeURIComponent(note.id)}/xml`)} fileName={`nfce-${number ?? "consumo"}.xml`}/>
      </> : null}
    </ActionBar>

    <ConfirmDialog open={cancelling} title="Cancelar nota de consumo" confirmLabel="Cancelar a nota" busyLabel="Cancelando…" busy={busy} danger
      disabled={reasonError !== null} onClose={() => setCancelling(false)} onConfirm={() => void confirmCancel()}>
      <ConsumptionCancelSentence number={number} amountCents={note?.amountCents}/>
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
  const caption = `${consumptionContentsHint(consumption.nfceProduction)} Cada conta de consumo paga recebe a sua própria nota.`;
  const unavailable = consumption.state === "unavailable" && !consumption.accounts.length;
  const coveredNotice = waiting && covered;
  const testNoteNotice = consumption.hasTestNote && !test && shown !== TEST_NOTE_STATE;
  const hasNotes = test || consumption.blocks.length > 0 || coveredNotice || testNoteNotice || consumption.truncated === true;
  // Avisos da reserva inteira: ficam dentro da primeira folha, logo depois do valor, de quem recebe e da frase do que
  // entra na nota, na MESMA posição dos avisos do cartão de hospedagem. Assim o cabeçalho da folha, o valor e quem
  // recebe ficam na mesma altura nos dois cartões, com ou sem aviso.
  const notices = hasNotes ? <>
    {test ? <TestWarning/> : null}
    <NoteBlockList blocks={consumption.blocks}/>
    {coveredNotice ? <p className={styles.notice} role="note">{COVERED_BY_LODGING_MESSAGE}</p> : null}
    {testNoteNotice ? <p className={styles.testWarning} role="note"><strong>Há nota de teste para este consumo.</strong> Ela não tem valor fiscal e não conta como nota emitida.</p> : null}
    {consumption.truncated ? <p className={styles.notice}>Esta reserva tem mais contas de consumo do que cabem aqui. <Link className={styles.textLink} href={gestaoPath("/fiscal/emitidas")}>Ver todas em Notas emitidas <span aria-hidden="true">→</span></Link></p> : null}
  </> : null;
  return <article className={styles.card} data-kind="consumption" aria-labelledby={titleId}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>Consumo</p><h3 id={titleId}>{NOTE_KIND_DOCUMENT_LABELS.consumption}</h3></div>
      <NoteStateBadge kind="consumption" state={shown} large/>
    </header>
    {!consumption.accounts.length ? <div className={styles.sheet}>
      <div className={styles.emptyState} data-tone={unavailable ? "warn" : undefined}>
        {unavailable ? <><strong>Consumo indisponível agora</strong>
          <p>{noteStateDescription("consumption", "unavailable")}. Isso não quer dizer que não há consumo ou que a nota não existe.</p></>
          : <><strong>Sem consumo nesta reserva</strong><p>Nenhum consumo de bar ou frigobar registrado. Não há nota de consumo a emitir.</p></>}
      </div>
      <p className={styles.caption}>{caption}</p>
      {notices}
      <ActionBar empty/>
    </div> : null}
    {consumption.accounts.map((entry, index) => <ConsumptionAccountCard key={`${entry.accountId}:${entry.document?.id ?? "nova"}:${entry.state}`} account={entry} canWrite={canWrite} test={test}
      covered={covered} busy={busyKey !== null} feedback={feedback[entry.accountId]} single={consumption.accounts.length === 1} caption={index === 0 ? caption : null}
      notices={index === 0 ? notices : null}
      onIssue={() => onIssue(entry.accountId)} onQuery={documentId => onQuery(entry.accountId, documentId)}
      onCancel={(documentId, reason) => onCancel(entry.accountId, documentId, reason)}/>)}
  </article>;
}

/** Cartão enquanto os dados completos não chegaram: mostra o estado que a página já leu, sem nenhuma ação. */
export function NoteCardPlaceholder({ kind, state, error }: { kind: NoteKind; state: ShownNoteState | null; error?: boolean }) {
  return <article className={styles.card} data-kind={kind} aria-busy={!error}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>{kind === "lodging" ? "Hospedagem" : "Consumo"}</p><h3>{NOTE_KIND_DOCUMENT_LABELS[kind]}</h3></div>
      {state ? <NoteStateBadge kind={kind} state={state} large/> : null}
    </header>
    <div className={styles.sheet}>
      {error ? <div className={styles.emptyState} data-tone="warn"><strong>Não foi possível carregar esta nota</strong>
        <p>{state ? `Última situação lida: ${noteStateDescription(kind, state)}.` : "Tente de novo em instantes."}</p></div>
        : <>
          {state ? <p className={styles.hint}>{noteStateDescription(kind, state)}.</p> : null}
          <div className={styles.skeleton} aria-hidden="true"><span data-shape="amount"/><span/><span/><span data-shape="bar"/></div>
        </>}
    </div>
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

  /** Cancela a nota de hospedagem no portal nacional; relê o painel e diz no cartão o que aconteceu. */
  const cancelLodging = (code: LodgingCancelCode, reason: string) => run<boolean>("lodging", false, async () => {
    if (!data || !data.lodging.invoiceId) return false;
    const result = await postFiscal("/api/fiscal/issuance", { action: "cancel", confirmed: true, reference, revision: data.lodging.revision,
      invoiceId: data.lodging.invoiceId, cancelCode: code, cancelReason: reason }, "Não foi possível cancelar agora. Confira a situação da nota antes de tentar de novo.");
    const fresh = await reread();
    if (!result.ok) { say("lodging", { tone: "danger", message: result.message }); return false; }
    say("lodging", { tone: "success", message: `Nota de hospedagem${data.lodging.number ? ` NFS-e ${data.lodging.number}` : ""} cancelada no portal nacional.${fresh ? "" : " Atualize a página para ver a situação."}` });
    return true;
  });

  /** Cortesia 100% sem nota de hospedagem: marca ou desfaz, relê o painel e avisa o resto da página. */
  const changeWaiver = (mode: "mark" | "remove", note: string) => run<boolean>("lodging", false, async () => {
    const result = await postFiscal("/api/fiscal/cortesia", mode === "mark" ? { action: "mark", reference, note: note.trim() || undefined } : { action: "remove", reference },
      "Não foi possível gravar a cortesia agora. Nada foi alterado.");
    if (!result.ok) { say("lodging", { tone: "danger", message: result.message }); return false; }
    await reread();
    say("lodging", { tone: "success", message: mode === "mark" ? "Cortesia 100% marcada: esta reserva não tem nota de hospedagem a emitir." : "Cortesia desfeita." });
    return true;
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
      <span className={styles.toolbarStatus} data-state={loading ? "loading" : error ? "error" : "ok"} role="status">
        <i aria-hidden="true"/>{loading ? "Conferindo a situação das notas…" : error ? "Não foi possível conferir agora." : "Situação conferida agora."}</span>
      <button type="button" className={styles.ghost} onClick={() => setRefresh(value => value + 1)} disabled={loading || busyKey !== null}>
        <NoteIcon name="refresh"/>{loading && data ? "Atualizando…" : "Atualizar"}</button>
    </div>
    {error ? <div className={styles.loadError} role="alert">
      <p><strong>{error}</strong>{data ? " Os dados abaixo podem estar desatualizados." : " Nenhuma nota foi emitida ou alterada."}</p>
      <div className={styles.loadErrorActions}>
        <button type="button" className={styles.secondary} onClick={() => setRefresh(value => value + 1)}>Tentar novamente</button>
        <Link className={styles.ghost} href={gestaoPath(`/fiscal/emissao?reserva=${encodeURIComponent(reference)}`)}>Abrir na área fiscal</Link>
      </div>
    </div> : null}
    <div className={styles.cards}>
      {data ? <>
        <LodgingNoteCard key={`${data.lodging.invoiceId ?? "nova"}:${data.lodging.revision}`} lodging={data.lodging} canWrite={data.canWrite}
          checkoutPassed={checkoutPassed} stage={stage} busy={busyKey !== null} feedback={feedback.lodging} expected={expected}
          onIssue={() => startIssue({ kind: "lodging" })} onCheck={checkLodging} onCancel={cancelLodging} onWaiver={changeWaiver}/>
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
