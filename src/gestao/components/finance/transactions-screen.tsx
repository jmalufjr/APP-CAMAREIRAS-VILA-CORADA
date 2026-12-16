import Form from "next/form";
import Link from "next/link";
import { FinancialAreaHeading } from "./financial-area-heading";
import { FinancialReceiptsManager, type ReceiptStatementInfo } from "./financial-receipts-manager";
import { StatementMovementList, type MovementPager } from "./statement-movement-list";
import { TransactionCategoryBreakdown } from "./transaction-category-breakdown";
import { FlowArrow } from "./flow-arrow";
import { reconciliationHref } from "./bank-reconciliation-view";
import { financialReceiptMethods, financialReceiptStatuses, type FinancialReceipt } from "@/gestao/lib/finance/financial-receipts";
import type { FinancialAccountChoice } from "@/gestao/lib/finance/financial-accounts";
import { recentMonths, type BreakdownLine } from "@/gestao/lib/finance/transaction-classification";
import type { StatementMovement, TransactionsSummary } from "@/gestao/lib/finance/transactions-overview.server";
import {
  DONE_LABELS, IN_SITUATION_LABELS, OUT_PAGE, OUT_SITUATION_LABELS, RECEIPT_PAGE, STATEMENT_ONLY_PAGE, TRANSACTIONS_VIEWS, TRANSACTIONS_VIEW_LABELS, UNCLASSIFIED_CATEGORY,
  activeFilterCount, clampPage, situationTotals, transactionsHref, transactionsSections, viewChange, type TransactionsQuery,
} from "@/gestao/lib/finance/transactions-view";
import { gestaoPath } from "@/gestao/lib/base-path";
import styles from "./transactions-screen.module.css";

