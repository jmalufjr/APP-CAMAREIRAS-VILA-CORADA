import Form from "next/form";
import Link from "next/link";
import { FinancePeriodHero } from "./finance-period-hero";
import { FlowArrow } from "./flow-arrow";
import { reconciliationHref } from "./bank-reconciliation-view";
import { FinancialReceiptsManager, type ReceiptStatementInfo } from "./financial-receipts-manager";
import { financialReceiptMethods, type FinancialReceipt } from "@/gestao/lib/finance/financial-receipts";
import type { FinancialAccountChoice } from "@/gestao/lib/finance/financial-accounts";
import type { MoneyLine } from "@/gestao/lib/finance/transaction-classification";
import { activeFilterCount, transactionsHref, type TransactionsQuery, type TransactionsSituation } from "@/gestao/lib/finance/transactions-view";
import { gestaoPath } from "@/gestao/lib/base-path";
import styles from "./transactions-screen.module.css";

const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
const FLOWS = [["all", "both", "Tudo", "Entradas e saídas juntas"], ["in", "in", "Entradas", "O que a pousada recebeu"], ["out", "out", "Saídas", "O que a pousada pagou"]] as const;
const TABS = [[null, "all", "Todas"], ["pending", "pending", "Pendentes"], ["done", "done", "Conciliadas"]] as const;

/**
 * Transações: só o que foi lançado no sistema, conciliado ou não. O extrato do banco fica na Conciliação, e os
 * indicadores, no Relatório financeiro. Só desenha: quem lê os dados é a página.
 */
