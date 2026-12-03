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

/**
 * Titular, acompanhantes e quem recebeu nota desta reserva, com o cadastro corrigível ali mesmo (diálogo com o
 * formulário do cliente). A Stays nunca troca o que foi corrigido. fallback = os nomes que a Stays mandou, quando o
 * cadastro ainda não pôde ser lido (banco sem o 07 ou fora do ar): só leitura.
 */
export function ReservationClients({ clients, readOnly, fallback }: { clients: ReservationClientItem[] | null; readOnly: boolean;
  fallback: { titular: string | null; companions: string[] } }) {
  const [editing, setEditing] = useState<string | null>(null);
  const current = clients?.find(client => client.id === editing) ?? null;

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

  return <div className={styles.root}>
    {clients.length ? <ul className={styles.list}>{clients.map(client => {
      const documentLabel = clientDocumentLabel(client);
      const contact = [client.phone ? maskPhone(client.phone) : null, client.email].filter(Boolean).join(" · ");
      return <li key={client.id} className={styles.row}>
        <Person name={client.name} role={client.role} detail={<>
          <span data-missing={documentLabel === "Sem documento" || undefined}>{documentLabel}</span>
          {contact ? <span>{contact}</span> : null}
        </>}/>
        <div className={styles.rowActions}>
          {readOnly ? null : <button type="button" className={styles.edit} onClick={() => setEditing(client.id)} aria-label={`Editar o cadastro de ${client.name}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>Editar
          </button>}
          <Link className={styles.open} href={gestaoPath(`/clientes/${client.id}`)}>Ver cadastro</Link>
        </div>
      </li>;
    })}</ul> : <p className={styles.empty}>Nenhum hóspede com nome informado nesta reserva. Os acompanhantes que a Stays manda sem nome (como “adult1”) não entram no cadastro.</p>}
    <p className={styles.foot}>Corrigir aqui vale para o cadastro do cliente e para as próximas notas. A Stays nunca troca o que foi corrigido.</p>

    {current && typeof document !== "undefined" ? createPortal(<div className={`${formStyles.dialogBack} ${styles.vars}`} role="presentation"
      onClick={event => { if (event.target === event.currentTarget) setEditing(null); }}>
      <div className={formStyles.dialogBox} role="dialog" aria-modal="true" aria-label={`Cadastro de ${current.name}`}>
        <ClientForm key={current.id} client={current} onCancel={() => setEditing(null)} onSaved={() => setEditing(null)}/>
      </div>
    </div>, document.body) : null}
  </div>;
}

function Person({ name, role, detail }: { name: string; role: ClientRole; detail?: React.ReactNode }) {
  return <div className={styles.person}>
    <span className={styles.avatar} data-role={role} aria-hidden="true">{clientInitials(name)}</span>
    <div className={styles.text}>
      <div className={styles.nameRow}><strong>{name}</strong><span className={styles.role} data-role={role}>{CLIENT_ROLE_LABELS[role]}</span></div>
      {detail ? <div className={styles.meta}>{detail}</div> : null}
    </div>
  </div>;
}
