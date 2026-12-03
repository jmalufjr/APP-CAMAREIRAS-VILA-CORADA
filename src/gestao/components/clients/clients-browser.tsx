"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import { CLIENT_SEARCH_INCOMPLETE, clientInitials, type ClientListItem } from "@/gestao/lib/clients/clients";
import { ClientForm } from "./client-form";
import { ClientImport } from "./client-import";
import { searchClients } from "./clients-client";
import styles from "./clients.module.css";

const SEARCH_DELAY_MS = 300;
const day = (value: string | null | undefined) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, date] = value.split("-");
  return `${date}/${month}/${year}`;
};

function SearchIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>;
}
function PlusIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>;
}
function ImportIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14"/></svg>;
}

type Search = { state: "idle" } | { state: "loading" } | { state: "ready"; clients: ClientListItem[]; more: boolean } | { state: "message"; text: string };

/**
 * Tela de clientes: a lista (os mais recentes, ou o resultado da busca enquanto a pessoa digita), o cadastro de um
 * cliente novo e a importação dos clientes que já existem. A busca vai no corpo do pedido, nunca no endereço; na
 * lista, documento e telefone chegam e aparecem só em parte.
 */
export type ClientsStats = { clients: number; withDocument: number; withReservations: number; notes: number } | null;
const number = new Intl.NumberFormat("pt-BR");

