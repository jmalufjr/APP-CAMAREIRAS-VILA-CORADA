import Link from "next/link";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { DocumentPreview } from "../document-preview";
import { dateTime, money } from "../fiscal-format";
import { StatePill } from "../fiscal-ui";
import styles from "../fiscal.module.css";
import { ISSUED_KIND_CODES, ISSUED_KIND_LABELS, issuedRowView, nfceRowActions, recipientText, type IssuedNoteRow } from "./issued-notes";
import { NfceActions } from "./nfce-actions";

/**
 * Uma linha de "Notas emitidas". Mostra a reserva com o hóspede, para quem a nota saiu (só o nome que está na
 * própria nota; nunca CPF ou CNPJ) e as ações de cada tipo. Nota de teste aparece como "Teste", nunca "Emitida".
 */
export function IssuedNoteRowView({ row, canWrite, issuing = { enabled: false, environment: null } }: {
  row: IssuedNoteRow; canWrite: boolean;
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
  return <tr className={row.state === "cancelled" ? styles.rowMuted : undefined}>
    <td data-label="Tipo"><div><span className={styles.kind} data-kind={row.kind}>{ISSUED_KIND_CODES[row.kind]}</span><small>{ISSUED_KIND_LABELS[row.kind]}</small></div></td>
    <td data-label="Número"><div><strong className={styles.numeric}>{row.number ?? "—"}</strong>{row.series !== null ? <small>Série {row.series}</small> : null}</div></td>
    <td data-label="Data" className={styles.numeric}>{dateTime(row.date)}</td>
    <td data-label="Reserva">{reservationHref ? <div><Link className={styles.link} href={reservationHref}>{row.reservationReference}</Link>
      <small>{row.guestName ?? "Hóspede não informado"}</small></div> : row.guestName ?? "—"}</td>
    <td data-label="Para quem">{recipientText(row)}</td>
    <td data-label="Valor" className={styles.numeric}><strong>{money(row.amountCents)}</strong></td>
    <td data-label="Situação"><div><StatePill state={view.state} />
      {view.detail ? <small>{view.detail}</small> : null}
      {!row.current ? <small>Nota anterior da mesma reserva</small> : null}</div></td>
    <td data-label=""><div className={styles.actions}>
      {row.kind === "nfce" ? <NfceActions id={row.id} number={row.number ?? "—"} state={row.state} canWrite={canWrite} test={row.test} actions={nfceRowActions(row, issuing)} />
        : <>
          {hasFile ? <DocumentPreview xmlAvailable={lodgingXml} path={`${invoicePath}/pdf${numberQuery}`}
            title={`Nota de hospedagem nº ${row.number}${row.state === "cancelled" ? " (cancelada)" : ""}`}
            origin="Nota de hospedagem emitida pela pousada" fileName={`nota-hospedagem-${row.number}.pdf`} /> : null}
          {lodgingXml ? <a className={styles.buttonQuiet} href={gestaoPath(`${invoicePath}/xml${numberQuery}`)}
            download={`nota-hospedagem-${row.number}.xml`}>Baixar XML</a> : null}
          {lodgingXml && row.state === "cancelled" ? <a className={styles.buttonQuiet} href={gestaoPath(`${invoicePath}/xml${numberQuery}&tipo=cancelamento`)}
            download={`nota-hospedagem-${row.number}-cancelamento.xml`}>Baixar XML do cancelamento</a> : null}
          {reservationHref && row.current && row.state !== "cancelled" ? <Link className={styles.buttonQuiet} href={reservationHref}>
            {row.state === "issued" ? "Cancelar ou conferir" : "Resolver na reserva"}</Link> : null}
        </>}
    </div></td>
  </tr>;
}
