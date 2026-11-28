import Link from "next/link";
import { cookies } from "next/headers";
import styles from "./transactions-page.module.css";
import { FinancialAreaHeading } from "@/gestao/components/finance/financial-area-heading";
import { FinancialReceiptsManager } from "@/gestao/components/finance/financial-receipts-manager";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { financialReceiptMethods, financialReceiptStatuses } from "@/gestao/lib/finance/financial-receipts";
import { financialReceiptTotals, listFinancialReceipts, type FinancialReceiptFilters } from "@/gestao/lib/finance/financial-receipts.server";
import { listFinancialAccountChoices } from "@/gestao/lib/finance/financial-accounts.server";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { getSessionIdentity, SESSION_COOKIE } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
type Search = FinancialReceiptFilters & { page?: string; registered?: string };
const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
export default async function FinancialReceiptsPage({ searchParams }: { searchParams: Promise<Search> }) {
  return measureServerPage("financial_receipts", async () => {
    const search = await searchParams;
    const filters: FinancialReceiptFilters = { dateFrom: search.dateFrom, dateTo: search.dateTo, method: search.method, status: search.status, receiptId: search.receiptId };
    const requested = Number(search.page), page = Number.isInteger(requested) && requested > 0 ? requested : 1;
    const [store, totalsStore, accountStore, cookieStore] = await Promise.all([listFinancialReceipts({ page, pageSize: 50, filters }), financialReceiptTotals(filters), listFinancialAccountChoices(), cookies()]);
    const readOnly = getSessionIdentity(cookieStore.get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET)?.readOnly === true;
    const receipts = store.state === "connected" ? store.receipts : [];
    const registeredReceiptVisible = search.registered === "1" && receipts.some(receipt => receipt.id === search.receiptId);
    const totals = totalsStore.state === "connected" ? totalsStore.totals : null;
    const pages = Math.max(1, Math.ceil((store.state === "connected" ? store.count : 0) / 50));
    const href = (target: number) => { const params = new URLSearchParams(); for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value); params.set("page", String(target)); return gestaoPath(`/financeiro/transacoes?${params}`); };
    return <section className={`financialWorkspace financeAreaWorkspace ${styles.workspace}`}><PagePerformanceReporter routeKey="financial_receipts"/>
      <FinancialAreaHeading active="receipts" eyebrow="Financeiro" title="Transações" description="Entradas efetivas em conta e caixa. Saídas serão incluídas em uma próxima etapa."/>
      <nav className={styles.sectionNav} aria-label="Áreas financeiras"><span aria-current="page">Extrato</span><Link href={gestaoPath("/financeiro/conciliacao")}>Conciliação</Link></nav>
      <section className={styles.summary} aria-label="Resumo das transações"><article><span>Entradas no período</span><strong>{totals ? money(totals.amountCents) : "Indisponível"}</strong><small>{totals?.itemCount ?? "—"} registros ativos</small></article><article><span>Conciliado</span><strong>{totals ? money(totals.reconciledCents) : "Indisponível"}</strong><small>Marcado como conferido</small></article><article><span>A conciliar</span><strong>{totals ? money(totals.amountCents - totals.reconciledCents) : "Indisponível"}</strong><small>Aguardando conferência</small></article></section>
      <form className={styles.filters} method="get"><details open={Boolean(search.dateFrom || search.dateTo || search.method || search.status)}><summary>Filtros <span>Período, método e situação</span></summary><div className={styles.filterFields}><label><span>De</span><input name="dateFrom" type="date" defaultValue={search.dateFrom}/></label><label><span>Até</span><input name="dateTo" type="date" defaultValue={search.dateTo}/></label><label><span>Método</span><select name="method" defaultValue={search.method ?? ""}><option value="">Todos</option>{Object.entries(financialReceiptMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label><span>Situação</span><select name="status" defaultValue={search.status ?? ""}><option value="">Todas</option>{Object.entries(financialReceiptStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div><footer><Link href={gestaoPath("/financeiro/transacoes")}>Limpar</Link><button type="submit">Aplicar filtros</button></footer></details></form>
      {search.receiptId ? <p className={styles.focusedReceipt} data-missing={search.registered === "1" && !registeredReceiptVisible} role={search.registered === "1" ? registeredReceiptVisible ? "status" : "alert" : undefined}>
        {registeredReceiptVisible ? "Entrada registrada e localizada no extrato."
          : search.registered === "1" ? "O servidor confirmou a entrada, mas a lista ainda não a exibiu. Atualize a página antes de registrar novamente."
          : "Exibindo somente uma transação."}
        <Link href={gestaoPath("/financeiro/transacoes")}>Ver extrato completo</Link>
      </p> : null}
      {store.state === "connected" ? <FinancialReceiptsManager receipts={receipts} accounts={accountStore.accounts} available={accountStore.state === "connected" && !readOnly} statementView/> : null}
      {store.state !== "connected" ? <div className="financialEmpty" role="status">As entradas estão indisponíveis. Atualize a página para tentar novamente.</div> : !receipts.length ? <div className="financialEmpty">Nenhuma entrada neste período.</div> : null}
      {pages > 1 ? <nav className="revenuePagination" aria-label="Paginação de entradas"><span>Página {page} de {pages}</span><div>{page > 1 ? <Link href={href(page - 1)}>Anterior</Link> : null}{page < pages ? <Link href={href(page + 1)}>Próxima</Link> : null}</div></nav> : null}
    </section>;
  });
}
