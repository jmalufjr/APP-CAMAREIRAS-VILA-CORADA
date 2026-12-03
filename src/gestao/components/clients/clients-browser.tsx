"use client";

import Link from "next/link";
import { useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import { CLIENT_SEARCH_INCOMPLETE, CLIENT_SOURCE_LABELS, type ClientListItem } from "@/gestao/lib/clients/clients";
import { ClientForm } from "./client-form";
import { searchClients } from "./clients-client";
import styles from "./clients.module.css";

/**
 * Lista de clientes com busca (nome, ou CPF/CNPJ/telefone completo) e o cadastro de um cliente novo. A busca vai no
 * corpo do pedido, nunca no endereço. Na lista, documento e telefone chegam e aparecem só em parte.
 */
export function ClientsBrowser({ initial, truncated, readOnly }: { initial: ClientListItem[]; truncated: boolean; readOnly: boolean }) {
  const [search, setSearch] = useState("");
  const [clients, setClients] = useState(initial);
  const [more, setMore] = useState(truncated);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (loading) return;
    const typed = search.trim();
    if (!typed) { setClients(initial); setMore(truncated); setSearched(false); setMessage(null); return; }
    setLoading(true); setMessage(null);
    const result = await searchClients({ search: typed });
    setLoading(false);
    if (!result.ok) { setMessage(result.message); return; }
    if (result.value.incomplete) { setMessage(CLIENT_SEARCH_INCOMPLETE); return; }
    setClients(result.value.clients); setMore(result.value.truncated); setSearched(true);
  }

  return <>
    <section className={styles.card} aria-label="Buscar clientes">
      <form className={styles.toolbar} onSubmit={event => void submit(event)}>
        <div className={styles.field}>
          <label htmlFor="clientes-busca">Buscar pelo nome, ou pelo CPF/CNPJ ou telefone completo</label>
          <input id="clientes-busca" autoComplete="off" maxLength={80} value={search} onChange={event => setSearch(event.target.value)}/>
        </div>
        <button type="submit" className={styles.button} disabled={loading}>{loading ? "Buscando…" : "Buscar"}</button>
        {searched ? <button type="button" className={styles.secondary} onClick={() => { setSearch(""); setClients(initial); setMore(truncated); setSearched(false); }}>Limpar</button> : null}
        {!readOnly ? <button type="button" className={styles.secondary} aria-expanded={creating} onClick={() => setCreating(open => !open)}>
          {creating ? "Fechar cadastro" : "Novo cliente"}</button> : null}
      </form>
      {message ? <p className={styles.error} role="alert">{message}</p> : null}
    </section>
    {creating ? <ClientForm client={null}/> : null}
    <section className={styles.card} aria-label="Clientes">
      <h2>{searched ? "Resultado da busca" : "Clientes mais recentes"}</h2>
      {clients.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Nome</th><th>Documento</th><th>Telefone</th><th>Origem</th></tr></thead>
        <tbody>{clients.map(client => <tr key={client.id}>
          <td><Link href={gestaoPath(`/clientes/${client.id}`)}>{client.name}</Link></td>
          <td>{client.documentLabel}</td>
          <td>{client.phoneLabel ?? "—"}</td>
          <td><span className={styles.tag}>{CLIENT_SOURCE_LABELS[client.source]}</span></td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>{searched ? "Nenhum cliente encontrado." : "Nenhum cliente cadastrado ainda. Os clientes entram sozinhos ao abrir uma reserva e ao emitir uma nota."}</p>}
      {more ? <p className={styles.hint}>Há mais clientes: use a busca para achar um cliente específico.</p> : null}
    </section>
  </>;
}
