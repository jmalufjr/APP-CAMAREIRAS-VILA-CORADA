"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { gestaoPath } from "@/gestao/lib/base-path";
import { CLIENT_ROLE_LABELS, clientDocumentLabel, clientInitials, maskPhone, type ClientRecord, type ClientRole } from "@/gestao/lib/clients/clients";
import { ClientForm } from "./client-form";
import formStyles from "./clients.module.css";
import styles from "./reservation-clients.module.css";

export type ReservationClientItem = ClientRecord & { role: ClientRole };
type Editing = { kind: "client"; id: string } | { kind: "slot"; number: number; titular: boolean } | null;

/**
 * Um lugar para cada pessoa da reserva (slots = quantas a Stays diz que são): os que já estão no cadastro, com Editar,
 * e os que a Stays não informou (ou mandou como "adult2"), com Preencher. Quem só recebeu nota da reserva aparece
 * depois, fora da contagem. A Stays nunca troca o que foi corrigido. clients null = cadastro fora do ar: só os nomes
 * que a Stays mandou, sem edição.
 */
export function ReservationClients({ reference, slots, clients, readOnly, fallback }: { reference: string; slots: number;
  clients: ReservationClientItem[] | null; readOnly: boolean; fallback: { titular: string | null; companions: string[] } }) {
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    if (!editing) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setEditing(null); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [editing]);

  if (!clients) return <div className={styles.root}>
    <p className={styles.notice}>O cadastro de clientes não está disponível agora; abaixo, os nomes que a Stays informou.</p>
    <ul className={styles.list}>
      {fallback.titular ? <li className={styles.row}><Person name={fallback.titular} role="titular"/></li> : null}
      {fallback.companions.map((name, index) => <li key={`${name}-${index}`} className={styles.row}><Person name={name} role="acompanhante"/></li>)}
    </ul>
  </div>;

  const people = clients.filter(client => client.role !== "tomador");
  const recipients = clients.filter(client => client.role === "tomador");
  const hasTitular = people.some(client => client.role === "titular");
  const empty = Math.max(slots - people.length, 0);
  const current = editing?.kind === "client" ? clients.find(client => client.id === editing.id) ?? null : null;

  return <div className={styles.root}>
    <div className={styles.summary}>
      <strong>{slots} {slots === 1 ? "pessoa" : "pessoas"} na reserva</strong>
      <span>{empty ? `${people.length} com cadastro · ${empty} a preencher` : "todas com cadastro"}</span>
    </div>
    <ol className={styles.list}>
      {people.map((client, index) => <ClientRow key={client.id} client={client} number={index + 1} readOnly={readOnly} onEdit={() => setEditing({ kind: "client", id: client.id })}/>)}
      {Array.from({ length: empty }, (_, index) => {
        const number = people.length + index + 1;
        const titular = !hasTitular && index === 0;
        return <li key={`slot-${number}`} className={styles.row} data-empty="true">
          <div className={styles.person}>
            <span className={styles.avatar} data-empty="true" aria-hidden="true">{number}</span>
            <div className={styles.text}>
              <div className={styles.nameRow}><strong>{titular ? "Titular" : `Hóspede ${number}`}</strong></div>
              <div className={styles.meta}><span>A Stays não informou quem é</span></div>
            </div>
          </div>
          {readOnly ? null : <div className={styles.rowActions}>
            <button type="button" className={styles.fill} onClick={() => setEditing({ kind: "slot", number, titular })}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Preencher
            </button>
          </div>}
        </li>;
      })}
    </ol>
    {recipients.length ? <>
      <p className={styles.label}>Também receberam nota desta reserva</p>
      <ul className={styles.list}>{recipients.map(client => <ClientRow key={client.id} client={client} readOnly={readOnly} onEdit={() => setEditing({ kind: "client", id: client.id })}/>)}</ul>
    </> : null}
    <p className={styles.foot}>Corrigir aqui vale para o cadastro do cliente e para as próximas notas. A Stays nunca troca o que foi corrigido.</p>

    {/* Dentro de #gestao-root, e não no body: as cores do tema do site (data-tema) só valem dentro dele. */}
    {editing && (current || editing.kind === "slot") && typeof document !== "undefined" ? createPortal(<div className={`${formStyles.dialogBack} ${styles.vars}`} role="presentation"
      onClick={event => { if (event.target === event.currentTarget) setEditing(null); }}>
      <div className={formStyles.dialogBox} role="dialog" aria-modal="true" aria-label={current ? `Cadastro de ${current.name}` : "Pessoa da reserva"}>
        {current ? <ClientForm key={current.id} client={current} onCancel={() => setEditing(null)} onSaved={() => setEditing(null)}/>
          : editing.kind === "slot" ? <ClientForm key={`slot-${editing.number}`} client={null}
            reservation={{ reference, title: editing.titular ? "Titular da reserva" : `Hóspede ${editing.number}` }}
            onCancel={() => setEditing(null)} onSaved={() => setEditing(null)}/> : null}
      </div>
    </div>, document.getElementById("gestao-root") ?? document.body) : null}
  </div>;
}

function ClientRow({ client, number, readOnly, onEdit }: { client: ReservationClientItem; number?: number; readOnly: boolean; onEdit: () => void }) {
  const documentLabel = clientDocumentLabel(client);
  const contact = [client.phone ? maskPhone(client.phone) : null, client.email].filter(Boolean).join(" · ");
  return <li className={styles.row}>
    <Person name={client.name} role={client.role} number={number} detail={<>
      <span data-missing={documentLabel === "Sem documento" || undefined}>{documentLabel}</span>
      {contact ? <span>{contact}</span> : null}
    </>}/>
    <div className={styles.rowActions}>
      {readOnly ? null : <button type="button" className={styles.edit} onClick={onEdit} aria-label={`Editar o cadastro de ${client.name}`}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>Editar
      </button>}
      <Link className={styles.open} href={gestaoPath(`/clientes/${client.id}`)}>Ver cadastro</Link>
    </div>
  </li>;
}

function Person({ name, role, number, detail }: { name: string; role: ClientRole; number?: number; detail?: React.ReactNode }) {
  return <div className={styles.person}>
    <span className={styles.avatar} data-role={role} aria-hidden="true">{clientInitials(name)}</span>
    <div className={styles.text}>
      <div className={styles.nameRow}>
        {number ? <span className={styles.number}>{number}</span> : null}
        <strong>{name}</strong><span className={styles.role} data-role={role}>{CLIENT_ROLE_LABELS[role]}</span>
      </div>
      {detail ? <div className={styles.meta}>{detail}</div> : null}
    </div>
  </div>;
}
