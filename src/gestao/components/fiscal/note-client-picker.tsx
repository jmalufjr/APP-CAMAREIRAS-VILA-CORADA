"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CLIENTS_PENDING_MESSAGE, CLIENT_ROLE_LABELS, CLIENT_SEARCH_INCOMPLETE, clientInitials, type ClientContact, type ClientListItem,
} from "@/gestao/lib/clients/clients";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import picker from "./note-client-picker.module.css";
import { activePickedClient, clientOptionLabel, pickedDocumentLabel, type ClientsTransport, type PickedClient } from "./note-client";
import type { NoteIdentity } from "./note-recipient";

const SEARCH_DELAY_MS = 300;

type Load<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "failed"; message: string };

function SearchIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>;
}
function CheckIcon() {
  return <span className={picker.check} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></span>;
}

/**
 * "Cliente da nota" na confirmação de emissão. Os hóspedes da reserva aparecem como cartões (um clique escolhe); a
 * busca acha qualquer outro cliente pelo nome ou pelo CPF/CNPJ completo. Escolher preenche "Quem recebe a nota" com o
 * cadastro; o cliente escolhido fica num cartão com "Trocar". Sem escolha, a nota vai para o cadastro de quem tiver o
 * CPF/CNPJ dos campos (criado depois da emissão, se ainda não existir). Banco sem o cadastro: só o aviso, e a emissão
 * segue igual. Nada aqui impede a emissão.
 */
