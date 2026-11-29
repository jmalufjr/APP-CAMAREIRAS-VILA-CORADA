"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { parseRecipient, type Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import {
  NOTE_KIND_DOCUMENT_LABELS, NOTE_STATE_DESCRIPTIONS, NOTE_STATE_LABELS, NOTE_STATE_TONES,
  type NoteKind, type NoteState, type ReservationNotesSummary,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
import { clearReservationMapCache } from "@/gestao/lib/reservations/reservation-map-cache";
import { gestaoPath } from "@/gestao/lib/base-path";
import { ReservationInvoicePdf } from "./reservation-invoice-pdf";
import {
  CANCEL_REASON_MAX, CANCEL_REASON_MIN, TEST_NOTE_WARNING, UNCERTAIN_MESSAGE,
  blockLink, cancelReasonError, classifyFiscalResponse, cleanCancelReason, consumerLabel, consumptionAccountActions, consumptionFeedback, feedbackForState,
  fiscalFailureMessage, formatCents, formatDateTime, formatQuantity, formatTaxDocument, isTestEnvironment, issueConfirmationSentence,
  lodgingActions, lodgingAlreadyCoversConsumption, lodgingBlocks, newRequestId, normalizeNoteDocument, normalizeReservationNotesPanel,
  parseConsumerCpf, previewBlocks, recipientLabel, serviceFeeLine,
  type ConsumptionAccountPanel, type FiscalPostResult, type LodgingNotePanel, type NoteBlock, type NoteFeedback, type NotePreview,
  type ReservationNotesPanelData,
} from "./reservation-notes-model";
import ledger from "./reservation-ledger.module.css";
import styles from "./reservation-notes-panel.module.css";

const LOAD_FAILED = "Não foi possível carregar as notas fiscais desta reserva agora.";
const EMPTY_RECIPIENT: Recipient = { document: "", name: "", email: "" };
const sentenceCase = (value: string) => value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1);

/** Erro com frase pronta para a tela; qualquer outro erro vira a frase padrão, nunca texto técnico. */
class PanelError extends Error {}

