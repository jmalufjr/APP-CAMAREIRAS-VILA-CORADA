import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ClientForm } from "@/gestao/components/clients/client-form";
import styles from "@/gestao/components/clients/clients.module.css";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  CLIENTS_PENDING_MESSAGE, CLIENTS_UNAVAILABLE_MESSAGE, CLIENT_NOTE_KIND_LABELS, CLIENT_ROLE_LABELS, clientDocumentLabel, clientInitials, maskPhone,
} from "@/gestao/lib/clients/clients";
import { getClientDetail, type ClientNote } from "@/gestao/lib/clients/clients.server";
import { GuestFormSubmissions } from "@/gestao/components/guest-form/guest-form-submissions";
import { guestFormSubmissionItems, guestFormSubmissions } from "@/gestao/lib/guest-form/guest-form.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cliente · Vila Corada" };

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateOf = (value: string | null) => {
  if (!value) return null;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return Number.isFinite(time) ? new Date(time) : null;
};
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { ...options, timeZone: "America/Sao_Paulo" });
const day = (value: string | null) => { const date = dateOf(value); return date ? format({ dateStyle: "short" }).format(date) : "—"; };
const nights = (from: string | null, to: string | null) => {
  const start = dateOf(from); const end = dateOf(to);
  if (!start || !end) return null;
  const count = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  return count > 0 ? `${count} ${count === 1 ? "noite" : "noites"}` : null;
};
const NOTE_STATUS: Record<string, { label: string; tone?: string }> = { issued: { label: "Emitida", tone: "ok" }, cancelled: { label: "Cancelada", tone: "muted" } };
/** PDF da nota (as mesmas rotas da reserva e da área fiscal). */
const notePdf = (note: ClientNote) => note.kind === "lodging"
  ? gestaoPath(`/api/reservations/invoices/${note.documentId}/pdf`) : gestaoPath(`/api/fiscal/nfce/${note.documentId}/pdf`);

function Back() {
  return <Link className={styles.back} href={gestaoPath("/clientes")}>← Todos os clientes</Link>;
}

