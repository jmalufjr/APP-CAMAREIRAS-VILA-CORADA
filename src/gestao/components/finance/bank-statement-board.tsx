"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { BankAccountChoice, BankEntry, BankImport, BankSummary, ReceiptCandidate } from "@/gestao/lib/finance/bank-statements.server";
import { BANK_FILTERS, BANK_FILTER_LABELS, BANK_SITUATION_LABELS, bankSituation, type BankFilter } from "@/gestao/lib/finance/bank-entry-situation";
import styles from "./bank-statement-board.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const date = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const dateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" }).format(new Date(value));
type Filter = BankFilter;
const monthName = (value: string) => new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-15T12:00:00Z`));
type Listing = { entries: BankEntry[]; count: number; page: number };
type CandidateListing = { candidates: ReceiptCandidate[]; count: number; page: number };
type Preview = { total: number; newRows: number; duplicates: number; alreadyImported: boolean;
  format: "ofx" | "xlsx"; periodFrom: string; periodTo: string; verifiedAccount: boolean;
  unidentifiedRows: number; overlapsExistingPeriod: boolean };

export function BankStatementBoard({ accounts, readOnly = false }: { accounts: BankAccountChoice[]; readOnly?: boolean }) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [imports, setImports] = useState<BankImport[]>([]);
  const [importsError, setImportsError] = useState(false);
  const [filter, setFilter] = useState<Filter>("credits");
  const [month, setMonth] = useState("");
  const [summary, setSummary] = useState<BankSummary | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [listing, setListing] = useState<Listing | null>(null);
  const [listingError, setListingError] = useState(false);
  const [selected, setSelected] = useState<BankEntry | null>(null);
  const [candidateListing, setCandidateListing] = useState<CandidateListing | null>(null);
  const [candidateError, setCandidateError] = useState(false);
  const [chosen, setChosen] = useState<ReceiptCandidate[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [nearby, setNearby] = useState(false);
  const [candidatePage, setCandidatePage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(accounts[0]));
  const [candidateLoading, setCandidateLoading] = useState(Boolean(accounts[0]));
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const activeAccount = accounts.find(account => account.id === accountId);
  const selectedPostedOn = selected?.postedOn ?? null;
  const needsReview = !!preview && preview.unidentifiedRows > 0 && preview.overlapsExistingPeriod;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ accountId, status: filter, page: String(page) });
    if (month) params.set("month", month);
    fetch(gestaoPath(`/api/financeiro/extratos?${params}`), { cache: "no-store", signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error); setListing(body); setListingError(false); })
      .catch(() => { if (!controller.signal.aborted) setListingError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [accountId, filter, page, month, revision]);
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ view: "summary", accountId });
    if (month) params.set("month", month);
    fetch(gestaoPath(`/api/financeiro/extratos?${params}`), { cache: "no-store", signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error); setSummary(body); })
      .catch(() => { if (!controller.signal.aborted) setSummary(null); });
    return () => controller.abort();
  }, [accountId, month, revision]);
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ view: "candidates", accountId, page: String(candidatePage),
      mode: nearby && selectedPostedOn ? "nearby" : "all" });
    if (nearby && selectedPostedOn) params.set("postedOn", selectedPostedOn);
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (openOnly) params.set("open", "1");
    fetch(gestaoPath(`/api/financeiro/extratos?${params}`), { cache: "no-store", signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error); setCandidateListing(body); setCandidateError(false); })
      .catch(() => { if (!controller.signal.aborted) setCandidateError(true); })
      .finally(() => { if (!controller.signal.aborted) setCandidateLoading(false); });
    return () => controller.abort();
  }, [accountId, selectedPostedOn, nearby, candidatePage, debouncedSearch, openOnly, revision]);
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    fetch(gestaoPath(`/api/financeiro/extratos?view=imports&accountId=${encodeURIComponent(accountId)}`),
      { cache: "no-store", signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error); setImports(body.imports); setImportsError(false); })
      .catch(() => { if (!controller.signal.aborted) setImportsError(true); });
    return () => controller.abort();
  }, [accountId, revision]);

  const selectedSum = useMemo(() => chosen.reduce((sum, item) => sum + item.amountCents, 0), [chosen]);
  const difference = selected ? selected.amountCents - selectedSum : 0;
  function chooseAccount(id: string) {
    setAccountId(id); setFile(null); setPreview(null); setAcknowledged(false); setImports([]); setImportsError(false);
    setPage(1); setSelected(null); setListing(null); setListingError(false); setLoading(true);
    setCandidatePage(1); setCandidateListing(null); setCandidateError(false); setCandidateLoading(true);
    setChosen([]); setSearch(""); setNearby(false); setError(""); setNotice(""); setMonth(""); setSummary(null);
  }
  function chooseFilter(value: Filter) {
    setFilter(value); setPage(1); setSelected(null); setChosen([]); setListing(null); setLoading(true);
  }
  function chooseMonth(value: string) {
    setMonth(value); setPage(1); setSelected(null); setChosen([]); setListing(null); setLoading(true);
  }
  const filterCount = (value: Filter) => !summary ? null : value === "credits" ? summary.credit.count : value === "internal" ? summary.internal.count
    : value === "matched" ? summary.matched.count : value === "debits" ? summary.debit.count
    : summary.credit.count + summary.internal.count + summary.matched.count + summary.debit.count;
  function openEntry(entry: BankEntry) {
    const nextNearby = !entry.matchedAt && entry.amountCents > 0;
    if (selectedPostedOn !== entry.postedOn || nearby !== nextNearby || search || candidatePage !== 1) {
      setCandidateListing(null); setCandidateLoading(true); setCandidateError(false);
    }
    setSelected(entry); setChosen([]); setNearby(nextNearby);
    setCandidatePage(1); setSearch(""); setError("");
  }
  async function sendFile(intent: "preview" | "import") {
    if (!file || !accountId || readOnly) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const form = new FormData(); form.set("accountId", accountId); form.set("file", file); form.set("intent", intent);
      const response = await fetch(gestaoPath("/api/financeiro/extratos"), { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Não foi possível analisar o extrato.");
      if (intent === "preview") { setPreview(body); setAcknowledged(false); }
      else {
        setNotice(body.alreadyImported ? "Este arquivo já havia sido importado; nenhum movimento foi duplicado."
          : `${body.inserted} novo${body.inserted === 1 ? "" : "s"} movimento${body.inserted === 1 ? "" : "s"}; ${body.duplicates} repetido${body.duplicates === 1 ? "" : "s"} ignorado${body.duplicates === 1 ? "" : "s"}.`);
        setFile(null); setPreview(null); setAcknowledged(false); setPage(1); setLoading(true); setRevision(value => value + 1);
        const input = document.getElementById("bank-statement-file") as HTMLInputElement | null;
        if (input) input.value = "";
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível processar o extrato."); }
    finally { setBusy(false); }
  }
  async function changeMatch(action: "match" | "unmatch", entry: BankEntry) {
    if (readOnly) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(gestaoPath(`/api/financeiro/extratos/${entry.id}/match`), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, action, receiptIds: action === "match" ? chosen.map(item => item.id) : undefined }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Não foi possível alterar a conciliação.");
      setNotice(action === "match" ? "Crédito conciliado com as entradas selecionadas." : "Conciliação desfeita; os vínculos permanecem no histórico.");
      setSelected(null); setChosen([]); setListing(null); setCandidateListing(null);
      setLoading(true); setCandidateLoading(true); setRevision(value => value + 1);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível alterar a conciliação."); }
    finally { setBusy(false); }
  }

  return <div className={styles.board}>
    <section className={styles.importPanel} aria-labelledby="statement-import-title">
      <div className={styles.importHeading}><div><span className={styles.eyebrow}>Extratos da conta</span><h2 id="statement-import-title">Importar e conferir</h2>
        <p>O arquivo é conferido antes de entrar na lista. Importar extrato não cria transações nem altera o saldo.</p></div>
        <Link href={gestaoPath("/financeiro/contas")}>Gerenciar contas ↗</Link></div>
      <div className={styles.importControls}>
        <label>Conta bancária<select value={accountId} disabled={busy} onChange={event => chooseAccount(event.target.value)}>
          {accounts.map(account => <option key={account.id} value={account.id}>{account.bankName ? `${account.bankName} · ` : ""}{account.name}</option>)}
        </select></label>
        {!readOnly ? <label>Extrato OFX ou Excel<input id="bank-statement-file" type="file" accept=".ofx,.xlsx,.excel"
          disabled={busy} onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null); setAcknowledged(false); }}/></label> : null}
        {!readOnly ? <button type="button" className={styles.primary} disabled={!file || !accountId || busy || !activeAccount?.active}
          onClick={() => sendFile("preview")}>{busy ? "Aguarde…" : "Analisar arquivo"}</button> : null}
      </div>
      {!activeAccount?.active && accountId ? <p className={styles.helper}>Esta conta está inativa; escolha uma conta ativa para importar.</p> : null}
      {preview ? <div className={styles.importPreview} role="status"><div><strong>{preview.alreadyImported ? "Arquivo já importado" : "Prévia da importação"}</strong>
        <span>{preview.format.toUpperCase()} · {date(preview.periodFrom)} a {date(preview.periodTo)} · {preview.total} movimentos</span></div>
        <div className={styles.importCounts}><span><b>{preview.newRows}</b> novos</span><span><b>{preview.duplicates}</b> repetidos</span>
          <span>{preview.verifiedAccount ? "Conta confirmada pelo OFX" : "Conta a conferir manualmente"}</span></div>
        {needsReview ? <label className={styles.reviewWarning}><input type="checkbox" checked={acknowledged}
          onChange={event => setAcknowledged(event.target.checked)}/><span>Este período já apareceu em outro arquivo e {preview.unidentifiedRows} movimento{preview.unidentifiedRows === 1 ? "" : "s"} não têm identificador bancário. Conferi a conta e vou revisar possíveis repetições por descrição.</span></label> : null}
        {!readOnly && !preview.alreadyImported && preview.newRows > 0 ? <button type="button" className={styles.primary}
          disabled={busy || (needsReview && !acknowledged)} onClick={() => sendFile("import")}>{busy ? "Importando…" : `Importar ${preview.newRows} movimento${preview.newRows === 1 ? "" : "s"} novo${preview.newRows === 1 ? "" : "s"}`}</button> : null}
        {preview.newRows === 0 ? <p className={styles.helper}>Todos os movimentos deste arquivo já constam do extrato importado.</p> : null}</div> : null}
      {imports.length ? <details className={styles.importHistory}><summary>Últimas importações · {imports.length}</summary>
        <ul>{imports.map(item => <li key={item.id}><span>{dateTime(item.importedAt)} · {item.format.toUpperCase()} · {date(item.periodFrom)} a {date(item.periodTo)}</span>
          <strong>{item.insertedRows} novos · {item.totalRows - item.insertedRows} repetidos</strong></li>)}</ul></details> : null}
      {importsError ? <p className={styles.helper} role="status">Não foi possível consultar o histórico de importações. Atualize a página para tentar novamente.</p> : null}
    </section>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {notice ? <p className={styles.success} role="status">{notice}</p> : null}
    {summary ? <section className={styles.summary} aria-label="Situação da conciliação">
      <div className={styles.summaryHead}><div><span className={styles.eyebrow}>Situação</span>
        <h2>{month ? `Conciliação de ${monthName(month)}` : "Conciliação de todo o extrato"}</h2></div>
        <label>Mês<select value={month} onChange={event => chooseMonth(event.target.value)}>
          <option value="">Todos os meses</option>
          {summary.months.map(value => <option key={value} value={value}>{monthName(value)}</option>)}
        </select></label></div>
      <div className={styles.summaryGrid}>
        <button type="button" data-tone="ok" aria-pressed={filter === "matched"} onClick={() => chooseFilter("matched")}>
          <span>Entradas conciliadas</span><b>{summary.matched.count}</b><small>{money(summary.matched.cents)}</small></button>
        <button type="button" data-tone="todo" aria-pressed={filter === "credits"} onClick={() => chooseFilter("credits")}>
          <span>Entradas a conciliar</span><b>{summary.credit.count}</b><small>{money(summary.credit.cents)} · conferir</small></button>
        <button type="button" data-tone="info" aria-pressed={filter === "internal"} onClick={() => chooseFilter("internal")}>
          <span>Não é recebimento</span><b>{summary.internal.count}</b><small>{money(summary.internal.cents)} · aplicação, devolução, estorno</small></button>
        <button type="button" data-tone="info" aria-pressed={filter === "debits"} onClick={() => chooseFilter("debits")}>
          <span>Saídas</span><b>{summary.debit.count}</b><small>{money(Math.abs(summary.debit.cents))} · aguardam a área de saídas</small></button>
        <button type="button" data-tone="todo" aria-pressed={openOnly} onClick={() => { setOpenOnly(true); setCandidatePage(1); setCandidateListing(null); setCandidateLoading(true); }}>
          <span>Entradas do sistema sem crédito no banco</span><b>{summary.receiptsWithoutBank.count}</b><small>{money(summary.receiptsWithoutBank.cents)} · dinheiro, Stays, lotes</small></button>
      </div>
      <p className={styles.helper}>Para conferir: comece por “Entradas a conciliar” (Pix e TEDs do banco sem entrada no sistema) e por “Entradas do sistema sem crédito no banco”. Aplicações, devoluções e saídas não entram na conciliação de recebimentos.</p>
    </section> : null}
    <div className={styles.workbench}>
      <section className={styles.ledgerPane} aria-labelledby="statement-title"><header className={styles.paneHeader}>
        <div><span className={styles.eyebrow}>Banco</span><h2 id="statement-title">Extrato importado</h2>
          <p>{listing ? `${listing.count} movimento${listing.count === 1 ? "" : "s"} neste filtro` : "Movimentos da conta selecionada"}</p></div>
        <div className={styles.tabs} role="group" aria-label="Filtrar movimentos do banco">
          {BANK_FILTERS.map(value => <button key={value} type="button" aria-pressed={filter === value}
            onClick={() => chooseFilter(value)}>{BANK_FILTER_LABELS[value]}{filterCount(value) !== null ? ` · ${filterCount(value)}` : ""}</button>)}
        </div></header>
        {!accountId ? <div className={styles.empty}>Cadastre uma conta bancária em <Link href={gestaoPath("/financeiro/contas")}>Contas</Link> para importar o extrato.</div>
          : listingError ? <div className={styles.empty} role="alert">Não foi possível consultar o extrato. Atualize a página para tentar novamente.</div>
          : loading && !listing ? <div className={styles.empty} role="status">Carregando movimentos…</div>
          : listing?.entries.length ? <ul className={styles.rows}>{listing.entries.map(entry => <li key={entry.id}>
            <button type="button" className={styles.entryRow} data-active={selected?.id === entry.id} onClick={() => openEntry(entry)}
              aria-pressed={selected?.id === entry.id}><span className={styles.rowDate}>{date(entry.postedOn)}<small>{entry.amountCents > 0 ? "Entrada" : "Saída"}</small></span>
              <span className={styles.rowDescription}><strong>{entry.description}</strong><small>{entry.documentNumber ? `Documento ${entry.documentNumber} · ` : ""}{BANK_SITUATION_LABELS[bankSituation(entry)]}</small></span>
              <b data-sign={entry.amountCents > 0 ? "credit" : "debit"}>{entry.amountCents > 0 ? "+" : "−"}{money(Math.abs(entry.amountCents))}</b></button>
          </li>)}</ul> : <div className={styles.empty}>{loading ? "Atualizando…" : "Nenhum movimento neste filtro. Importe outro extrato ou escolha Todos."}</div>}
        {(listing?.count ?? 0) > 50 ? <nav className={styles.pagination} aria-label="Páginas do extrato"><button type="button" disabled={page <= 1 || loading}
          onClick={() => { setPage(value => value - 1); setListing(null); setLoading(true); }}>Anterior</button><span>{page} de {Math.ceil((listing?.count ?? 0) / 50)}</span>
          <button type="button" disabled={page >= Math.ceil((listing?.count ?? 0) / 50) || loading}
            onClick={() => { setPage(value => value + 1); setListing(null); setLoading(true); }}>Próxima</button></nav> : null}
      </section>
      <section className={styles.ledgerPane} aria-labelledby="receipts-title"><header className={styles.paneHeader}>
        <div><span className={styles.eyebrow}>Vila Corada</span><h2 id="receipts-title">Entradas do sistema</h2>
          <p>{selected?.amountCents && selected.amountCents > 0 ? "Selecione as entradas que compõem o crédito do banco." : "Consulte as entradas registradas nesta conta."}</p></div>
        <Link className={styles.newReceipt} href={gestaoPath("/financeiro/transacoes")}>Abrir Transações ↗</Link></header>
        {selected ? <div className={styles.selection}><div className={styles.selectionHead}><span>{selected.matchedAt ? "Crédito conciliado" : selected.amountCents < 0 ? "Saída do banco" : "Crédito selecionado"}</span>
          <button type="button" onClick={() => { setSelected(null); setChosen([]); setNearby(false); setCandidatePage(1); }}>Limpar seleção</button></div>
          <strong>{selected.amountCents > 0 ? "+" : "−"}{money(Math.abs(selected.amountCents))}</strong><small>{date(selected.postedOn)} · {selected.description}</small>
          {selected.matchedAt ? <><p>Vinculado a {selected.receipts.length} entrada{selected.receipts.length === 1 ? "" : "s"}.</p>
            <ul className={styles.linked}>{selected.receipts.map(receipt => <li key={receipt.id}><Link href={gestaoPath(`/financeiro/transacoes?receiptId=${receipt.id}`)}>{receipt.code}</Link><b>{money(receipt.amountCents)}</b></li>)}</ul>
            {!readOnly ? <button type="button" className={styles.secondary} disabled={busy} onClick={() => changeMatch("unmatch", selected)}>Desfazer conciliação</button> : null}</>
          : selected.amountCents < 0 ? <p>Esta saída continua pendente até existir um lançamento de saída no sistema. Não será vinculada a uma entrada.</p>
          : bankSituation(selected) === "internal" ? <p>Este crédito não é recebimento de hóspede (resgate de aplicação, Pix devolvido, rejeitado ou estorno). Não precisa ser conciliado com uma entrada.</p>
            : <><div className={styles.balance}><span>{chosen.length} entrada{chosen.length === 1 ? "" : "s"} selecionada{chosen.length === 1 ? "" : "s"} · {money(selectedSum)}</span>
              <strong data-balanced={difference === 0}>Diferença {money(difference)}</strong></div>
              {chosen.length === 50 ? <p>Limite de 50 entradas por conciliação. Revise o agrupamento deste crédito.</p> : null}
              {!readOnly ? <button type="button" className={styles.primary} disabled={busy || !chosen.length || difference !== 0}
                onClick={() => changeMatch("match", selected)}>{busy ? "Conciliando…" : "Confirmar conciliação"}</button> : null}</>}
        </div> : <p className={styles.paneHint}>Escolha um movimento no extrato para comparar com as entradas desta conta.</p>}
        <div className={styles.scopeTabs} role="group" aria-label="Situação das entradas">
          <button type="button" aria-pressed={openOnly} onClick={() => { setOpenOnly(true); setCandidatePage(1); setCandidateListing(null); setCandidateLoading(true); }}>Sem crédito no banco</button>
          <button type="button" aria-pressed={!openOnly} onClick={() => { setOpenOnly(false); setCandidatePage(1); setCandidateListing(null); setCandidateLoading(true); }}>Todas</button></div>
        {selected && !selected.matchedAt && selected.amountCents > 0 ? <div className={styles.scopeTabs} role="group" aria-label="Período das entradas">
          <button type="button" aria-pressed={nearby} onClick={() => { setNearby(true); setCandidatePage(1); setCandidateListing(null); setCandidateLoading(true); }}>Perto da data</button>
          <button type="button" aria-pressed={!nearby} onClick={() => { setNearby(false); setCandidatePage(1); setCandidateListing(null); setCandidateLoading(true); }}>Todas da conta</button></div> : null}
        <label className={styles.searchLabel}>Buscar entrada por código ou descrição<input type="search" value={search} maxLength={80}
          onChange={event => { setSearch(event.target.value); setCandidatePage(1); setCandidateListing(null); setCandidateLoading(true); }}
          placeholder="Código ou descrição"/></label>
        <div className={styles.resultHeading}><span>{candidateListing ? `${candidateListing.count} entrada${candidateListing.count === 1 ? "" : "s"}` : "Entradas"}</span>
          {nearby && selected ? <small>Janela de 45 dias antes/depois</small> : <small>Todas as datas da conta</small>}</div>
        {!accountId ? <div className={styles.empty}>Escolha uma conta para ver as entradas.</div>
          : candidateError ? <div className={styles.empty} role="alert">Não foi possível consultar as entradas. Atualize a página para tentar novamente.</div>
          : candidateLoading && !candidateListing ? <div className={styles.empty} role="status">Carregando entradas…</div>
          : candidateListing?.candidates.length ? <ul className={styles.rows}>{candidateListing.candidates.map(candidate => {
            const picked = chosen.some(item => item.id === candidate.id);
            const selectable = !!selected && !selected.matchedAt && selected.amountCents > 0 && !candidate.matched && !readOnly
              && (picked || chosen.length < 50);
            return <li key={candidate.id}><label className={styles.receiptRow} data-selected={picked}>
              <input type="checkbox" disabled={!selectable} checked={picked}
                onChange={event => setChosen(current => event.target.checked ? [...current, candidate] : current.filter(item => item.id !== candidate.id))}
                aria-label={`Selecionar entrada ${candidate.code}`}/>
              <span><strong>{candidate.code}</strong><small>{date(candidate.date)} · {candidate.description}</small>
                {candidate.matched ? <em>Já vinculada a outro movimento</em> : null}</span><b>{money(candidate.amountCents)}</b></label></li>;
          })}</ul> : <div className={styles.empty}>Nenhuma entrada nesta busca. Tente Todas da conta ou registre a entrada em <Link href={gestaoPath("/financeiro/transacoes")}>Transações</Link>.</div>}
        {(candidateListing?.count ?? 0) > 50 ? <nav className={styles.pagination} aria-label="Páginas das entradas"><button type="button" disabled={candidatePage <= 1 || candidateLoading}
          onClick={() => { setCandidatePage(value => value - 1); setCandidateListing(null); setCandidateLoading(true); }}>Anterior</button><span>{candidatePage} de {Math.ceil((candidateListing?.count ?? 0) / 50)}</span>
          <button type="button" disabled={candidatePage >= Math.ceil((candidateListing?.count ?? 0) / 50) || candidateLoading}
            onClick={() => { setCandidatePage(value => value + 1); setCandidateListing(null); setCandidateLoading(true); }}>Próxima</button></nav> : null}
      </section>
    </div>
    <p className={styles.footnote}>Conciliação confirma a correspondência entre banco e sistema; não cria outro recebimento. Débitos aguardam a futura área de saídas.</p>
  </div>;
}