async function loadPanel(reference: string, signal?: AbortSignal): Promise<ReservationNotesPanelData> {
  const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/notes`), { cache: "no-store", signal });
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 401) throw new PanelError("Sua sessão expirou. Entre novamente para ver as notas fiscais.");
  if (response.status === 403) throw new PanelError("Seu acesso não permite ver as notas fiscais desta reserva.");
  const data = response.ok ? normalizeReservationNotesPanel(body) : null;
  if (!data) throw new PanelError(fiscalFailureMessage(body, LOAD_FAILED));
  return data;
}

async function postJson(path: string, payload: unknown, fallback: string): Promise<FiscalPostResult> {
  try {
    const response = await fetch(gestaoPath(path), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), cache: "no-store" });
    return classifyFiscalResponse(response.status, await response.json().catch(() => null), fallback);
  } catch {
    return { ok: false, answered: false, message: UNCERTAIN_MESSAGE, body: null };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Peças de apresentação (sem estado de rede: recebem os dados e avisam o painel pelo que foi pedido)
// ---------------------------------------------------------------------------------------------------------------

export function NoteStateBadge({ kind, state }: { kind: NoteKind; state: NoteState }) {
  return <span className={styles.badge} data-tone={NOTE_STATE_TONES[state]} title={NOTE_STATE_DESCRIPTIONS[kind][state]}>
    <i aria-hidden="true"/>{NOTE_STATE_LABELS[state]}</span>;
}

export function NoteBlockList({ blocks }: { blocks: readonly NoteBlock[] }) {
  if (!blocks.length) return null;
  return <ul className={styles.blocks} aria-label="O que falta para emitir">{blocks.map((entry, index) => {
    const link = blockLink(entry);
    return <li key={`${entry.code}:${entry.productId ?? index}`}>
      <span>{entry.message}</span>
      {link ? <Link href={link.href}>{link.label} <span aria-hidden="true">→</span></Link> : null}
    </li>;
  })}</ul>;
}

function Feedback({ value }: { value?: NoteFeedback | null }) {
  if (!value) return null;
  return <p className={styles.feedback} data-tone={value.tone} role={value.tone === "danger" ? "alert" : "status"}>{value.message}</p>;
}

function TestWarning() {
  return <p className={styles.testWarning} role="note"><strong>{TEST_NOTE_WARNING}.</strong> Este sistema está no ambiente de teste das notas de consumo: o que for emitido aqui serve só para conferência.</p>;
}

/** Prévia dos itens que vão na nota de consumo. */
export function NoteItemsTable({ preview }: { preview: NotePreview }) {
  const fee = serviceFeeLine(preview.serviceFeeCents, preview.serviceFeeMode);
  return <div className={styles.tableWrap}>
    <table className={styles.items}>
      <caption>Itens que vão na nota</caption>
      <thead><tr><th scope="col">Produto</th><th scope="col">Qtd.</th><th scope="col">Preço</th><th scope="col">Total</th></tr></thead>
      <tbody>{preview.items.map(item => <tr key={item.lineNumber} data-blocked={item.blocks.length ? "true" : undefined}>
        <th scope="row">{item.description}{item.blocks.length ? <small>Falta resolver este produto</small> : null}</th>
        <td>{formatQuantity(item.quantity)}</td><td>{formatCents(item.unitPriceCents)}</td><td>{formatCents(item.totalCents)}</td>
      </tr>)}
      {!preview.items.length ? <tr><td colSpan={4}>Esta conta não tem itens para a nota.</td></tr> : null}</tbody>
      <tfoot>
        <tr><th scope="row" colSpan={3}>Produtos</th><td>{formatCents(preview.productsCents)}</td></tr>
        {fee ? <tr data-muted={preview.serviceFeeMode === "excluded" ? "true" : undefined}><th scope="row" colSpan={3}>{fee.label}</th><td>{fee.value}</td></tr> : null}
        <tr data-total="true"><th scope="row" colSpan={3}>Valor da nota</th><td>{formatCents(preview.amountCents)}</td></tr>
      </tfoot>
    </table>
    {fee && preview.serviceFeeMode === "excluded" ? <p className={styles.hint}>A taxa de serviço é gorjeta da equipe e não entra na nota de consumo. Por isso o valor da nota é menor que o total pago{typeof preview.paidCents === "number" ? ` (${formatCents(preview.paidCents)})` : ""}.</p> : null}
  </div>;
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

/** O que a confirmação mostra antes de enviar: a frase única e, na nota de consumo de teste, o aviso. */
export function IssueConfirmation({ amountCents, target, test = false, children }: { amountCents: number | null; target: string; test?: boolean; children?: ReactNode }) {
  return <>
    <p className={styles.confirmSentence}>{issueConfirmationSentence({ amountCents, target, test })}</p>
    {test ? <p className={styles.testWarning}><strong>{TEST_NOTE_WARNING}.</strong></p> : null}
    {children}
  </>;
}

function XmlDownload({ href, fileName }: { href: string; fileName: string }) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  async function download() {
    if (state === "loading") return;
    setState("loading");
    try {
      const response = await fetch(href, { cache: "no-store" });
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
      {state === "loading" ? "Baixando…" : "Baixar XML"}</button>
    {state === "error" ? <span className={styles.inlineError} role="alert">Não foi possível baixar o XML agora. Isso não altera a nota.</span> : null}
  </>;
}

type CardShell = { busy: boolean; feedback?: NoteFeedback | null };

// ---- Hospedagem (NFS-e) ----

export function LodgingNoteCard({ lodging, canWrite, checkoutPassed, busy, feedback, onIssue, onCheck }: CardShell & {
  lodging: LodgingNotePanel; canWrite: boolean; checkoutPassed: boolean;
  onIssue: (recipient: Recipient) => Promise<void>; onCheck: () => Promise<void>;
}) {
  const fieldId = useId();
  const [recipient, setRecipient] = useState<Recipient>(lodging.recipient ?? EMPTY_RECIPIENT);
  const [confirming, setConfirming] = useState(false);
  const parsed = parseRecipient(recipient);
  const blocks = lodgingBlocks(lodging, checkoutPassed);
  const actions = lodgingActions(lodging, canWrite, blocks.length > 0);
  const canPrepare = canWrite && (lodging.state === "pending" || lodging.state === "rejected" || lodging.state === "cancelled");
  const recipientText = canPrepare ? (parsed ? sentenceCase(recipientLabel(parsed)) : "Dados a corrigir")
    : lodging.recipient ? sentenceCase(recipientLabel(lodging.recipient)) : "Não informado";
  const change = (field: keyof Recipient) => (event: { target: { value: string } }) => setRecipient({ ...recipient, [field]: event.target.value });
  return <article className={styles.card} aria-labelledby={`${fieldId}-title`} aria-busy={busy}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>Hospedagem</p><h3 id={`${fieldId}-title`}>{NOTE_KIND_DOCUMENT_LABELS.lodging}</h3></div>
      <NoteStateBadge kind="lodging" state={lodging.state}/>
    </header>
    <dl className={styles.facts}>
      <div><dt>Valor da nota</dt><dd>{formatCents(lodging.amountCents, "Calculado na emissão")}</dd></div>
      <div><dt>Quem recebe a nota</dt><dd>{recipientText}</dd></div>
      {lodging.number && (lodging.status === "issued" || lodging.status === "cancelled") ? <div><dt>Número</dt><dd>NFS-e {lodging.number}</dd></div> : null}
    </dl>
    <p className={styles.hint}>Diárias e extras da estadia. O consumo do bar e do frigobar sai na nota de consumo, ao lado
      {typeof lodging.consumptionOutsideCents === "number" && lodging.consumptionOutsideCents > 0 ? ` (${formatCents(lodging.consumptionOutsideCents)} ficam fora desta nota)` : ""}.</p>

    {lodging.state === "unavailable" ? <p className={styles.notice}>{NOTE_STATE_DESCRIPTIONS.lodging.unavailable}. Isso não quer dizer que a nota não existe.</p> : null}
    {lodging.state === "not_applicable" ? <p className={styles.hint}>{NOTE_STATE_DESCRIPTIONS.lodging.not_applicable}.</p> : null}
    {lodging.state === "rejected" ? <p className={styles.notice}>A última tentativa foi recusada e a nota não chegou a ser emitida. Revise quem recebe a nota e emita de novo.</p> : null}
    {lodging.state === "cancelled" ? <p className={styles.notice}>Esta nota foi cancelada e continua guardada no histórico. Se precisar, emita uma nova.</p> : null}
    {lodging.state === "processing" ? <p className={styles.notice}>A nota foi enviada e a resposta ainda não chegou. Consulte o resultado; não é preciso enviar de novo.</p> : null}

    {canPrepare ? <details className={styles.optional} open={!!(lodging.recipient?.document || lodging.recipient?.name)}>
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
      {!parsed ? <p id={`${fieldId}-error`} className={styles.inlineError} role="alert">Confira o CPF ou CNPJ, o nome e o e-mail, ou deixe os três em branco.</p> : null}
    </details> : null}

    {canPrepare ? <NoteBlockList blocks={blocks}/> : null}
    {!canWrite && lodging.state !== "issued" && lodging.state !== "not_applicable" ? <p className={styles.hint}>Seu acesso permite consultar. Emitir a nota exige um administrador.</p> : null}

    <div className={styles.actions}>
      {canPrepare ? <button type="button" className={styles.button} disabled={busy || !actions.issue || !parsed} onClick={() => setConfirming(true)}>
        {lodging.state === "cancelled" ? "Emitir nova nota" : "Emitir nota"}</button> : null}
      {actions.query ? <button type="button" className={styles.button} disabled={busy} aria-busy={busy} onClick={() => void onCheck()}>
        {busy ? "Consultando…" : "Consultar resultado"}</button> : null}
      {actions.files && lodging.invoiceId ? <ReservationInvoicePdf id={lodging.invoiceId} number={lodging.number} cancelled={lodging.status === "cancelled"}
        label={lodging.status === "cancelled" ? "Ver PDF da nota cancelada" : "Ver PDF"} quiet={lodging.status === "cancelled"}/> : null}
      {actions.files && lodging.xmlHref ? <XmlDownload href={lodging.xmlHref} fileName={`nfse-${lodging.number ?? "hospedagem"}.xml`}/> : null}
    </div>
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

    <ConfirmDialog open={confirming} title="Emitir nota de hospedagem" confirmLabel="Emitir nota agora" busyLabel="Enviando…" busy={busy} disabled={!parsed}
      onClose={() => setConfirming(false)} onConfirm={() => { if (parsed) void onIssue(parsed).finally(() => setConfirming(false)); }}>
      <IssueConfirmation amountCents={lodging.amountCents} target={recipientLabel(parsed)}>
        <p className={styles.hint}>Ao confirmar, você declara que conferiu o valor e que não existe outra nota válida para esta estadia, no portal ou em outro sistema. A nota não pode ser editada depois de emitida.</p>
      </IssueConfirmation>
    </ConfirmDialog>
  </article>;
}

// ---- Consumo (NFC-e) ----

export function ConsumptionAccountCard({ account, canWrite, test, busy, feedback, onIssue, onQuery, onCancel }: CardShell & {
  account: ConsumptionAccountPanel; canWrite: boolean; test: boolean;
  onIssue: (cpf: string | null, requestId: string) => Promise<boolean>; onQuery: (documentId: string) => Promise<void>;
  onCancel: (documentId: string, reason: string) => Promise<boolean>;
}) {
  const fieldId = useId();
  const [cpfInput, setCpfInput] = useState("");
  const [confirming, setConfirming] = useState<{ cpf: string | null; requestId: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  // O mesmo pedido (mesma conta e mesmo CPF) guarda o identificador até o servidor responder: repetir não emite duas notas.
  const pending = useRef<{ cpf: string | null; requestId: string } | null>(null);
  const { preview, document: note } = account;
  const actions = consumptionAccountActions(account, canWrite);
  const cpf = parseConsumerCpf(cpfInput);
  const blocks = previewBlocks(preview);
  const openState = account.state === "pending" || account.state === "rejected" || account.state === "cancelled";
  const reasonError = cancelReasonError(reason);
  const amountCents = openState ? preview?.amountCents ?? null : note?.amountCents ?? preview?.amountCents ?? null;
  const number = note?.number !== null && note?.number !== undefined ? String(note.number) : null;

  function startIssue() {
    if (!cpf.ok) return;
    const requestId = pending.current && pending.current.cpf === cpf.cpf ? pending.current.requestId : newRequestId();
    pending.current = { cpf: cpf.cpf, requestId };
    setConfirming(pending.current);
  }
  async function confirmIssue() {
    if (!confirming) return;
    const answered = await onIssue(confirming.cpf, confirming.requestId);
    if (answered) pending.current = null;
    setConfirming(null);
  }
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
      <div><dt>Valor da nota</dt><dd>{formatCents(amountCents)}</dd></div>
      <div><dt>Consumidor</dt><dd>{!openState && note ? (note.consumerIdentified ? "Com CPF na nota" : "Sem CPF na nota")
        : cpf.ok ? (cpf.cpf ? `CPF ${formatTaxDocument(cpf.cpf)}` : "Sem CPF na nota") : "CPF a corrigir"}</dd></div>
      {preview?.paymentLabel ? <div><dt>Pagamento</dt><dd>{preview.paymentLabel}{formatDateTime(preview.paidAt) ? ` · ${formatDateTime(preview.paidAt)}` : ""}</dd></div> : null}
      {number && (note?.status === "issued" || note?.status === "cancelled") ? <div><dt>Número</dt><dd>NFC-e {number}</dd></div> : null}
    </dl>

    {account.state === "unavailable" ? <p className={styles.notice}>{NOTE_STATE_DESCRIPTIONS.consumption.unavailable}. Isso não quer dizer que a nota não existe.</p> : null}
    {account.state === "rejected" ? <p className={styles.notice}>A última tentativa foi recusada e a nota não foi emitida{note?.rejectionMessage ? `: ${note.rejectionMessage.replace(/[.\s]+$/, "")}.` : "."} Depois de corrigir, emita de novo.</p> : null}
    {account.state === "cancelled" ? <p className={styles.notice}>A nota desta conta foi cancelada{formatDateTime(note?.cancelledAt) ? ` em ${formatDateTime(note?.cancelledAt)}` : ""}{note?.cancellationReason ? `. Motivo: ${note.cancellationReason.replace(/[.\s]+$/, "")}.` : "."}</p> : null}
    {account.state === "processing" ? <p className={styles.notice}>A nota foi enviada e a confirmação ainda não chegou. Consulte o resultado; não é preciso enviar de novo.</p> : null}
    {account.state === "not_applicable" ? <p className={styles.hint}>Esta conta não tem consumo para nota.</p> : null}
    {openState && !preview ? <p className={styles.notice}>{account.previewError ?? "Não foi possível montar a prévia desta conta agora."} Atualize para tentar de novo; nada foi enviado.</p> : null}

    {preview ? <details className={styles.optional} open={openState}>
      <summary>Itens da nota <small>({preview.items.length})</small></summary>
      <NoteItemsTable preview={preview}/>
    </details> : null}

    {openState ? <NoteBlockList blocks={blocks}/> : null}
    {openState && preview && !blocks.length && !preview.canIssue ? <p className={styles.notice}>Esta conta ainda não pode receber nota. Atualize a página para conferir de novo.</p> : null}

    {openState && canWrite && preview ? <div className={styles.cpfField}>
      <label htmlFor={`${fieldId}-cpf`}>CPF na nota <small>(opcional)</small></label>
      <input id={`${fieldId}-cpf`} autoComplete="off" inputMode="numeric" maxLength={14} placeholder="000.000.000-00" disabled={busy}
        value={cpfInput} onChange={event => setCpfInput(event.target.value)} aria-invalid={!cpf.ok} aria-describedby={`${fieldId}-cpf-help`}/>
      <p id={`${fieldId}-cpf-help`} className={cpf.ok ? styles.hint : styles.inlineError} role={cpf.ok ? undefined : "alert"}>
        {cpf.ok ? "Só preencha se o hóspede pedir o CPF na nota. Em branco, a nota sai sem identificação." : cpf.message}</p>
    </div> : null}
    {!canWrite && openState ? <p className={styles.hint}>Seu acesso permite consultar. Emitir a nota exige um administrador.</p> : null}

    <div className={styles.actions}>
      {openState && canWrite && preview ? <button type="button" className={styles.button} disabled={busy || !actions.issue || !cpf.ok} onClick={startIssue}>
        {account.state === "cancelled" ? "Emitir nova nota" : "Emitir nota"}</button> : null}
      {actions.query && note ? <button type="button" className={account.state === "processing" ? styles.button : styles.secondary} disabled={busy} aria-busy={busy}
        onClick={() => void onQuery(note.id)}>{busy ? "Consultando…" : account.state === "processing" ? "Consultar resultado" : "Conferir a recusa na SEFAZ"}</button> : null}
      {actions.files && note ? <>
        <ReservationInvoicePdf kind="nfce" id={note.id} number={number} cancelled={note.status === "cancelled"} test={test}
          label={note.status === "cancelled" ? "Ver PDF da nota cancelada" : "Ver PDF"} quiet={note.status === "cancelled"}/>
        <XmlDownload href={gestaoPath(`/api/fiscal/nfce/${encodeURIComponent(note.id)}/xml`)} fileName={`nfce-${number ?? "consumo"}.xml`}/>
      </> : null}
      {actions.cancel ? <button type="button" className={styles.dangerQuiet} disabled={busy} onClick={() => setCancelling(true)}>Cancelar nota</button> : null}
    </div>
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

    <ConfirmDialog open={confirming !== null} title="Emitir nota de consumo" confirmLabel="Emitir nota agora" busyLabel="Enviando…" busy={busy}
      onClose={() => setConfirming(null)} onConfirm={() => void confirmIssue()}>
      <IssueConfirmation amountCents={preview?.amountCents ?? null} target={consumerLabel(confirming?.cpf ?? null)} test={test}>
        {preview ? <p className={styles.hint}>{preview.items.length} {preview.items.length === 1 ? "item" : "itens"} da conta {account.label}.
          {serviceFeeLine(preview.serviceFeeCents, preview.serviceFeeMode) ? ` ${serviceFeeLine(preview.serviceFeeCents, preview.serviceFeeMode)!.label}: ${formatCents(preview.serviceFeeCents)}.` : ""} A nota não pode ser editada depois de emitida.</p> : null}
      </IssueConfirmation>
    </ConfirmDialog>

    <ConfirmDialog open={cancelling} title="Cancelar nota de consumo" confirmLabel="Cancelar a nota" busyLabel="Cancelando…" busy={busy} danger
      disabled={reasonError !== null} onClose={() => setCancelling(false)} onConfirm={() => void confirmCancel()}>
      <p className={styles.confirmSentence}>Você vai cancelar a NFC-e {number ?? ""} de {formatCents(note?.amountCents)}. O cancelamento é definitivo e fica registrado na SEFAZ.</p>
      {test ? <p className={styles.testWarning}><strong>{TEST_NOTE_WARNING}.</strong></p> : null}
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
  consumption: ReservationNotesPanelData["consumption"]; lodging: Pick<LodgingNotePanel, "state" | "scope">; canWrite: boolean;
  busyKey: string | null; feedback: Readonly<Record<string, NoteFeedback | undefined>>;
  onIssue: (accountId: string, cpf: string | null, requestId: string) => Promise<boolean>;
  onQuery: (accountId: string, documentId: string) => Promise<void>;
  onCancel: (accountId: string, documentId: string, reason: string) => Promise<boolean>;
}) {
  const titleId = useId();
  const test = isTestEnvironment(consumption.environment);
  const waiting = consumption.accounts.some(entry => entry.state === "pending" || entry.state === "rejected" || entry.state === "cancelled");
  return <article className={styles.card} aria-labelledby={titleId}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>Consumo</p><h3 id={titleId}>{NOTE_KIND_DOCUMENT_LABELS.consumption}</h3></div>
      <NoteStateBadge kind="consumption" state={consumption.state}/>
    </header>
    {test ? <TestWarning/> : null}
    <p className={styles.hint}>Bar e frigobar. Cada conta de consumo paga recebe a sua própria nota.</p>
    <NoteBlockList blocks={consumption.blocks}/>
    {waiting && lodgingAlreadyCoversConsumption(lodging) ? <p className={styles.notice}>Atenção: a nota de hospedagem desta reserva foi emitida no modelo antigo, com o consumo junto. Confira com a contabilidade antes de emitir a nota de consumo, para não cobrar imposto duas vezes.</p> : null}
    {consumption.state === "unavailable" && !consumption.accounts.length ? <p className={styles.notice}>{NOTE_STATE_DESCRIPTIONS.consumption.unavailable}. Isso não quer dizer que não há consumo ou que a nota não existe.</p> : null}
    {consumption.state !== "unavailable" && !consumption.accounts.length ? <p className={styles.empty}>Esta reserva não tem consumo de bar ou frigobar registrado. Não há nota de consumo a emitir.</p> : null}
    {consumption.truncated ? <p className={styles.notice}>Esta reserva tem mais contas de consumo do que cabem aqui. <Link className={styles.textLink} href={gestaoPath("/fiscal/emitidas")}>Ver todas em Notas emitidas <span aria-hidden="true">→</span></Link></p> : null}
    {consumption.accounts.map(entry => <ConsumptionAccountCard key={`${entry.accountId}:${entry.document?.id ?? "nova"}:${entry.state}`} account={entry} canWrite={canWrite} test={test}
      busy={busyKey !== null} feedback={feedback[entry.accountId]}
      onIssue={(cpf, requestId) => onIssue(entry.accountId, cpf, requestId)} onQuery={documentId => onQuery(entry.accountId, documentId)}
      onCancel={(documentId, reason) => onCancel(entry.accountId, documentId, reason)}/>)}
  </article>;
}

/** Cartão enquanto os dados completos não chegaram: mostra o estado que a página já leu, sem nenhuma ação. */
export function NoteCardPlaceholder({ kind, state, error }: { kind: NoteKind; state: NoteState | null; error?: boolean }) {
  return <article className={styles.card} aria-busy={!error}>
    <header className={styles.cardHeader}>
      <div><p className={styles.eyebrow}>{kind === "lodging" ? "Hospedagem" : "Consumo"}</p><h3>{NOTE_KIND_DOCUMENT_LABELS[kind]}</h3></div>
      {state ? <NoteStateBadge kind={kind} state={state}/> : null}
    </header>
    {state ? <p className={styles.hint}>{NOTE_STATE_DESCRIPTIONS[kind][state]}.</p> : null}
    {error ? null : <div className={styles.skeleton} aria-hidden="true"><span/><span/><span/></div>}
  </article>;
}

// ---------------------------------------------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------------------------------------------

export function ReservationNotesPanel({ reference, initial, checkoutPassed }: {
  reference: string;
  /** Selos que a página já leu: aparecem na hora, enquanto o painel busca o resto. */
  initial?: ReservationNotesSummary | null;
  /** O check-out já passou? Calculado no servidor; a rota de emissão confere de novo. */
  checkoutPassed: boolean;
}) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [refresh, setRefresh] = useState(0);
  const requestKey = `${reference}:${refresh}`;
  const [data, setData] = useState<ReservationNotesPanelData | null>(null);
  const [load, setLoad] = useState<{ key: string; error: string | null } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, NoteFeedback | undefined>>({});
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    loadPanel(reference, controller.signal).then(fresh => {
      if (controller.signal.aborted) return;
      setData(fresh); setLoad({ key: requestKey, error: null });
    }).catch(caught => {
      if (controller.signal.aborted) return;
      setLoad({ key: requestKey, error: caught instanceof PanelError ? caught.message : LOAD_FAILED });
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
  /** Relê o painel depois de uma ação e atualiza os selos do topo da página. */
  async function reread(): Promise<ReservationNotesPanelData | null> {
    const fresh = await loadPanel(reference).catch(() => null);
    if (fresh) setData(fresh);
    // O mapa guarda a última resposta na memória da aba: depois de mexer numa nota ela não vale mais.
    clearReservationMapCache();
    startRefresh(() => router.refresh());
    return fresh;
  }
  const say = (key: string, value: NoteFeedback) => setFeedback(current => ({ ...current, [key]: value }));
  const unread: NoteFeedback = { tone: "pending", message: "Pedido enviado, mas não foi possível reler a situação. Atualize a página antes de qualquer nova tentativa." };

  const issueLodging = (recipient: Recipient) => run<void>("lodging", undefined, async () => {
    if (!data) return;
    const revision = data.lodging.revision;
    const prepared = await postJson("/api/fiscal/issuance", { action: "prepare", reference, revision, recipient },
      "Não foi possível preparar a nota. Nada foi enviado.");
    if (!prepared.ok) { say("lodging", { tone: "danger", message: prepared.message }); await reread(); return; }
    const sent = await postJson("/api/fiscal/issuance", { action: "authorize", reference, revision: revision + 1, authorized: true, notIssuedElsewhere: true },
      "Não foi possível emitir a nota. Confira a situação antes de tentar de novo.");
    const fresh = await reread();
    if (!sent.ok) { say("lodging", { tone: "danger", message: sent.message }); return; }
    say("lodging", fresh ? feedbackForState("lodging", fresh.lodging.state) : unread);
  });

  const checkLodging = () => run<void>("lodging", undefined, async () => {
    if (!data) return;
    const wasIssued = data.lodging.status === "issued";
    const result = await postJson("/api/fiscal/issuance", { action: "check", reference, revision: data.lodging.revision,
      ...(data.lodging.invoiceId ? { invoiceId: data.lodging.invoiceId } : {}) }, "Não foi possível consultar agora. Nada foi alterado.");
    if (!result.ok) { say("lodging", { tone: "danger", message: result.message }); return; }
    const fresh = await reread();
    if (result.body.status === "no_cancellation" || (wasIssued && fresh?.lodging.status === "issued"))
      say("lodging", { tone: "pending", message: "Consulta feita: o portal não registra cancelamento desta nota. Nada foi alterado." });
    else say("lodging", fresh ? feedbackForState("lodging", fresh.lodging.state) : unread);
  });

  /** Retorno de uma ação na nota de consumo: a frase da rota, com o tom do estado em que a conta ficou depois de reler. */
  const accountFeedback = (accountId: string, fresh: ReservationNotesPanelData | null, result: FiscalPostResult): NoteFeedback => {
    const entry = fresh?.consumption.accounts.find(item => item.accountId === accountId);
    const returned = normalizeNoteDocument(result.body?.document);
    // Recusa sem nota junto (conta mudou, produto sem vínculo, sem permissão...): nada foi emitido; vale a frase da rota.
    if (!result.ok && !returned) return { tone: "danger", message: result.message };
    const note = entry?.document ?? returned;
    const state = entry?.state ?? note?.state ?? null;
    if (!state) return result.ok ? unread : { tone: "danger", message: result.message };
    return consumptionFeedback(state, { serverMessage: result.ok ? (typeof result.body.message === "string" ? result.body.message : null) : result.message,
      test: isTestEnvironment(note?.environment ?? fresh?.consumption.environment), rejection: note?.rejectionMessage });
  };

  const issueConsumption = (accountId: string, cpf: string | null, requestId: string) => run<boolean>(accountId, false, async () => {
    // O que a pessoa viu na conferência vai junto: se a conta mudou desde então, o servidor recusa e nada é enviado.
    const seen = data?.consumption.accounts.find(item => item.accountId === accountId)?.preview;
    const result = await postJson("/api/fiscal/nfce/issue", { accountId, requestId, ...(cpf ? { consumerCpf: cpf } : {}),
      ...(typeof seen?.accountVersion === "number" ? { accountVersion: seen.accountVersion } : {}), ...(seen?.itemsHash ? { itemsHash: seen.itemsHash } : {}) },
      "Não foi possível emitir a nota. Confira a situação antes de tentar de novo.");
    const fresh = await reread();
    say(accountId, accountFeedback(accountId, fresh, result));
    return result.ok || result.answered;
  });

  const queryConsumption = (accountId: string, documentId: string) => run<void>(accountId, undefined, async () => {
    const result = await postJson(`/api/fiscal/nfce/${encodeURIComponent(documentId)}/query`, {}, "Não foi possível consultar agora. Nada foi alterado.");
    const fresh = await reread();
    say(accountId, accountFeedback(accountId, fresh, result));
  });

  const cancelConsumption = (accountId: string, documentId: string, reason: string) => run<boolean>(accountId, false, async () => {
    const result = await postJson(`/api/fiscal/nfce/${encodeURIComponent(documentId)}/cancel`, { reason },
      "Não foi possível cancelar a nota. Confira a situação antes de tentar de novo.");
    const fresh = await reread();
    say(accountId, accountFeedback(accountId, fresh, result));
    return result.ok;
  });

  return <section className={`${ledger.section} ${styles.panel}`} id="notas" aria-labelledby="reservation-notes-title" aria-busy={loading && !data}>
    <header className={ledger.heading}>
      <div><span>Notas fiscais da reserva</span><h2 id="reservation-notes-title">Hospedagem e consumo</h2></div>
      <p>Uma nota para a hospedagem e outra para o consumo do bar e do frigobar. Nada é emitido sozinho: cada nota só sai depois que você confirma.</p>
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
          checkoutPassed={checkoutPassed} busy={busyKey !== null} feedback={feedback.lodging} onIssue={issueLodging} onCheck={checkLodging}/>
        <ConsumptionNoteCard consumption={data.consumption} lodging={data.lodging} canWrite={data.canWrite} busyKey={busyKey} feedback={feedback}
          onIssue={issueConsumption} onQuery={queryConsumption} onCancel={cancelConsumption}/>
      </> : <>
        <NoteCardPlaceholder kind="lodging" state={initial?.lodging.state ?? null} error={!!error}/>
        <NoteCardPlaceholder kind="consumption" state={initial?.consumption.state ?? null} error={!!error}/>
      </>}
    </div>
  </section>;
}