export function TransactionsScreen({ query, today, totals, receipts, page, pages, statementInfo, accounts, canEdit }: {
  query: TransactionsQuery; today: string;
  /** null = uma transação só, ou a leitura falhou. */
  totals: Record<"all" | TransactionsSituation, MoneyLine> | null;
  /** null = a leitura falhou. */
  receipts: readonly FinancialReceipt[] | null;
  page: number; pages: number;
  statementInfo?: Readonly<Record<string, ReceiptStatementInfo>>;
  accounts: readonly FinancialAccountChoice[]; canEdit: boolean;
}) {
  const href = (change: Partial<TransactionsQuery> = {}) => gestaoPath(transactionsHref(query, change));
  const single = Boolean(query.receiptId);
  const filterCount = activeFilterCount(query);
  const detailCount = filterCount - (query.search ? 1 : 0);
  const registered = query.registered && Boolean(receipts?.some(receipt => receipt.id === query.receiptId));

  const tabs = single ? <div className={styles.single} data-missing={query.registered && !registered} role={query.registered ? registered ? "status" : "alert" : undefined}>
    {registered ? "Entrada registrada." : query.registered ? "O servidor confirmou a entrada, mas a lista ainda não a exibiu. Atualize a página antes de registrar novamente." : "Mostrando só uma transação."}
    <Link href={gestaoPath("/financeiro/transacoes")}>Ver todas as transações</Link>
  </div> : <nav className={styles.tabs} aria-label="Situação">{TABS.map(([situation, key, label]) =>
    <Link key={key} href={href({ situation })} scroll={false} data-tone={key} aria-current={query.situation === situation ? "page" : undefined}>
      <b>{label}</b><small>{totals ? <>{totals[key].count}<i>{money(totals[key].cents)}</i></> : "—"}</small></Link>)}</nav>;

  const filters = single ? null : <>
    {/* A chave refaz os campos quando os filtros mudam por um link (ex.: Limpar filtros), senão eles guardariam o valor antigo. */}
    <Form key={JSON.stringify(query)} className={styles.filters} action={gestaoPath("/financeiro/transacoes")} scroll={false}>
      {query.flow === "in" ? <input type="hidden" name="flow" value="in"/> : null}
      {query.situation ? <input type="hidden" name="situation" value={query.situation}/> : null}
      <label className={styles.search}><span className={styles.srOnly}>Buscar</span><input name="q" type="search" maxLength={80} defaultValue={query.search} placeholder="Hóspede, reserva, código ou valor"/></label>
      <button type="submit" className={styles.secondary}>Buscar</button>
      <details open={detailCount > 0}><summary>Filtros{detailCount ? <b>{detailCount}</b> : null}</summary>
        <div className={styles.filterFields}>
          <label><span>De</span><input name="dateFrom" type="date" defaultValue={query.dateFrom ?? ""}/></label>
          <label><span>Até</span><input name="dateTo" type="date" defaultValue={query.dateTo ?? ""}/></label>
          <label><span>Forma de recebimento</span><select name="method" defaultValue={query.method ?? ""}><option value="">Todas</option>{Object.entries(financialReceiptMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <button type="submit" className={styles.secondary}>Aplicar</button>
        </div></details>
    </Form>
    {filterCount || query.situation === "cancelled" ? <p className={styles.filterNote}>
      {query.situation === "cancelled" ? <><span>Mostrando as canceladas.</span><Link href={href({ situation: null })} scroll={false}>Voltar para todas</Link></> : null}
      {filterCount ? <Link href={href({ method: null, search: "", ...(query.month ? {} : { dateFrom: null, dateTo: null }) })} scroll={false}>Limpar filtros</Link> : null}</p> : null}
    {query.flow === "all" && receipts !== null ? <p className={styles.flowNote}>Por enquanto só há entradas: as saídas aparecem aqui quando o lançamento delas existir.</p> : null}
  </>;

  const flows = single ? null : <nav className={styles.flows} aria-label="Entradas ou saídas">{FLOWS.map(([flow, arrow, label, hint]) =>
    <Link key={flow} href={href({ flow })} scroll={false} aria-current={query.flow === flow ? "page" : undefined}><FlowArrow flow={arrow}/><span><b>{label}</b><small>{hint}</small></span></Link>)}</nav>;

  if (query.flow === "out") return <div className={styles.screen}>
    <FinancePeriodHero title="Transações" description="O que foi lançado no sistema, conciliado ou não." today={today} period={null} hrefFor={href}/>
    {flows}
    <div className={styles.reserved}><h2>Nenhuma saída lançada</h2>
      <p>O lançamento de saídas ainda não está disponível no sistema. Quando estiver, o que a pousada pagar aparece aqui, pendente ou conciliado.</p>
      <p>Por enquanto, o que saiu da conta está no extrato do banco.</p>
      <Link className={styles.secondary} href={gestaoPath(reconciliationHref({ direction: "debit", month: query.month }))}>Ver as saídas do banco</Link></div>
  </div>;

  return <div className={styles.screen}>
    <FinancePeriodHero title="Transações" description="O que foi lançado no sistema, conciliado ou não." today={today} period={single ? null : query} hrefFor={href}/>
    {flows}
    <FinancialReceiptsManager receipts={receipts ?? []} accounts={accounts} available={canEdit && receipts !== null} statementView statementTabs={tabs} statementFilters={filters}
      statementInfo={statementInfo} openReceiptId={query.receiptId}/>
    {receipts === null ? <div className={styles.empty} role="status">As transações estão indisponíveis. Atualize a página para tentar novamente.</div>
      : !receipts.length ? <div className={styles.empty}>{single ? "Esta transação não foi encontrada." : filterCount ? "Nenhuma transação com estes filtros."
        : query.situation === "pending" ? "Nenhuma transação pendente: está tudo conciliado." : "Nenhuma transação neste período."}</div> : null}
    {pages > 1 || totals?.cancelled.count ? <div className={styles.pager}>
      {pages > 1 ? <nav aria-label="Paginação"><span>Página {page} de {pages}</span>{page > 1 ? <Link href={href({ page: page - 1 })}>Anterior</Link> : null}{page < pages ? <Link href={href({ page: page + 1 })}>Próxima</Link> : null}</nav> : null}
      {totals?.cancelled.count && query.situation !== "cancelled" ? <Link className={styles.quiet} href={href({ situation: "cancelled" })} scroll={false}>Ver canceladas ({totals.cancelled.count})</Link> : null}
    </div> : null}
  </div>;
}