const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
const shortDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const monthChip = (month: string) => new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`)).replace(". de ", "/").replace(" de ", "/");
const monthName = (month: string) => new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
function periodText(query: TransactionsQuery) {
  if (query.month) return monthName(query.month);
  if (query.dateFrom && query.dateTo) return `${shortDate(query.dateFrom)} a ${shortDate(query.dateTo)}`;
  if (query.dateFrom) return `a partir de ${shortDate(query.dateFrom)}`;
  if (query.dateTo) return `até ${shortDate(query.dateTo)}`;
  return "todo o período";
}

type MovementPage = { movements: readonly StatementMovement[]; count: number; page: number };
export type TransactionsScreenProps = {
  query: TransactionsQuery; today: string;
  /** null = a leitura falhou (a tela continua, avisando o que está indisponível). */
  categories: readonly { code: string; label: string; direction: "credit" | "debit" }[] | null;
  summary: TransactionsSummary | null;
  accounts: readonly FinancialAccountChoice[]; canEdit: boolean;
  receiptStore: { state: "connected"; receipts: readonly FinancialReceipt[]; count: number; page: number } | { state: "unavailable" } | null;
  statementInfo?: Readonly<Record<string, ReceiptStatementInfo>>;
  statementOnly: MovementPage | null; out: MovementPage | null;
  /** Um movimento só (link da Conciliação). null = não existe; undefined = leitura falhou. */
  focusedEntry: StatementMovement | null | undefined;
};

/**
 * Tela de Transações, de cima para baixo: período, resumo com o que falta resolver, categorias e as listas, com os
 * filtros logo acima delas. Só desenha: quem lê os dados é a página.
 */
export function TransactionsScreen({ query, today, categories, summary, accounts, canEdit, receiptStore, statementInfo, statementOnly, out, focusedEntry }: TransactionsScreenProps) {
  const sections = transactionsSections(query);
  // Uma transação só (link da Conciliação ou entrada recém-registrada): sem resumo, período nem filtros.
  const focused = Boolean(query.receiptId || query.entryId);
  const href = (change: Partial<TransactionsQuery> = {}) => gestaoPath(transactionsHref(query, change));
  // A Conciliação abre no mesmo mês que está sendo visto aqui.
  const reconciliation = gestaoPath(reconciliationHref({ month: query.month }));
  const movementOpen = query.situation === "pending" || query.situation === "open";

  const receipts = receiptStore?.state === "connected" ? receiptStore.receipts : [];
  const receiptPages = receiptStore?.state === "connected" ? clampPage(receiptStore.page, receiptStore.count, RECEIPT_PAGE) : { page: 1, pages: 1 };
  const pager = (count: number, page: number, size: number, key: "statementPage" | "outPage"): MovementPager => {
    const pages = Math.max(1, Math.ceil(count / size));
    return { page, pages, previousHref: page > 1 ? href({ [key]: Math.min(page - 1, pages) }) : null, nextHref: page < pages ? href({ [key]: page + 1 }) : null };
  };
  const registeredReceiptVisible = query.registered && receipts.some(receipt => receipt.id === query.receiptId);

  const months = recentMonths(today, 6);
  if (query.month && !months.includes(query.month)) months.push(query.month);
  const filterCount = activeFilterCount(query);
  const creditCategories = (categories ?? []).filter(category => category.direction === "credit");
  const debitCategories = (categories ?? []).filter(category => category.direction === "debit");
  const showStatementOnly = sections.statementOnly && (statementOnly === null ? query.situation === "statement_only" || Boolean(query.category)
    : statementOnly.count > 0 || query.situation === "statement_only" || Boolean(query.category) || Boolean(query.search));
  const breakdownHref = (side: "in" | "out") => (line: BreakdownLine) => line.source === "statement"
    ? href({ view: side, situation: null, method: null, status: null, category: query.category === line.key && query.view === side ? null : line.key }) : null;
  const share = summary ? situationTotals(query.view, summary) : null;
  const pendingItems = summary ? [
    summary.receipts.withoutBank.count ? { key: "without", href: href({ view: "in", situation: "without", category: null }),
      text: plural(summary.receipts.withoutBank.count, "entrada do sistema", "entradas do sistema"), cents: summary.receipts.withoutBank.cents } : null,
    summary.statement.creditsOpen.count + summary.statement.creditsPending.count ? { key: "credits", href: gestaoPath(reconciliationHref({ direction: "credit", situation: "open", month: query.month })),
      text: plural(summary.statement.creditsOpen.count + summary.statement.creditsPending.count, "entrada do banco", "entradas do banco"),
      cents: summary.statement.creditsOpen.cents + summary.statement.creditsPending.cents } : null,
    summary.statement.debitsOpen.count ? { key: "debits", href: href({ view: "out", situation: "open", category: null, method: null, status: null }),
      text: plural(summary.statement.debitsOpen.count, "saída", "saídas"), cents: summary.statement.debitsOpen.cents } : null,
  ].filter(item => item !== null) : [];
  const counts = summary ? { all: summary.in.count + summary.out.count, in: summary.in.count, out: summary.out.count } : null;
  const clearHref = href({ situation: null, category: null, method: null, status: null, search: "", ...(query.month ? {} : { dateFrom: null, dateTo: null }) });

  return <div className={styles.screen}>
    <div className={styles.hero}>
      <FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Transações" description="Tudo o que entrou e saiu, em um lugar só: entradas do sistema e movimentos do extrato do banco."/>
      {focused ? null : <nav className={styles.months} aria-label="Período"><span>Período</span><div>
        <Link href={href({ month: null, dateFrom: null, dateTo: null })} scroll={false} aria-current={!query.dateFrom && !query.dateTo ? "true" : undefined}>Tudo</Link>
        {months.map(month => <Link key={month} href={href({ month, dateFrom: null, dateTo: null })} scroll={false} aria-current={query.month === month ? "true" : undefined}>{monthChip(month)}</Link>)}
      </div></nav>}
    </div>

    {focused ? null : <section className={styles.summary} aria-label={`Resumo de ${periodText(query)}`}>
      <div className={styles.figures}>
        <article data-tone={summary ? "in" : undefined}><span><FlowArrow flow="in"/>Entradas</span><strong>{summary ? money(summary.in.cents) : "Indisponível"}</strong>
          <small>{summary ? <>{plural(summary.in.count, "lançamento", "lançamentos")}{summary.statement.creditsOnlyInStatement.count ? ` · ${summary.statement.creditsOnlyInStatement.count} só no extrato` : ""}{summary.statement.creditsPending.count ? ` (${plural(summary.statement.creditsPending.count, "pendente, que pode", "pendentes, que podem")} repetir uma entrada do sistema)` : ""}{summary.statement.creditsOpen.count ? ` · ${summary.statement.creditsOpen.count} sem categoria, fora deste total` : ""}</> : "Atualize a página para tentar de novo"}</small></article>
        <article data-tone={summary ? "out" : undefined}><span><FlowArrow flow="out"/>Saídas</span><strong>{summary ? money(summary.out.cents) : "Indisponível"}</strong>
          <small>{summary ? plural(summary.out.count, "saída do banco", "saídas do banco") : "—"}</small></article>
        <article data-tone={summary ? summary.resultCents < 0 ? "out" : "in" : undefined}><span>Resultado</span><strong>{summary ? money(summary.resultCents) : "Indisponível"}</strong>
          <small>Entradas menos saídas</small></article>
        <article><span>Resolvido</span>
          <strong>{summary ? summary.resolved.percentByCount === null ? "—" : `${summary.resolved.percentByCount}%` : "Indisponível"}</strong>
          {summary && summary.resolved.percentByCount !== null ? <>
            <span className={styles.meter} role="img" aria-label={`${summary.resolved.percentByCount}% dos lançamentos resolvidos`}><i style={{ inlineSize: `${summary.resolved.percentByCount}%` }}/></span>
            <small>{summary.resolved.resolvedCount} de {plural(summary.resolved.totalCount, "lançamento", "lançamentos")} · {money(summary.resolved.resolvedCents)} de {money(summary.resolved.totalCents)}{summary.resolved.percentByCents === null ? "" : ` (${summary.resolved.percentByCents}%)`}</small>
          </> : <small>{summary ? "Nada neste período" : "—"}</small>}</article>
      </div>
      {summary && pendingItems.length ? <div className={styles.pending} role="status"><strong>Falta resolver</strong>
        <ul>{pendingItems.map(item => <li key={item.key}><Link href={item.href}><span>{item.text}</span><b>{money(Math.abs(item.cents))}</b></Link></li>)}</ul>
        <Link className={styles.primary} href={reconciliation}>Resolver na conciliação</Link></div>
        : summary && summary.resolved.totalCount ? <div className={styles.pending} data-done="true" role="status"><strong>Tudo resolvido neste período.</strong></div> : null}
    </section>}

    <nav className={styles.viewTabs} aria-label="O que mostrar">{TRANSACTIONS_VIEWS.map(view =>
      <Link key={view} href={href(viewChange(query, view))} scroll={false} aria-current={query.view === view && !focused ? "page" : undefined}>
        <FlowArrow flow={view}/><span><b>{TRANSACTIONS_VIEW_LABELS[view]}</b>{counts ? <small>{plural(counts[view], "lançamento", "lançamentos")}</small> : null}</span></Link>)}</nav>

    {!focused && summary ? <div className={styles.breakdowns} data-columns={query.view === "all" ? 2 : 1}>
      {query.view !== "out" ? <TransactionCategoryBreakdown tone="in" title="Entradas por tipo" hint="Do sistema, pelo que pagaram, e do banco, pela categoria."
        lines={summary.inByCategory} totalCents={summary.in.cents} emptyText="Nenhuma entrada neste período." hrefFor={breakdownHref("in")} activeKey={query.view === "in" ? query.category : null}/> : null}
      {query.view !== "in" ? <TransactionCategoryBreakdown tone="out" title="Saídas por categoria" hint="Do banco, pela categoria dada na conciliação."
        lines={summary.outByCategory} totalCents={summary.out.cents} emptyText="Nenhuma saída no extrato neste período." hrefFor={breakdownHref("out")} activeKey={query.view === "out" ? query.category : null}/> : null}
    </div> : null}

    {focused ? null : <section className={styles.finder} aria-label="Filtrar as listas">
      <nav className={styles.situations} aria-label="Pendente ou conciliado">
        {([[null, "Todas", share?.all], ["pending", "Pendentes", share?.pending], ["done", DONE_LABELS[query.view], share?.done]] as const).map(([value, label, lines]) =>
          <Link key={label} href={href({ situation: value, category: null })} scroll={false} data-tone={value ?? "all"}
            aria-current={(value === null ? !query.situation : query.situation === value || query.situation === (value === "pending" ? "open" : "classified")) ? "true" : undefined}>
            <strong>{label}</strong>{lines ? lines.map(line => <span key={line.label}><i>{line.label}</i><b>{line.count}</b><small>{money(line.cents)}</small></span>) : <small>Indisponível</small>}</Link>)}
      </nav>
      {/* A chave refaz os campos quando os filtros mudam por um link (ex.: Limpar filtros), senão eles guardariam o valor antigo. */}
      <Form key={JSON.stringify(query)} className={styles.filters} action={gestaoPath("/financeiro/transacoes")} scroll={false}>
        {query.view !== "all" ? <input type="hidden" name="view" value={query.view}/> : null}
        <label className={styles.search}><span className={styles.srOnly}>Buscar</span><input name="q" type="search" maxLength={80} defaultValue={query.search} placeholder="Hóspede, reserva, descrição, código ou valor"/></label>
        <button type="submit" className={styles.primary}>Buscar</button>
        <details open={filterCount > (query.search ? 1 : 0)}><summary>Mais filtros{filterCount ? <b>{filterCount}</b> : null}</summary>
          <div className={styles.filterFields}>
            <label><span>De</span><input name="dateFrom" type="date" defaultValue={query.dateFrom ?? ""}/></label>
            <label><span>Até</span><input name="dateTo" type="date" defaultValue={query.dateTo ?? ""}/></label>
            <label><span>Situação detalhada</span><select name="situation" defaultValue={query.situation ?? ""}><option value="">Todas</option>
              <option value="pending">Pendentes</option><option value="done">{DONE_LABELS[query.view]}</option>
              {query.view !== "out" ? <optgroup label="Entradas">{Object.entries(IN_SITUATION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup> : null}
              {query.view === "all" || query.situation === "open" || query.situation === "classified" ? <optgroup label="Saídas">{Object.entries(OUT_SITUATION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup> : null}
            </select></label>
            <label><span>Categoria do extrato</span><select name="category" defaultValue={query.category ?? ""} disabled={categories === null}><option value="">{categories === null ? "Indisponível agora" : "Todas"}</option>
              {query.view !== "out" && creditCategories.length ? <optgroup label="Entradas só no extrato">{creditCategories.map(category => <option key={category.code} value={category.code}>{category.label}</option>)}</optgroup> : null}
              {query.view !== "in" ? <optgroup label="Saídas">{debitCategories.map(category => <option key={category.code} value={category.code}>{category.label}</option>)}<option value={UNCLASSIFIED_CATEGORY}>Sem classificação</option></optgroup> : null}
            </select></label>
            {query.view !== "out" ? <>
              <label><span>Forma de recebimento</span><select name="method" defaultValue={query.method ?? ""}><option value="">Todas</option>{Object.entries(financialReceiptMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              {/* O andamento antigo (marcado à mão) não é a ligação com o extrato: só aparece quando já veio na URL, para poder ser tirado. */}
              {query.status ? <label><span>Andamento marcado à mão</span><select name="status" defaultValue={query.status}><option value="">Todos</option>{Object.entries(financialReceiptStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label> : null}
            </> : null}
            <button type="submit" className={styles.secondary}>Aplicar filtros</button>
          </div></details>
      </Form>
      {filterCount ? <p className={styles.filterNote}><span>{filterCount === 1 ? "1 filtro ligado: muda só as listas abaixo." : `${filterCount} filtros ligados: mudam só as listas abaixo.`}</span><Link href={clearHref} scroll={false}>Limpar filtros</Link></p> : null}
    </section>}

    {query.receiptId ? <p className={styles.focusedReceipt} data-missing={query.registered && !registeredReceiptVisible} role={query.registered ? registeredReceiptVisible ? "status" : "alert" : undefined}>
      {registeredReceiptVisible ? "Entrada registrada."
        : query.registered ? "O servidor confirmou a entrada, mas a lista ainda não a exibiu. Atualize a página antes de registrar novamente."
        : "Mostrando só uma entrada do sistema."}
      <Link href={gestaoPath("/financeiro/transacoes")}>Ver todas as transações</Link>
    </p> : null}

    {query.entryId ? <p className={styles.focusedReceipt}>Mostrando só um movimento do extrato do banco.
      <Link href={gestaoPath("/financeiro/transacoes")}>Ver todas as transações</Link>
    </p> : null}

    <div className={styles.lists}>
      {query.entryId ? focusedEntry ? <StatementMovementList direction={focusedEntry.amountCents < 0 ? "out" : "in"} eyebrow="Extrato do banco"
        title={focusedEntry.amountCents < 0 ? "Saída do banco" : "Entrada do banco"}
        description={focusedEntry.situation === "matched" ? "Já está ligada a uma entrada do sistema." : focusedEntry.amountCents < 0 ? "Veio do extrato do banco. A categoria é dada na conciliação."
          : focusedEntry.situation === "open" ? "Veio do extrato do banco e ainda não está ligada a uma entrada do sistema." : "Veio do extrato do banco e não precisa de entrada do sistema."}
        movements={[focusedEntry]} count={1} pagerLabel="Paginação do movimento" pager={{ page: 1, pages: 1, previousHref: null, nextHref: null }} emptyText=""/>
        : <div className={styles.empty} role="status">{focusedEntry === null ? "Este movimento do extrato não foi encontrado." : "O extrato está indisponível. Atualize a página para tentar novamente."}</div> : null}
      {sections.receipts ? <div className={styles.list}>
        {receiptStore?.state === "connected" ? <FinancialReceiptsManager receipts={receipts} accounts={accounts} available={canEdit} statementView statementCount={receiptStore.count} statementInfo={statementInfo} openReceiptId={query.receiptId}/> : null}
        {receiptStore?.state !== "connected" ? <div className={styles.empty} role="status">As entradas estão indisponíveis. Atualize a página para tentar novamente.</div>
          : !receipts.length ? <div className={styles.empty}>{query.situation === "without" ? "Nenhuma entrada do sistema pendente neste período."
            : query.situation || query.search || query.method || query.status ? "Nenhuma entrada com estes filtros neste período." : "Nenhuma entrada neste período."}</div> : null}
        {receiptPages.pages > 1 ? <nav className={styles.pager} aria-label="Paginação de entradas"><span>Página {receiptPages.page} de {receiptPages.pages}</span><div>{receiptPages.page > 1 ? <Link href={href({ page: receiptPages.page - 1 })}>Anterior</Link> : null}{receiptPages.page < receiptPages.pages ? <Link href={href({ page: receiptPages.page + 1 })}>Próxima</Link> : null}</div></nav> : null}
      </div> : null}

      {showStatementOnly ? statementOnly ? <StatementMovementList direction="in" eyebrow="Extrato do banco" title="Entradas só no extrato"
        description="Entradas do banco sem ligação com o sistema. As pendentes ainda esperam essa entrada; as outras não precisam, como resgate de aplicação e Pix devolvido."
        movements={statementOnly.movements} count={statementOnly.count} pagerLabel="Paginação das entradas só no extrato"
        pager={pager(statementOnly.count, statementOnly.page, STATEMENT_ONLY_PAGE, "statementPage")}
        emptyText={statementOnly.count ? <>Esta página não existe mais. <Link href={href({ statementPage: 1 })}>Voltar para a primeira</Link>.</> : "Nenhuma entrada só no extrato com estes filtros neste período."}/>
        : <div className={styles.empty} role="status">As entradas só no extrato estão indisponíveis. Atualize a página para tentar novamente.</div> : null}

      {sections.out ? out ? <StatementMovementList direction="out" eyebrow="Extrato do banco" title="Saídas"
        description="Saídas do banco, de todas as contas. A categoria é dada na conciliação."
        movements={out.movements} count={out.count} pagerLabel="Paginação de saídas" pager={pager(out.count, out.page, OUT_PAGE, "outPage")}
        emptyText={out.count ? <>Esta página não existe mais. <Link href={href({ outPage: 1 })}>Voltar para a primeira</Link>.</>
          : movementOpen && !query.category && !query.search ? "Nenhuma saída pendente neste período: está tudo classificado."
          : query.situation || query.category || query.search ? "Nenhuma saída com estes filtros neste período."
          : <>Nenhuma saída no extrato neste período. Se o extrato ainda não foi importado, <Link href={reconciliation}>importe na conciliação</Link>.</>}/>
        : <div className={styles.empty} role="status">As saídas do extrato estão indisponíveis. Atualize a página para tentar novamente.</div> : null}
    </div>
  </div>;
}
