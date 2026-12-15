"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { BankAccountChoice, BankCategory, BankEntry, BankSummary, ReceiptCandidate } from "@/gestao/lib/finance/bank-statements.server";
import {
  BANK_DIRECTIONS, BANK_DIRECTION_LABELS, isPendingCategory, referenceFor, situationFilterLabel, situationFiltersFor,
  type BankDirection, type BankSituationFilter,
} from "@/gestao/lib/finance/bank-entry-situation";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  candidatesQuery, categoryFilterApplies, categoryFits, classifyBody, classifyInterruption, classifyNotice, differenceExplanation, entriesQuery, entryPickState,
  isPicked, money, monthName, plural, receiptPickState, selectionPlan, sideRule, signedMoney, toggled,
  type ClassifyDraft, type ReconciliationInitial, type ReconciliationPane,
} from "./bank-reconciliation-view";
import { ClassifyDialog, ConfirmDialog, SelectionBar } from "./bank-statement-actions";
import { BankStatementImport } from "./bank-statement-import";
import { BankEntryRow, ListStatus, Pager, ReceiptRow } from "./bank-statement-lists";
import { BankStatementProgress } from "./bank-statement-progress";
import { useDebounced, useRemoteJson } from "./use-remote-json";
import styles from "./bank-statement-board.module.css";

type Listing = { entries: BankEntry[]; count: number; page: number };
type CandidateListing = { candidates: ReceiptCandidate[]; count: number; page: number };
type Dialog = { kind: "classify"; entries: BankEntry[] } | { kind: "difference" } | { kind: "undo"; entry: BankEntry } | null;
type Posted = { ok: boolean; data: { error?: string; code?: string; [key: string]: unknown } | null };

const EXTRATOS = "/api/financeiro/extratos";
/**
 * Erros em que o que está na tela ficou velho: a lista é refeita e a seleção, limpa.
 * BANK_MATCH_AMOUNT_MISMATCH entra aqui porque a tela só oferece "Conciliar" quando as somas que ela conhece fecham (ou
 * ficam dentro do limite): se o servidor discorda, algum valor mudou depois que a lista foi carregada.
 */
const STALE_CODES = new Set(["BANK_ENTRY_UNAVAILABLE", "BANK_RECEIPT_UNAVAILABLE", "BANK_RECEIPT_CHANGED", "BANK_MATCH_AMOUNT_MISMATCH"]);
const AMOUNTS_CHANGED = "Algum valor mudou depois que a lista foi carregada, e as somas não fecham mais. A lista foi atualizada com os valores de agora: confira e marque de novo.";

const linkedText = (count: number) => count === 1 ? "a entrada do sistema ligada a ela" : `as ${count} entradas do sistema ligadas`;

