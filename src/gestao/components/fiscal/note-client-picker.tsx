"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CLIENTS_PENDING_MESSAGE, CLIENT_SEARCH_INCOMPLETE, type ClientContact, type ClientListItem } from "@/gestao/lib/clients/clients";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import { activePickedClient, canRegisterClient, clientOptionLabel, type ClientsTransport, type PickedClient } from "./note-client";
import type { IdentityCheck, NoteIdentity } from "./note-recipient";

const SEARCH_DELAY_MS = 350;

/**
 * "Cliente cadastrado" na confirmação de emissão: escolher um cliente (os da reserva aparecem primeiro; a busca acha
 * pelo nome ou pelos números do CPF/CNPJ) preenche os campos de quem recebe a nota; "Cadastrar cliente com estes
 * dados" cria um cliente básico com o que está nos campos. Banco sem o cadastro: só a frase de aviso, e a emissão
 * segue igual. Nada aqui impede a emissão.
 */
export function NoteClientPicker({ reference, identity, check, busy, transport, picked, onPick, onRegistered }: {
  reference: string; identity: NoteIdentity; check: IdentityCheck; busy: boolean; transport: ClientsTransport;
  picked: PickedClient | null;
  /** Escolheu um cliente: a tela preenche os campos com ele. */ onPick: (client: ClientContact) => void;
  /** Cadastrou um cliente com o que está nos campos (ou o documento já era de um cliente). */ onRegistered: (client: PickedClient) => void;
}) {
  const fieldId = useId();
  const [search, setSearch] = useState("");
  const [clients, setClients] = useState<ClientListItem[]>([]);
  const [incomplete, setIncomplete] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "pending" | "failed">("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const latest = useRef(0);
  const active = activePickedClient(identity, picked);

  // Sem busca: os clientes desta reserva. Com busca: espera a pessoa parar de digitar e cancela a anterior.
  useEffect(() => {
    const ticket = latest.current += 1;
    const controller = new AbortController();
    const typed = search.trim();
    const timer = setTimeout(() => {
      transport.search(typed ? { search: typed } : { reference }, controller.signal).then(result => {
        if (controller.signal.aborted || ticket !== latest.current) return;
        if (result.ok) { setClients(result.value.clients); setIncomplete(result.value.incomplete === true); setStatus("ready"); setMessage(null); }
        else { setClients([]); setStatus(result.pending ? "pending" : "failed"); setMessage(result.message); }
      });
    }, typed ? SEARCH_DELAY_MS : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, reference, transport]);

  // A lista só traz o documento em parte: os dados inteiros vêm só do cliente escolhido.
  async function pick(id: string) {
    if (picking) return;
    setPicking(id); setMessage(null);
    const result = await transport.pick(id);
    setPicking(null);
    if (!result.ok) { setMessage(result.message); return; }
    onPick(result.value); setSaved(null);
  }

  async function register() {
    if (!check.ok || !check.document || saving) return;
    setSaving(true); setSaved(null); setMessage(null);
    const result = await transport.save({ name: check.name ?? "", document: check.document, phone: check.phone ?? "", email: check.email ?? "" });
    setSaving(false);
    if (!result.ok) { setMessage(result.message); if (result.pending) setStatus("pending"); return; }
    onRegistered({ id: result.value.id, name: check.name ?? "", document: check.document });
    setSaved(result.value.existing ? "Este CPF/CNPJ já estava cadastrado: a nota fica com esse cliente." : "Cliente cadastrado. A nota fica com ele.");
  }

  if (status === "pending") return <div className={styles.recipientBox} role="group" aria-labelledby={`${fieldId}-title`}>
    <p id={`${fieldId}-title`} className={styles.recipientTitle}>Cliente cadastrado</p>
    <p className={styles.hint} role="note">{CLIENTS_PENDING_MESSAGE} A nota sai normalmente.</p>
  </div>;

  return <div className={styles.recipientBox} role="group" aria-labelledby={`${fieldId}-title`}>
    <p id={`${fieldId}-title`} className={styles.recipientTitle}>Cliente cadastrado</p>
    {active ? <p className={styles.hint} role="status">A nota fica no cadastro de <strong>{active.name}</strong>.</p>
      : <p className={styles.hint}>Escolha um cliente já cadastrado para preencher os campos abaixo, ou cadastre com os dados que você digitar.</p>}
    <details className={styles.optional}>
      <summary>Escolher cliente cadastrado</summary>
      <div className={styles.field}>
        <label htmlFor={`${fieldId}-search`}>Buscar pelo nome ou CPF/CNPJ completo</label>
        <input id={`${fieldId}-search`} autoComplete="off" maxLength={80} disabled={busy} value={search} placeholder="Em branco: clientes desta reserva"
          onChange={event => { setSearch(event.target.value); setStatus("loading"); }}/>
      </div>
      {status === "loading" ? <p className={styles.hint} role="status">Buscando clientes…</p> : null}
      {status === "failed" && message ? <p className={styles.inlineWarn} role="status">{message}</p> : null}
      {status === "ready" && !clients.length ? <p className={styles.hint}>{incomplete ? CLIENT_SEARCH_INCOMPLETE
        : search.trim() ? "Nenhum cliente encontrado." : "Nenhum cliente cadastrado nesta reserva ainda."}</p> : null}
      {clients.length ? <ul className={styles.choices} aria-label="Clientes">{clients.map(client => <li key={client.id}>
        <button type="button" className={styles.secondary} disabled={busy || !!picking} aria-pressed={active?.id === client.id}
          onClick={() => void pick(client.id)}>{picking === client.id ? "Abrindo…" : clientOptionLabel(client)}</button>
      </li>)}</ul> : null}
    </details>
    {!active ? <button type="button" className={styles.ghost} disabled={busy || saving || !canRegisterClient(check)} onClick={() => void register()}>
      {saving ? "Cadastrando…" : "Cadastrar cliente com estes dados"}</button> : null}
    {saved ? <p className={styles.hint} role="status">{saved}</p> : null}
    {status !== "failed" && message ? <p className={styles.inlineWarn} role="status">{message}</p> : null}
  </div>;
}
