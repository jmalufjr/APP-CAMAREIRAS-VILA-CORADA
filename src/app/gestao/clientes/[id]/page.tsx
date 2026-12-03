import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ClientForm } from "@/gestao/components/clients/client-form";
import styles from "@/gestao/components/clients/clients.module.css";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  CLIENTS_PENDING_MESSAGE, CLIENTS_UNAVAILABLE_MESSAGE, CLIENT_NOTE_KIND_LABELS, CLIENT_ROLE_LABELS, CLIENT_SOURCE_LABELS, clientDocumentLabel,
} from "@/gestao/lib/clients/clients";
import { getClientDetail, type ClientNote } from "@/gestao/lib/clients/clients.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cliente · Vila Corada" };

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const day = (value: string | null) => {
  if (!value) return "—";
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return Number.isFinite(time) ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(time)) : "—";
};
const NOTE_STATUS: Record<string, string> = { issued: "Emitida", cancelled: "Cancelada" };
/** PDF da nota (as mesmas rotas da reserva e da área fiscal). */
const notePdf = (note: ClientNote) => note.kind === "lodging"
  ? gestaoPath(`/api/reservations/invoices/${note.documentId}/pdf`) : gestaoPath(`/api/fiscal/nfce/${note.documentId}/pdf`);

function Back() {
  return <Link className={styles.back} href={gestaoPath("/clientes")}>← Todos os clientes</Link>;
}

/** Um cliente: o cadastro (editável), as reservas em que esteve e as notas emitidas para ele. */
export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await getClientDetail(id);
  if (result.state === "not_found") notFound();
  if (result.state !== "ready") return <section className={styles.workspace}>
    <Back/>
    <p className={styles.notice} role="status">{result.state === "missing" ? CLIENTS_PENDING_MESSAGE : CLIENTS_UNAVAILABLE_MESSAGE}</p>
  </section>;
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const { client, reservations, notes } = result;
  return <section className={styles.workspace}>
    <Back/>
    <header className={styles.hero}>
      <div>
        <span>Cliente · {CLIENT_SOURCE_LABELS[client.source]}</span>
        <h1>{client.name}</h1>
        <p>{clientDocumentLabel(client)} · cadastrado em {day(client.createdAt)}</p>
      </div>
    </header>
    <ClientForm client={client} readOnly={identity?.readOnly === true}/>
    <section className={styles.card} aria-labelledby="cliente-reservas">
      <h2 id="cliente-reservas">Reservas</h2>
      {reservations.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Reserva</th><th>Como</th><th>Check-in</th><th>Check-out</th></tr></thead>
        <tbody>{reservations.map(reservation => <tr key={reservation.reservationExternalId}>
          <td><Link href={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`)}>{reservation.reference}</Link></td>
          <td>{CLIENT_ROLE_LABELS[reservation.role]}</td>
          <td>{day(reservation.checkInDate)}</td>
          <td>{day(reservation.checkOutDate)}</td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Nenhuma reserva ligada a este cliente ainda.</p>}
    </section>
    <section className={styles.card} aria-labelledby="cliente-notas">
      <h2 id="cliente-notas">Notas fiscais</h2>
      {notes.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Nota</th><th>Número</th><th>Valor</th><th>Situação</th><th>Data</th><th>Reserva</th><th>PDF</th></tr></thead>
        <tbody>{notes.map(note => <tr key={`${note.kind}:${note.documentId}`}>
          <td>{CLIENT_NOTE_KIND_LABELS[note.kind]}</td>
          <td>{note.number ?? "—"}</td>
          <td>{note.amountCents === null ? "—" : brl.format(note.amountCents / 100)}</td>
          <td>{note.status ? NOTE_STATUS[note.status] ?? "A conferir" : "—"}</td>
          <td>{day(note.issuedAt ?? note.linkedAt)}</td>
          <td><Link href={gestaoPath(`/reservas/${encodeURIComponent(note.reference)}`)}>{note.reference}</Link></td>
          <td>{note.status === "issued" || note.status === "cancelled" ? <a href={notePdf(note)} target="_blank" rel="noreferrer">Abrir</a> : "—"}</td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Nenhuma nota emitida para este cliente ainda. As notas entram aqui quando são emitidas com o CPF/CNPJ dele.</p>}
    </section>
  </section>;
}