export function ClientsBrowser({ initial, truncated, readOnly, stats }: { initial: ClientListItem[]; truncated: boolean; readOnly: boolean;
  /** Os números do topo (null = não deu para contar agora). */ stats: ClientsStats }) {
  const empty = stats ? stats.clients === 0 : initial.length === 0;
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<Search>({ state: "idle" });
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(empty && !readOnly);
  const latest = useRef(0);

  useEffect(() => {
    const typed = search.trim();
    if (!typed) return;
    const ticket = latest.current += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchClients({ search: typed }, controller.signal).then(answer => {
        if (controller.signal.aborted || ticket !== latest.current) return;
        if (!answer.ok) setResult({ state: "message", text: answer.message });
        else if (answer.value.incomplete) setResult({ state: "message", text: CLIENT_SEARCH_INCOMPLETE });
        else setResult({ state: "ready", clients: answer.value.clients, more: answer.value.truncated });
      });
    }, SEARCH_DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search]);

  useEffect(() => {
    if (!creating) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setCreating(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [creating]);

  const searching = search.trim().length > 0;
  const clients = searching ? (result.state === "ready" ? result.clients : []) : initial;
  const more = searching ? result.state === "ready" && result.more : truncated;

  return <>
    <header className={styles.hero}>
      <div>
        <span>Hospedagem</span>
        <h1>Clientes</h1>
        <p>Titulares e acompanhantes das reservas, e quem recebeu as notas fiscais.</p>
      </div>
      {!readOnly ? <div className={styles.heroActions}>
        <button type="button" className={styles.secondary} aria-expanded={importing} onClick={() => setImporting(open => !open)}><ImportIcon/>Importar clientes</button>
        <button type="button" className={styles.button} onClick={() => setCreating(true)}><PlusIcon/>Novo cliente</button>
      </div> : null}
    </header>

    {stats ? <ul className={styles.stats} aria-label="Resumo do cadastro">
      <li className={styles.stat}><span>Clientes</span><strong>{number.format(stats.clients)}</strong><small>no cadastro</small></li>
      <li className={styles.stat}><span>Com documento</span><strong>{number.format(stats.withDocument)}</strong>
        <small>{stats.clients ? `${Math.round((stats.withDocument / stats.clients) * 100)}% com CPF, CNPJ ou passaporte` : "CPF, CNPJ ou passaporte"}</small></li>
      <li className={styles.stat}><span>Reservas</span><strong>{number.format(stats.withReservations)}</strong><small>com titular no cadastro</small></li>
      <li className={styles.stat}><span>Notas fiscais</span><strong>{number.format(stats.notes)}</strong><small>ligadas a um cliente</small></li>
    </ul> : null}

    {!readOnly ? <ClientImport open={importing} onClose={() => setImporting(false)}/> : null}

    <section className={styles.card} aria-label="Clientes">
      <div className={styles.toolbar}>
        <div className={styles.searchBar}>
          <SearchIcon/>
          <input type="search" aria-label="Buscar clientes" autoComplete="off" maxLength={80} value={search} placeholder="Buscar pelo nome, ou CPF/CNPJ ou telefone completo"
            onChange={event => { setSearch(event.target.value); setResult(event.target.value.trim() ? { state: "loading" } : { state: "idle" }); }}/>
        </div>
        <span className={styles.count} aria-live="polite">
          {searching ? result.state === "loading" ? "Buscando…" : result.state === "ready" ? `${clients.length}${more ? "+" : ""} encontrados` : ""
            : initial.length ? "Atualizados recentemente" : ""}
        </span>
      </div>

      {result.state === "message" && searching ? <p className={styles.error} role="alert">{result.text}</p> : null}

      {clients.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr>
          <th>Cliente</th><th>Documento</th><th className={styles.hideSm}>Telefone</th><th className={styles.hideSm}>Última estadia</th>
          <th className={styles.num}>Reservas</th><th className={styles.num}>Notas</th><th aria-label="Abrir"/>
        </tr></thead>
        <tbody>{clients.map(client => {
          const href = gestaoPath(`/clientes/${client.id}`);
          return <tr key={client.id} onClick={event => { if (!(event.target as HTMLElement).closest("a")) router.push(href); }} style={{ cursor: "pointer" }}>
            <td><div className={styles.who}>
              <span className={styles.avatar} aria-hidden="true">{clientInitials(client.name)}</span>
              <div><Link href={href}>{client.name}</Link><small>{client.source === "manual" ? "Cadastrado à mão" : "Da Stays"}</small></div>
            </div></td>
            <td>{client.documentLabel === "Sem documento" ? <span className={styles.pill} data-tone="muted">Sem documento</span> : client.documentLabel}</td>
            <td className={`${styles.hideSm} ${client.phoneLabel ? "" : styles.muted}`}>{client.phoneLabel ?? "—"}</td>
            <td className={`${styles.hideSm} ${client.lastStay ? "" : styles.muted}`}>{day(client.lastStay) ?? "—"}</td>
            <td className={styles.num}><span className={styles.badge} data-zero={!client.reservations}>{client.reservations ?? "—"}</span></td>
            <td className={styles.num}><span className={styles.badge} data-zero={!client.notes}>{client.notes ?? "—"}</span></td>
            <td className={styles.chev} aria-hidden="true">›</td>
          </tr>;
        })}</tbody>
      </table></div>
        : searching && result.state === "loading" ? <table className={styles.table}><tbody>{[0, 1, 2].map(row => <tr key={row} className={styles.skeletonRow}>
          <td><span style={{ width: "60%" }}/></td><td><span/></td><td><span/></td></tr>)}</tbody></table>
          : searching ? result.state === "ready" ? <div className={styles.empty}><strong>Nenhum cliente encontrado</strong>
            <p>Confira o nome ou digite o CPF/CNPJ ou o telefone completos.</p></div> : null
            : <div className={styles.empty}>
              <strong>Nenhum cliente no cadastro ainda</strong>
              <p>Importe os titulares e acompanhantes das reservas e quem recebeu as notas já emitidas. Daqui para frente, os clientes também entram sozinhos ao abrir uma reserva e ao emitir uma nota.</p>
              {!readOnly && !importing ? <button type="button" className={styles.button} onClick={() => setImporting(true)}><ImportIcon/>Importar clientes</button> : null}
            </div>}
      {more ? <p className={styles.hint}>{searching ? "Há mais resultados: refine a busca." : "Mostrando os 50 atualizados mais recentemente. Use a busca para achar qualquer cliente."}</p> : null}
    </section>

    {creating ? <div className={styles.dialogBack} role="presentation" onClick={event => { if (event.target === event.currentTarget) setCreating(false); }}>
      <div className={styles.dialogBox} role="dialog" aria-modal="true" aria-label="Novo cliente">
        <ClientForm client={null} onCancel={() => setCreating(false)}/>
      </div>
    </div> : null}
  </>;
}
