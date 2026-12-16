import { gestaoPath } from "@/gestao/lib/base-path";
import { reconciliationHref } from "@/gestao/components/finance/bank-reconciliation-view";
import { NOTE_PAYMENT_LABELS, type NotePayment, type NotePaymentState } from "@/gestao/lib/finance/note-payment-state";
import type { NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { ActionBar, ButtonLink, DataCell, DataRow, StatusPill, TextLink } from "../_ui";
import { DocumentPreview } from "../document-preview";
import { dateTime, money } from "../fiscal-format";
import styles from "./issued.module.css";
import type { KitTone } from "../_ui/tone";
import { hasPayment, ISSUED_KIND_CODES, ISSUED_KIND_LABELS, issuedRowView, nfceRowActions, recipientText, type IssuedNoteKind, type IssuedNoteRow } from "./issued-notes";
import { MenuLink, MoreMenu } from "./more-menu";
import { NfceActions } from "./nfce-actions";

/** Colunas da tabela de notas emitidas, na ordem das células de IssuedNoteRowView. "Pagamento" só para quem vê o financeiro. */
export const issuedNoteColumns = (showPayment: boolean) => [
  { label: "Tipo" }, { label: "Número" }, { label: "Data" }, { label: "Reserva e hóspede" }, { label: "Para quem" },
  { label: "Valor", numeric: true }, { label: "Situação" }, ...(showPayment ? [{ label: "Pagamento" }] : []), { label: "Ações", hidden: true },
];

const PAYMENT_TONES: Record<NotePaymentState, KitTone> = { reconciled: "ok", partial: "warn", pending: "warn", none: "neutral" };

/** A frase embaixo do selo de pagamento: o que já entrou, o que falta, e por quê. */
export function paymentText(payment: NotePayment): string {
  if (payment.noCharge) return "A reserva não tem cobrança ativa para esta nota";
  if (payment.state === "none") return payment.ota ? "Aguardando o repasse da OTA" : "Nada recebido na reserva";
  if (payment.state === "reconciled") return payment.offBank ? "Dinheiro ou conta fora do banco" : "Confirmado no extrato";
  if (payment.state === "pending") return payment.waitingCard && !payment.missingCodes.length
    ? "Recebido no cartão, aguardando os dados da maquininha" : `${money(payment.receivedCents)} recebidos, falta o extrato`;
  const waitingCents = payment.receivedCents - payment.reconciledCents;
  const missingCents = payment.expectedCents === null ? 0 : Math.max(0, payment.expectedCents - payment.receivedCents);
  const parts = [waitingCents ? `${money(waitingCents)} sem extrato` : "", missingCents ? `falta receber ${money(missingCents)}` : "",
    payment.expectedCents === null ? "falta a comissão da OTA" : ""].filter(Boolean);
  return `${money(payment.reconciledCents)} conciliados, ${parts.join(" e ")}`;
}

/** Pagamento da nota: o selo, a frase e, quando falta o extrato, o caminho para conciliar. */
export function NotePaymentCell({ row }: { row: IssuedNoteRow }) {
  if (!hasPayment(row) || row.payment === null) return <span aria-label="Não se aplica">—</span>;
  const payment = row.payment;
  if (!payment) return <small>Consulta indisponível agora</small>;
  const missing = payment.missingCodes;
  return <><StatusPill tone={PAYMENT_TONES[payment.state]} wrap>{NOTE_PAYMENT_LABELS[payment.state]}</StatusPill>
    <small>{paymentText(payment)}</small>
    {missing.length ? <small>{missing.slice(0, 3).map((code, index) => <span key={code}>{index ? ", " : "Conciliar "}
      <TextLink href={gestaoPath(reconciliationHref({ pane: "system", systemSearch: code }))}>{code}</TextLink></span>)}{missing.length > 3 ? ` e mais ${missing.length - 3}` : ""}</small> : null}</>;
}

// Traço simples, no mesmo desenho dos ícones do kit: uma cama para hospedagem, uma taça para o consumo do bar.
const KIND_ICONS: Record<IssuedNoteKind, string> = {
  nfse: "M3 18V6M3 14h18v4M21 14v-1.5a3.5 3.5 0 0 0-3.5-3.5H11v5M7 12a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  nfce: "M7 4h10l-.7 5.2a4.3 4.3 0 0 1-8.6 0L7 4ZM12 13.5V20M8.5 20h7",
};

/**
 * Tipo da nota: ícone, nome em português e, pequeno, a sigla que a contabilidade usa. "number" só aparece quando a
 * coluna "Número" não cabe na tela (ver .tableFit em issued.module.css).
 */
export function NoteKind({ kind, number }: { kind: IssuedNoteKind; number?: string | null }) {
  return <span className={styles.kind} data-kind={kind}>
    <span className={styles.kindIcon}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={KIND_ICONS[kind]} /></svg>
    </span>
    <span className={styles.kindText}><strong>{ISSUED_KIND_LABELS[kind]}</strong><small>{ISSUED_KIND_CODES[kind]}{number ? <span className={styles.numberInline}> nº {number}</span> : null}</small></span>
  </span>;
}

/**
 * Uma linha de "Notas emitidas". Mostra a reserva com o hóspede, para quem a nota saiu (só o nome que está na
 * própria nota; nunca CPF ou CNPJ) e as ações de cada tipo: ver o PDF e baixar o XML à vista, o resto no menu
 * "Mais". Nota de teste aparece como "Teste", nunca "Emitida".
 */
export function IssuedNoteRowView({ row, canWrite, issuing = { enabled: false, environment: null }, showPayment = false }: {
  row: IssuedNoteRow; canWrite: boolean;
  /** Mostra a coluna "Pagamento" (só para quem tem acesso ao financeiro, e nunca nas notas de teste). */
  showPayment?: boolean;
  /** Emissão da nota de consumo: se está ligada e em qual ambiente. Sem isso, não se oferece cancelamento. */
  issuing?: { enabled: boolean; environment: NfceEnvironment | null };
}) {
  const reservationHref = row.reservationReference ? gestaoPath(`/reservas/${encodeURIComponent(row.reservationReference)}#notas`) : null;
  const view = issuedRowView(row);
  const hasFile = !!row.number && (row.state === "issued" || row.state === "cancelled");
  // O XML da nota de hospedagem é só para administrador. Vale também para a nota anterior da mesma reserva (a rota
  // recebe o número dela), e a nota cancelada tem ainda o XML do cancelamento.
  const lodgingXml = row.kind === "nfse" && hasFile && canWrite;
  const invoicePath = `/api/reservations/invoices/${encodeURIComponent(row.id)}`;
  const numberQuery = `?number=${encodeURIComponent(row.number ?? "")}`;
  // A nota de hospedagem é cancelada no portal nacional e conferida na página da reserva: a linha leva até lá.
  const resolveHref = reservationHref && row.current && row.state !== "cancelled" ? reservationHref : null;
  const resolveLabel = row.state === "issued" ? "Cancelar ou conferir na reserva" : "Resolver na reserva";
  const cancellationXml = lodgingXml && row.state === "cancelled";
  const [day, time] = dateTime(row.date).split(", ");
  const recipient = recipientText(row);
  return <DataRow muted={row.state === "cancelled"}>
    <DataCell label="Tipo" primary><NoteKind kind={row.kind} number={row.number} /></DataCell>
    <DataCell label="Número"><strong>{row.number ?? "—"}</strong>{row.series !== null ? <small>Série {row.series}</small> : null}</DataCell>
    <DataCell label="Data"><span className={styles.nowrap}>{day}</span>{time ? <small>{time}</small> : null}</DataCell>
    <DataCell label="Reserva">{reservationHref ? <><strong>{row.guestName ?? "Hóspede não informado"}</strong>
      <small><TextLink href={reservationHref}>Reserva {row.reservationReference}</TextLink></small></> : row.guestName ?? "—"}
      {/* Só aparece quando a coluna "Para quem" não cabe (ver .tableFit em issued.module.css). */}
      {recipient === "—" ? null : <small className={styles.recipientInline}>Para: {recipient}</small>}</DataCell>
    <DataCell label="Para quem">{recipient}</DataCell>
    <DataCell label="Valor" numeric><strong>{money(row.amountCents)}</strong></DataCell>
    <DataCell label="Situação"><StatusPill state={view.state} wrap />
      {view.detail ? <small>{view.detail}</small> : null}
      {!row.current ? <small>Nota anterior da mesma reserva</small> : null}</DataCell>
    {showPayment ? <DataCell label="Pagamento"><NotePaymentCell row={row} /></DataCell> : null}
    <DataCell actions>
      {row.kind === "nfce" ? <NfceActions id={row.id} number={row.number ?? "—"} state={row.state} canWrite={canWrite} test={row.test} actions={nfceRowActions(row, issuing)} />
        : <ActionBar label={`Ações da nota de hospedagem${row.number ? ` nº ${row.number}` : ""}`}>
          {hasFile ? <DocumentPreview xmlAvailable={lodgingXml} path={`${invoicePath}/pdf${numberQuery}`}
            title={`Nota de hospedagem nº ${row.number}${row.state === "cancelled" ? " (cancelada)" : ""}`}
            origin="Nota de hospedagem emitida pela pousada" fileName={`nota-hospedagem-${row.number}.pdf`} /> : null}
          {lodgingXml ? <ButtonLink size="sm" href={gestaoPath(`${invoicePath}/xml${numberQuery}`)}
            download={`nota-hospedagem-${row.number}.xml`}>Baixar XML</ButtonLink> : null}
          {resolveHref && !hasFile ? <ButtonLink size="sm" href={resolveHref}>{resolveLabel}</ButtonLink> : null}
          {hasFile && (cancellationXml || resolveHref) ? <MoreMenu label={`nota de hospedagem nº ${row.number}`}>
            {cancellationXml ? <MenuLink href={gestaoPath(`${invoicePath}/xml${numberQuery}&tipo=cancelamento`)}
              download={`nota-hospedagem-${row.number}-cancelamento.xml`}>Baixar XML do cancelamento</MenuLink> : null}
            {resolveHref ? <MenuLink href={resolveHref}>{resolveLabel}</MenuLink> : null}
          </MoreMenu> : null}
        </ActionBar>}
    </DataCell>
  </DataRow>;
}