export function NoteClientPicker({ reference, identity, busy, transport, picked, onPick, onClear }: {
  reference: string; identity: NoteIdentity; busy: boolean; transport: ClientsTransport; picked: PickedClient | null;
  /** Escolheu um cliente: a tela preenche os campos com ele. */ onPick: (client: ClientContact) => void;
  /** "Trocar": volta a mostrar as opções (os campos ficam como estão). */ onClear: () => void;
}) {
  const fieldId = useId();
  const [guests, setGuests] = useState<Load<ClientListItem[]>>({ status: "loading" });
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Load<{ clients: ClientListItem[]; incomplete: boolean }> | null>(null);
  const [pending, setPending] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const latest = useRef(0);
  const active = activePickedClient(identity, picked);

  // Os clientes desta reserva (titular primeiro), uma vez.
  useEffect(() => {
    const controller = new AbortController();
    transport.search({ reference }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.ok) setGuests({ status: "ready", value: result.value.clients });
      else if (result.pending) setPending(true);
      else setGuests({ status: "failed", message: result.message });
    });
    return () => controller.abort();
  }, [reference, transport]);

  // Busca: espera a pessoa parar de digitar e descarta a resposta de uma busca antiga.
  useEffect(() => {
    const typed = search.trim();
    if (!typed) return;
    const ticket = latest.current += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      transport.search({ search: typed }, controller.signal).then(result => {
        if (controller.signal.aborted || ticket !== latest.current) return;
        if (result.ok) setFound({ status: "ready", value: { clients: result.value.clients, incomplete: result.value.incomplete === true } });
        else if (result.pending) setPending(true);
        else setFound({ status: "failed", message: result.message });
      });
    }, SEARCH_DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, transport]);

  // A lista só traz o documento em parte: os dados inteiros vêm só do cliente escolhido.
  async function pick(id: string) {
    if (picking || busy) return;
    setPicking(id); setMessage(null);
    const result = await transport.pick(id);
    setPicking(null);
    if (!result.ok) { setMessage(result.message); return; }
    onPick(result.value); setSearch(""); setFound(null);
  }

  const header = <div className={picker.head}>
    <div>
      <p id={`${fieldId}-title`} className={picker.title}>Cliente da nota</p>
      <p className={picker.sub}>{active ? "Os dados abaixo vieram do cadastro deste cliente. Ajuste o que precisar para a nota."
        : "Escolha quem recebe a nota: os campos abaixo são preenchidos com o cadastro."}</p>
    </div>
  </div>;

  if (pending) return <section className={picker.box} aria-labelledby={`${fieldId}-title`}>
    {header}
    <p className={styles.hint} role="note">{CLIENTS_PENDING_MESSAGE} A nota sai normalmente.</p>
  </section>;

  if (active) return <section className={picker.box} aria-labelledby={`${fieldId}-title`}>
    {header}
    <div className={picker.selected} role="status">
      <span className={picker.avatar} data-size="lg" aria-hidden="true">{clientInitials(active.name)}</span>
      <div className={picker.selectedText}>
        <strong>{active.name}</strong>
        <span><CheckIcon/>{active.document ? `Cliente escolhido · ${pickedDocumentLabel(active)}` : "Cliente escolhido"}</span>
      </div>
      <button type="button" className={`${styles.ghost} ${picker.change}`} disabled={busy} onClick={onClear}>Trocar</button>
    </div>
  </section>;

  const typed = search.trim();
  const people = guests.status === "ready" ? guests.value : [];
  const option = (client: ClientListItem, variant: "person" | "result") => {
    const loading = picking === client.id;
    const meta = loading ? "Abrindo o cadastro…" : [client.documentLabel, client.phoneLabel].filter(Boolean).join(" · ");
    return <button type="button" className={picker[variant]} disabled={busy || !!picking} aria-busy={loading || undefined}
      aria-label={`Escolher ${clientOptionLabel(client)}`} onClick={() => void pick(client.id)}>
      <span className={picker.avatar} aria-hidden="true">{clientInitials(client.name)}</span>
      <span className={picker.personText}>
        <span className={picker.nameRow}><strong>{client.name}</strong>
          {client.role ? <span className={picker.role} data-role={client.role}>{CLIENT_ROLE_LABELS[client.role]}</span> : null}</span>
        <span className={picker.meta}>{meta}</span>
      </span>
    </button>;
  };

  return <section className={picker.box} aria-labelledby={`${fieldId}-title`}>
    {header}
    <div>
      <p className={picker.label}>Nesta reserva</p>
      {guests.status === "loading" ? <div className={picker.skeleton} aria-label="Carregando os hóspedes da reserva"><span/><span/></div>
        : guests.status === "failed" ? <p className={picker.warn} role="status">{guests.message}</p>
          : people.length ? <ul className={picker.people} aria-label="Hóspedes desta reserva">{people.map(client => <li key={client.id}>{option(client, "person")}</li>)}</ul>
            : <p className={picker.status}>Nenhum hóspede desta reserva no cadastro ainda. Busque abaixo ou preencha os campos.</p>}
    </div>
    <div className={picker.search}>
      <label className={picker.label} htmlFor={`${fieldId}-search`}>Outro cliente</label>
      <div className={picker.searchField}>
        <SearchIcon/>
        <input id={`${fieldId}-search`} type="search" autoComplete="off" maxLength={80} disabled={busy} value={search}
          placeholder="Nome, ou CPF/CNPJ completo" aria-controls={`${fieldId}-results`}
          onChange={event => { setSearch(event.target.value); setFound(event.target.value.trim() ? { status: "loading" } : null); }}/>
      </div>
      {typed && found ? <div id={`${fieldId}-results`} aria-live="polite">
        {found.status === "loading" ? <p className={picker.status} role="status">Buscando…</p>
          : found.status === "failed" ? <p className={picker.warn} role="status">{found.message}</p>
            : found.value.clients.length ? <ul className={picker.results} aria-label="Clientes encontrados">{found.value.clients.map(client =>
              <li key={client.id}>{option(client, "result")}</li>)}</ul>
              : <p className={picker.status}>{found.value.incomplete ? CLIENT_SEARCH_INCOMPLETE : "Nenhum cliente encontrado. Preencha os campos abaixo: o cadastro é criado com a nota."}</p>}
      </div> : null}
    </div>
    {message ? <p className={picker.warn} role="alert">{message}</p> : null}
    <p className={picker.foot}>Sem escolher ninguém, a nota fica no cadastro de quem tiver o CPF/CNPJ informado abaixo. Se ainda não houver cadastro, ele é criado quando a nota sai.</p>
  </section>;
}