/** Um cliente: o resumo, as estadias, as notas emitidas para ele e o cadastro (editável). */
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
  const guestForms = await guestFormSubmissions({ clientId: client.id });
  const issued = notes.filter(note => note.status === "issued");
  const billed = issued.reduce((sum, note) => sum + (note.amountCents ?? 0), 0);
  const lastStay = reservations.find(reservation => reservation.checkInDate)?.checkInDate ?? null;
  const document = clientDocumentLabel(client);

  return <section className={styles.workspace}>
    <Back/>
    <header className={styles.hero}>
      <div className={styles.profile}>
        <span className={styles.avatar} data-size="xl" aria-hidden="true">{clientInitials(client.name)}</span>
        <div>
          <h1>{client.name}</h1>
          <div className={styles.chips}>
            <span className={styles.pill} data-tone={document === "Sem documento" ? "muted" : undefined}>{document}</span>
            {client.phone ? <span className={styles.pill} data-tone="muted">{maskPhone(client.phone)}</span> : null}
            <span className={styles.pill} data-tone="muted">{client.source === "manual" ? "Cadastrado à mão" : "Veio da Stays"}</span>
          </div>
        </div>
      </div>
    </header>

    <ul className={styles.stats} aria-label="Resumo do cliente">
      <li className={styles.stat}><span>Estadias</span><strong>{reservations.length}</strong><small>{lastStay ? `última em ${day(lastStay)}` : "nenhuma ainda"}</small></li>
      <li className={styles.stat}><span>Notas emitidas</span><strong>{issued.length}</strong><small>{notes.length > issued.length ? `${notes.length - issued.length} cancelada(s)` : "hospedagem e consumo"}</small></li>
      <li className={styles.stat}><span>Total em notas</span><strong>{brl.format(billed / 100)}</strong><small>notas emitidas</small></li>
      <li className={styles.stat}><span>Cliente desde</span><strong>{format({ month: "short", year: "numeric" }).format(dateOf(client.createdAt) ?? new Date())}</strong><small>no cadastro</small></li>
    </ul>

    <div className={styles.layout}>
      <div className={styles.column}>
        <section className={styles.card} aria-labelledby="cliente-estadias">
          <div className={styles.cardHead}><div><h2 id="cliente-estadias">Estadias</h2><p>Reservas em que o cliente esteve, a mais recente primeiro.</p></div></div>
          {reservations.length ? <ul className={styles.stays}>{reservations.map(reservation => {
            const start = dateOf(reservation.checkInDate);
            return <li key={reservation.reservationExternalId}>
              <span className={styles.when} aria-hidden="true">{start ? <><b>{format({ day: "2-digit" }).format(start)}</b>
                <small>{format({ month: "short" }).format(start).replace(".", "")} {format({ year: "2-digit" }).format(start)}</small></> : <small>—</small>}</span>
              <div>
                <Link href={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`)} className={styles.textLink}>Reserva {reservation.reference}</Link>
                <span>{day(reservation.checkInDate)} → {day(reservation.checkOutDate)}{nights(reservation.checkInDate, reservation.checkOutDate) ? ` · ${nights(reservation.checkInDate, reservation.checkOutDate)}` : ""}</span>
              </div>
              <span className={styles.pill} data-tone={reservation.role === "titular" ? undefined : "muted"}>{CLIENT_ROLE_LABELS[reservation.role]}</span>
            </li>;
          })}</ul> : <div className={styles.empty}><strong>Nenhuma estadia ainda</strong><p>As reservas aparecem aqui quando o cliente é titular ou acompanhante.</p></div>}
        </section>

        {guestForms.state === "ready" && guestForms.submissions.length ? <section className={styles.card} aria-labelledby="cliente-fichas">
          <div className={styles.cardHead}><div><h2 id="cliente-fichas">Fichas enviadas pelo hóspede</h2><p>O que o cliente preencheu pelo link da reserva. Confira e corrija o cadastro ao lado se precisar.</p></div></div>
          <GuestFormSubmissions items={guestFormSubmissionItems(guestForms.submissions)} readOnly={identity?.readOnly === true} showReservation emptyText=""/>
        </section> : null}

        <section className={styles.card} aria-labelledby="cliente-notas">
          <div className={styles.cardHead}><div><h2 id="cliente-notas">Notas fiscais</h2><p>Notas de hospedagem e de consumo emitidas com o CPF/CNPJ deste cliente.</p></div></div>
          {notes.length ? <div className={styles.tableWrap}><table className={styles.table}>
            <thead><tr><th>Nota</th><th>Número</th><th className={styles.num}>Valor</th><th>Situação</th><th className={styles.hideSm}>Data</th><th className={styles.hideSm}>Reserva</th><th aria-label="PDF"/></tr></thead>
            <tbody>{notes.map(note => {
              const status = note.status ? NOTE_STATUS[note.status] ?? { label: "A conferir", tone: "muted" } : null;
              return <tr key={`${note.kind}:${note.documentId}`}>
                <td><strong>{CLIENT_NOTE_KIND_LABELS[note.kind]}</strong></td>
                <td>{note.number ?? "—"}</td>
                <td className={styles.num}>{note.amountCents === null ? "—" : brl.format(note.amountCents / 100)}</td>
                <td>{status ? <span className={styles.pill} data-tone={status.tone}>{status.label}</span> : "—"}</td>
                <td className={styles.hideSm}>{day(note.issuedAt ?? note.linkedAt)}</td>
                <td className={styles.hideSm}><Link href={gestaoPath(`/reservas/${encodeURIComponent(note.reference)}`)}>{note.reference}</Link></td>
                <td className={styles.num}>{note.status === "issued" || note.status === "cancelled" ? <a href={notePdf(note)} target="_blank" rel="noreferrer">PDF</a> : null}</td>
              </tr>;
            })}</tbody>
          </table></div> : <div className={styles.empty}><strong>Nenhuma nota ainda</strong><p>As notas entram aqui quando são emitidas com o CPF/CNPJ deste cliente.</p></div>}
        </section>
      </div>

      <div className={styles.column}>
        <ClientForm client={client} readOnly={identity?.readOnly === true} stacked/>
        <section className={styles.card} aria-labelledby="cliente-registro">
          <h2 id="cliente-registro">Registro</h2>
          <dl className={styles.facts}>
            <div><dt>Cadastrado em</dt><dd>{day(client.createdAt)}</dd></div>
            <div><dt>Última alteração</dt><dd>{day(client.updatedAt)}</dd></div>
            <div><dt>Origem</dt><dd>{client.source === "manual" ? "Tela de clientes ou nota" : "Reserva da Stays"}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  </section>;
}