async function post(path: string, body: unknown): Promise<Posted> {
  try {
    const response = await fetch(gestaoPath(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: response.ok, data: await response.json().catch(() => null) };
  } catch { return { ok: false, data: { error: "Sem conexão. Nada foi gravado; tente de novo." } }; }
}

/** `initial` = destino pedido na URL (links de item pendente de Transações e Reservas). Só vale na abertura da tela. */
export function BankStatementBoard({ accounts, readOnly = false, initial }: { accounts: BankAccountChoice[]; readOnly?: boolean; initial?: ReconciliationInitial }) {
  const [accountId, setAccountId] = useState((initial?.accountId && accounts.some(account => account.id === initial.accountId) ? initial.accountId : null)
    ?? accounts.find(account => account.active)?.id ?? accounts[0]?.id ?? "");
  const [month, setMonth] = useState(initial?.month ?? "");
  const [direction, setDirection] = useState<BankDirection>(initial?.direction ?? "credit");
  const [situation, setSituation] = useState<BankSituationFilter>(initial?.situation ?? "open");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState(initial?.search ?? "");
  const [page, setPage] = useState(1);
  const [receiptSearch, setReceiptSearch] = useState(initial?.systemSearch ?? "");
  const [receiptPage, setReceiptPage] = useState(1);
  const [entries, setEntries] = useState<BankEntry[]>([]);
  const [receipts, setReceipts] = useState<ReceiptCandidate[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [pane, setPane] = useState<ReconciliationPane>(initial?.pane ?? "bank");
  const systemPane = useRef<HTMLElement>(null);
  const bankPane = useRef<HTMLElement>(null);
  const importPanel = useRef<HTMLDivElement>(null);

  const debouncedSearch = useDebounced(search);
  const debouncedReceiptSearch = useDebounced(receiptSearch);
  const activeAccount = accounts.find(account => account.id === accountId);
  const credit = direction === "credit";
  const reference = useMemo(() => credit ? referenceFor(entries) : null, [credit, entries]);
  const referenceAmount = reference?.amountCents ?? null, referenceDate = reference?.postedOn ?? null;

  const summary = useRemoteJson<BankSummary>(accountId
    ? gestaoPath(`${EXTRATOS}?${new URLSearchParams({ view: "summary", accountId, ...(month ? { month } : {}) })}`) : null, revision);
  const listing = useRemoteJson<Listing>(accountId
    ? gestaoPath(`${EXTRATOS}?${entriesQuery({ accountId, page, month, direction, situation, category, search: debouncedSearch })}`) : null, revision);
  const candidates = useRemoteJson<CandidateListing>(accountId && credit
    ? gestaoPath(`${EXTRATOS}?${candidatesQuery({ accountId, page: receiptPage, search: debouncedReceiptSearch,
      reference: referenceAmount !== null && referenceDate !== null ? { amountCents: referenceAmount, postedOn: referenceDate } : null })}`) : null, revision);
  const categoryList = useRemoteJson<{ categories: BankCategory[] }>(gestaoPath(`${EXTRATOS}?view=categories`), 0);
  const categories = useMemo(() => (categoryList.data?.categories ?? []).filter(item => item.direction === direction), [categoryList.data, direction]);

  const plan = useMemo(() => selectionPlan(direction, entries, receipts), [direction, entries, receipts]);
  const hasSelection = entries.length > 0 || receipts.length > 0;
  const rows = listing.data?.entries ?? [];
  const candidateRows = candidates.data?.candidates ?? [];
  const bankRule = credit ? sideRule("entry", entries.length, receipts.length) : null;
  const systemRule = sideRule("receipt", entries.length, receipts.length);
  const months = summary.data?.months ?? [];
  const statementEmpty = !!summary.data && summary.data.credits.total.count + summary.data.debits.total.count === 0;
  // O servidor devolve a última página que existe quando a pedida some (depois de conciliar tudo o que havia nela).
  const shownPage = listing.data?.page ?? page, shownReceiptPage = candidates.data?.page ?? receiptPage;

  function clearSelection() { setEntries([]); setReceipts([]); }
  function chooseAccount(id: string) {
    setAccountId(id); setMonth(""); setCategory(""); setSearch(""); setReceiptSearch(""); setPage(1); setReceiptPage(1);
    clearSelection(); setNotice(""); setError(""); setPane("bank");
  }
  function pickView(nextDirection: BankDirection, nextSituation: BankSituationFilter) {
    if (nextDirection !== direction) { clearSelection(); setSearch(""); setPane("bank"); }
    setDirection(nextDirection);
    setSituation(situationFiltersFor(nextDirection).includes(nextSituation) ? nextSituation : "open");
    if (nextDirection !== direction || !categoryFits(category, nextDirection, nextSituation)) setCategory("");
    setPage(1);
  }
  function showSystem() {
    if (!credit) pickView("credit", "open");
    setPane("system");
    window.requestAnimationFrame(() => { systemPane.current?.scrollIntoView({ block: "start" }); systemPane.current?.focus({ preventScroll: true }); });
  }
  function showPane(next: ReconciliationPane) {
    if (next === "system") return showSystem();
    setPane("bank");
    window.requestAnimationFrame(() => { bankPane.current?.scrollIntoView({ block: "start" }); bankPane.current?.focus({ preventScroll: true }); });
  }
  function openImport() {
    setImportOpen(true);
    window.requestAnimationFrame(() => importPanel.current?.scrollIntoView({ block: "center" }));
  }
  function toggleEntry(entry: BankEntry) {
    if (readOnly || !entryPickState(direction, entry, entries, receipts.length).allowed) return;
    setEntries(current => toggled(current, entry)); setReceiptPage(1); setError(""); setNotice("");
  }
  function toggleReceipt(candidate: ReceiptCandidate) {
    if (readOnly || !receiptPickState(candidate, entries.length, receipts).allowed) return;
    setReceipts(current => toggled(current, candidate)); setError(""); setNotice("");
  }
  function markPage() {
    setEntries(current => {
      const next = [...current];
      for (const entry of rows) if (!isPicked(next, entry.id) && entryPickState(direction, entry, next, 0).allowed) next.push(entry);
      return next;
    });
  }

  function succeed(message: string, warning = "") {
    clearSelection(); setDialog(null); setDialogError(""); setError(warning); setNotice(message); setRevision(value => value + 1);
  }
  /** refresh: refaz as listas mesmo sem saber o que houve (o servidor pode ter gravado parte, ou outro acesso mexeu no mesmo item). */
  function fail(result: Posted, fallback: string, inDialog: boolean, refresh = false) {
    const code = result.data?.code ?? "";
    const stale = STALE_CODES.has(code);
    const message = code === "BANK_MATCH_AMOUNT_MISMATCH" ? AMOUNTS_CHANGED
      : `${result.data?.error ?? fallback}${stale ? " A lista foi atualizada: marque de novo." : ""}`;
    if (stale) { clearSelection(); setDialog(null); setDialogError(""); setError(message); setRevision(value => value + 1); return; }
    if (refresh) setRevision(value => value + 1);
    if (inDialog) setDialogError(message); else setError(message);
  }
  async function run(action: () => Promise<void>) {
    if (readOnly || busy) return;
    setBusy(true); setError(""); setNotice(""); setDialogError("");
    try { await action(); } finally { setBusy(false); }
  }
  const match = (allowDifference: boolean) => run(async () => {
    const result = await post(`${EXTRATOS}/conciliar`, { accountId, entryIds: entries.map(entry => entry.id), receiptIds: receipts.map(receipt => receipt.id), allowDifference });
    if (!result.ok) return fail(result, "Não foi possível conciliar. Nada foi gravado.", allowDifference);
    const difference = Number(result.data?.differenceCents ?? 0);
    succeed(`Conciliado: ${plural(entries.length, "entrada do banco", "entradas do banco")} com ${plural(receipts.length, "entrada do sistema", "entradas do sistema")}.${difference ? ` Diferença anotada: ${signedMoney(difference)}.` : ""}`);
  });
  const classify = (targets: readonly BankEntry[], draft: ClassifyDraft) => run(async () => {
    const result = await post(`${EXTRATOS}/classificar`, classifyBody(accountId, targets.map(entry => entry.id), draft));
    // Sem resposta clara, parte do lote pode ter sido gravada: a lista é refeita para mostrar o que vale de fato.
    if (!result.ok) return fail(result, "Não foi possível classificar. A lista foi atualizada com o que já estava gravado.", true, true);
    const label = categories.find(item => item.code === draft.categoryCode)?.label ?? "categoria escolhida";
    const outcome = { done: Number(result.data?.done ?? 0), total: Number(result.data?.total ?? 0),
      failed: Array.isArray(result.data?.failed) ? result.data.failed as { error: string }[] : [], interrupted: result.data?.interrupted === true };
    succeed(classifyNotice(outcome, label, isPendingCategory(draft.categoryCode)), classifyInterruption(outcome) ?? "");
  });
  const unclassify = (entry: BankEntry) => run(async () => {
    const result = await post(`${EXTRATOS}/classificar`, { accountId, entryIds: [entry.id], categoryCode: null });
    if (!result.ok) return fail(result, "Não foi possível tirar a classificação.", false, true);
    succeed(`Classificação retirada. O movimento está em ${situationFilterLabel(direction, "open")}.`);
  });
  const undo = (entry: BankEntry) => run(async () => {
    const result = await post(`${EXTRATOS}/${entry.id}/match`, { accountId, action: "unmatch" });
    // Dois "Desfazer" do mesmo grupo ao mesmo tempo: um deles falha sem código conhecido. A lista refeita mostra se já foi desfeito.
    if (!result.ok) return fail(result, "Não foi possível desfazer a conciliação. A lista foi atualizada: se o grupo continua conciliado, tente de novo.", true, true);
    succeed("Conciliação desfeita. Os movimentos voltaram para A conciliar.");
  });
  const closeDialog = () => { if (!busy) { setDialog(null); setDialogError(""); } };

  if (!accountId) {
    return <div className={styles.board}><div className={styles.empty}>Cadastre uma conta bancária em <Link href={gestaoPath("/financeiro/contas")}>Contas</Link> para importar o extrato e conciliar.</div></div>;
  }

  const situationCount = (value: BankSituationFilter) => {
    const data = summary.data;
    if (!data) return null;
    if (credit) return value === "all" ? data.credits.total.count : data.credits[value].count;
    return value === "all" ? data.debits.total.count : value === "matched" ? null : data.debits[value].count;
  };
  const searching = debouncedSearch.trim().length > 0;
  const bankEmpty = statementEmpty && !month
    ? <>Esta conta ainda não tem extrato. {readOnly ? null : <button type="button" className={styles.linkButton} onClick={openImport}>Importar extrato</button>}</>
    : searching ? <>Nada encontrado para “{debouncedSearch.trim()}” neste filtro. Tente outro nome, valor ou escolha Todas.</>
      : situation === "open" ? <>{credit ? category ? "Nada a conciliar nesta categoria" : "Nada a conciliar" : "Nada em aberto"} {month ? `em ${monthName(month)}, nesta conta` : "nesta conta"}. {credit ? category ? "Escolha Todas as categorias para ver o resto." : "O que entrou no banco já está ligado ao sistema ou não precisa." : "Toda saída já foi classificada."}</>
        : <>Nenhum movimento neste filtro.</>;
  const pickableOnPage = !readOnly && !credit && rows.some(entry => !isPicked(entries, entry.id) && entry.situation !== "matched");

  return <div className={styles.board}>
    <div className={styles.toolbar}>
      <label>Conta<select value={accountId} disabled={busy} onChange={event => chooseAccount(event.target.value)}>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.bankName ? `${account.bankName} · ` : ""}{account.name}{account.active ? "" : " (inativa)"}</option>)}
      </select></label>
      <label>Mês<select value={month} onChange={event => { setMonth(event.target.value); setPage(1); setReceiptPage(1); }}>
        <option value="">Todos os meses</option>
        {month && !months.includes(month) ? <option value={month}>{monthName(month)}</option> : null}
        {months.map(value => <option key={value} value={value}>{monthName(value)}</option>)}
      </select></label>
      <span className={styles.toolbarLinks}>
        {readOnly ? <span className={styles.readOnly}>Somente leitura</span> : null}
        <Link href={gestaoPath("/financeiro/contas")}>Gerenciar contas</Link>
      </span>
    </div>

    <BankStatementProgress summary={summary.data} loading={summary.loading} failed={summary.failed} direction={direction} situation={situation} month={month}
      onPick={pickView} onShowSystem={showSystem} onRetry={() => setRevision(value => value + 1)}/>

    <div ref={importPanel}>
      <BankStatementImport key={accountId} accountId={accountId} accountActive={activeAccount?.active === true} readOnly={readOnly} revision={revision}
        open={importOpen} onOpenChange={setImportOpen}
        onImported={message => { setImportOpen(false); setPage(1); setError(""); setNotice(message); setRevision(value => value + 1); }}/>
    </div>

    <div className={styles.viewBar}>
      <div className={styles.directionTabs} role="group" aria-label="Sentido do movimento">
        {BANK_DIRECTIONS.map(value => <button key={value} type="button" aria-pressed={direction === value} onClick={() => pickView(value, "open")}>
          {BANK_DIRECTION_LABELS[value]}{summary.data ? <i>{value === "credit" ? summary.data.credits.total.count : summary.data.debits.total.count}</i> : null}</button>)}
      </div>
      <div className={styles.chips} role="group" aria-label="Situação">
        {situationFiltersFor(direction).map(value => { const count = situationCount(value); return <button key={value} type="button" aria-pressed={situation === value}
          onClick={() => pickView(direction, value)}>{situationFilterLabel(direction, value)}{count !== null ? <i>{count}</i> : null}</button>; })}
      </div>
      <div className={styles.filters}>
        {categoryFilterApplies(direction, situation) && categories.length ? <label><span className={styles.srOnly}>Categoria</span>
          <select value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}>
            <option value="">Todas as categorias</option>
            {categories.filter(item => categoryFits(item.code, direction, situation)).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
          </select></label> : null}
        <label className={styles.search}><span className={styles.srOnly}>Buscar no banco por nome, descrição ou valor</span>
          <input type="search" value={search} maxLength={80} placeholder="Buscar nome, descrição ou valor"
            onChange={event => { setSearch(event.target.value); setPage(1); }}/></label>
      </div>
    </div>

    {credit ? <div className={styles.paneSwitch} role="group" aria-label="Lado em exibição">
      <button type="button" aria-pressed={pane === "bank"} onClick={() => setPane("bank")}>No banco{entries.length ? <i>{entries.length}</i> : null}</button>
      <button type="button" aria-pressed={pane === "system"} onClick={() => setPane("system")}>No sistema{receipts.length ? <i>{receipts.length}</i> : null}</button>
    </div> : null}

    <div className={styles.workbench} data-columns={credit ? 2 : 1} data-pane={pane}>
      <section ref={bankPane} tabIndex={-1} className={styles.pane} data-side="bank" aria-labelledby="bank-pane-title" aria-busy={listing.loading}>
        <header className={styles.paneHeader}>
          <div><h2 id="bank-pane-title">No banco</h2>
            <p>{listing.data ? `${plural(listing.data.count, credit ? "entrada" : "saída", credit ? "entradas" : "saídas")} do extrato neste filtro` : credit ? "O que entrou na conta, segundo o extrato" : "O que saiu da conta, segundo o extrato"}</p></div>
          {pickableOnPage ? <button type="button" className={styles.ghost} disabled={busy} onClick={markPage}>Marcar todas desta página</button> : null}
        </header>
        {bankRule ? <p className={styles.rule} id="bank-rule" role="status">{bankRule}</p> : null}
        <ListStatus loading={listing.loading} failed={listing.failed} empty={!rows.length} loadingText="Carregando o extrato…"
          emptyContent={bankEmpty} onRetry={() => setRevision(value => value + 1)}/>
        {rows.length && !listing.failed ? <ul className={styles.rows} data-refreshing={listing.loading}>
          {rows.map(entry => <BankEntryRow key={entry.id} entry={entry} pick={entryPickState(direction, entry, entries, receipts.length)}
            selectable={!readOnly} readOnly={readOnly} busy={busy} describedBy={bankRule ? "bank-rule" : undefined}
            onToggle={() => toggleEntry(entry)} onUndo={() => { setDialogError(""); setDialog({ kind: "undo", entry }); }}
            onReclassify={() => { setDialogError(""); setDialog({ kind: "classify", entries: [entry] }); }} onUnclassify={() => unclassify(entry)}/>)}
        </ul> : null}
        <Pager label="Páginas do extrato" page={shownPage} count={listing.data?.count ?? 0} disabled={listing.loading} onPage={setPage}/>
      </section>

      {credit ? <section ref={systemPane} tabIndex={-1} className={styles.pane} data-side="system" aria-labelledby="system-pane-title" aria-busy={candidates.loading}>
        <header className={styles.paneHeader}>
          <div><h2 id="system-pane-title">No sistema</h2>
            <p>{candidates.data && !debouncedReceiptSearch.trim() ? `${plural(candidates.data.count, "entrada sem extrato", "entradas sem extrato")}, de todos os meses · ` : "Entradas sem extrato, de todos os meses · "}
              {reference ? `da mais parecida com ${money(reference.amountCents)} para a menos parecida` : "das mais recentes para as mais antigas"}</p></div>
          <Link className={styles.paneLink} href={gestaoPath("/financeiro/transacoes")}>Abrir Transações</Link>
        </header>
        <label className={styles.search} data-inset="true"><span className={styles.srOnly}>Buscar no sistema por código, hóspede, reserva ou valor</span>
          <input type="search" value={receiptSearch} maxLength={80} placeholder="Buscar código, hóspede, reserva ou valor"
            onChange={event => { setReceiptSearch(event.target.value); setReceiptPage(1); }}/></label>
        {systemRule ? <p className={styles.rule} id="system-rule" role="status">{systemRule}</p> : null}
        <ListStatus loading={candidates.loading} failed={candidates.failed} empty={!candidateRows.length} loadingText="Carregando as entradas do sistema…"
          emptyContent={debouncedReceiptSearch.trim() ? <>Nenhuma entrada sem extrato para “{debouncedReceiptSearch.trim()}”.</>
            : <>Nenhuma entrada sem extrato nesta conta. Se o dinheiro entrou e não foi lançado, registre em <Link href={gestaoPath("/financeiro/transacoes")}>Transações</Link>.</>}
          onRetry={() => setRevision(value => value + 1)}/>
        {candidateRows.length && !candidates.failed ? <ul className={styles.rows} data-refreshing={candidates.loading}>
          {candidateRows.map(candidate => <ReceiptRow key={candidate.id} candidate={candidate} pick={receiptPickState(candidate, entries.length, receipts)}
            readOnly={readOnly} busy={busy} describedBy={systemRule ? "system-rule" : undefined} onToggle={() => toggleReceipt(candidate)}/>)}
        </ul> : null}
        <Pager label="Páginas das entradas do sistema" page={shownReceiptPage} count={candidates.data?.count ?? 0} disabled={candidates.loading} onPage={setReceiptPage}/>
      </section> : null}
    </div>

    {notice || error || (hasSelection && !readOnly) ? <div className={styles.dock}>
      {error ? <p className={styles.error} role="alert"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Fechar aviso">Fechar</button></p> : null}
      {notice ? <p className={styles.success} role="status"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Fechar aviso">Fechar</button></p> : null}
      {hasSelection && !readOnly ? <SelectionBar direction={direction} plan={plan} entries={entries} receipts={receipts} busy={busy} pane={pane} onShowPane={showPane}
        onMatch={() => { if (plan.needsConfirmation) { setDialogError(""); setDialog({ kind: "difference" }); } else void match(false); }}
        onClassify={() => { setDialogError(""); setDialog({ kind: "classify", entries }); }} onClear={clearSelection}
        onDropEntry={entry => setEntries(current => current.filter(item => item.id !== entry.id))}
        onDropReceipt={receipt => setReceipts(current => current.filter(item => item.id !== receipt.id))}/> : null}
    </div> : null}

    {dialog?.kind === "classify" ? <ClassifyDialog direction={direction} entries={dialog.entries} categories={categories} categoriesFailed={categoryList.failed}
      categoriesLoading={categoryList.loading}
      busy={busy} error={dialogError} onSubmit={draft => void classify(dialog.entries, draft)} onClose={closeDialog}/> : null}
    {dialog?.kind === "difference" && plan.difference ? <ConfirmDialog title="Conciliar com diferença" confirmLabel={plan.matchLabel ?? "Conciliar"}
      busy={busy} error={dialogError} onConfirm={() => void match(true)} onClose={closeDialog}>
      <dl className={styles.dialogSums}>
        <div><dt>Banco ({plan.bank.count})</dt><dd>{money(plan.bank.cents)}</dd></div>
        <div><dt>Sistema ({plan.system.count})</dt><dd>{money(plan.system.cents)}</dd></div>
        <div data-total="true"><dt>Diferença</dt><dd>{signedMoney(plan.difference.differenceCents)}</dd></div>
      </dl>
      <p className={styles.dialogText}>{differenceExplanation(plan.difference)}</p>
      <p className={styles.helper}>Confirme só se a diferença tem explicação. Dá para desfazer depois, na linha conciliada.</p>
    </ConfirmDialog> : null}
    {dialog?.kind === "undo" ? <ConfirmDialog title="Desfazer conciliação" confirmLabel="Desfazer" busy={busy} error={dialogError}
      onConfirm={() => void undo(dialog.entry)} onClose={closeDialog}>
      <p className={styles.dialogText}>{dialog.entry.groupSize > 1
        ? `Esta entrada do banco foi conciliada junto com ${dialog.entry.groupSize === 2 ? "outra entrada do banco" : `outras ${dialog.entry.groupSize - 1} entradas do banco`}. Desfazer solta o grupo inteiro: as ${dialog.entry.groupSize} entradas do banco e ${linkedText(dialog.entry.receipts.length)} voltam para A conciliar.`
        : `A entrada do banco de ${money(dialog.entry.amountCents)} e ${linkedText(dialog.entry.receipts.length)} voltam para A conciliar.`}</p>
      <p className={styles.helper}>Nenhum lançamento é apagado: só a ligação entre banco e sistema é desfeita.</p>
    </ConfirmDialog> : null}
  </div>;
}
