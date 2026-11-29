import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { gestaoPath } from "@/gestao/lib/base-path";
import { buildSiegPeriodCoverage } from "@/gestao/lib/integrations/fiscal/coverage-periods";
import { DFE_SITUATION_LABELS, type DfeDocumentSummary, type DfeSource } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { listDfeDocuments } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { DocumentPreview } from "../document-preview";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { listHistoricalArchive, listReceivedServiceNotes, type ArchiveModel, type ArchiveRole } from "../fiscal-data.server";
import { calendarDay, count, dateOnly, formatTaxDocument, money, monthKey, monthLabel, pageParam, paginate, recentMonths } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { EmptyState, Notice, PageHeader, Pagination, Pill } from "../fiscal-ui";
import styles from "../fiscal.module.css";
import {
  ARCHIVE_MODEL_LABELS, ARCHIVE_ROLE_LABELS, COVERAGE_LABELS, RECEIVED_TABS, dfeTotals, parseMonth, parseReceivedTab,
  type ReceivedTab, type ReceivedTotals,
} from "./received-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Notas recebidas · Vila Corada" };

type Search = { aba?: string; mes?: string; q?: string; pagina?: string; modelo?: string; papel?: string; meses?: string };
const PAGE_SIZE = 50;
const MONTH_BATCH = 200;
const MONTH_MAX_BATCHES = 10;

function pageHref(tab: ReceivedTab, search: Search, page: number, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({
    aba: tab, ...(search.mes ? { mes: search.mes } : {}), ...(search.q ? { q: search.q } : {}), ...extra, ...(page > 1 ? { pagina: String(page) } : {}),
  });
  return gestaoPath(`/fiscal/recebidas?${params}`);
}

function Filters({ tab, search, months, children }: { tab: ReceivedTab; search: Search; months: readonly string[]; children?: ReactNode }) {
  return <form className={styles.filters} method="get" action={gestaoPath("/fiscal/recebidas")}>
    <input type="hidden" name="aba" value={tab} />
    <label data-grow="true">Buscar por fornecedor<input type="search" name="q" defaultValue={search.q ?? ""} placeholder="Nome do fornecedor" /></label>
    <label>Mês<select name="mes" defaultValue={parseMonth(search.mes) ?? ""}><option value="">Todos os meses</option>
      {months.map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}</select></label>
    {children}
    <button className={styles.button} type="submit">Filtrar</button>
  </form>;
}

function Totals({ month, totals, noun }: { month: string; totals: ReceivedTotals | { count: number; amountCents: number; cancelled?: number } | null; noun: string }) {
  if (!totals) return null;
  return <dl className={styles.totals} aria-label={`Totais de ${monthLabel(month)}`}>
    <div><dt>{noun} em {monthLabel(month)}</dt><dd>{count(totals.count)}</dd></div>
    <div><dt>Valor total</dt><dd>{money(totals.amountCents)}</dd></div>
    {"cancelled" in totals && totals.cancelled ? <div><dt>Canceladas (fora do total)</dt><dd>{count(totals.cancelled)}</dd></div> : null}
    {"summaries" in totals && totals.summaries ? <div><dt>Ainda só com resumo</dt><dd>{count(totals.summaries)}</dd></div> : null}
  </dl>;
}

async function loadDfeMonth(source: DfeSource, month: string, search: string | undefined) {
  const documents: DfeDocumentSummary[] = [];
  let total = 0;
  for (let page = 1; page <= MONTH_MAX_BATCHES; page += 1) {
    const result = await listDfeDocuments({ source, month, search }, { page, pageSize: MONTH_BATCH });
    if (!result.available) return null;
    documents.push(...result.documents);
    total = result.total;
    if (documents.length >= total || result.documents.length === 0) break;
  }
  return { documents, truncated: documents.length < total };
}

/** Compras (NF-e) e fretes (CT-e) buscados direto na SEFAZ. */
async function DfeTab({ source, search }: { source: DfeSource; search: Search }) {
  const month = parseMonth(search.mes);
  const totalsMonth = month ?? monthKey();
  const requested = pageParam(search.pagina);
  const [monthData, listing] = await Promise.all([
    loadDfeMonth(source, totalsMonth, search.q),
    month ? Promise.resolve(null) : listDfeDocuments({ source, search: search.q }, { page: requested, pageSize: PAGE_SIZE }),
  ]);
  const monthPage = month && monthData ? paginate(monthData.documents, requested, PAGE_SIZE) : null;
  const available = month ? monthData !== null : listing?.available === true;
  const documents = monthPage ? monthPage.items : listing?.documents ?? [];
  const total = monthPage ? monthPage.total : listing?.total ?? 0;
  const page = monthPage ? monthPage.page : listing?.page ?? 1;
  const pageCount = monthPage ? monthPage.pageCount : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const noun = source === "nfe" ? "Notas de compra" : "Notas de frete";
  return <>
    <Filters tab={source} search={search} months={recentMonths(24)} />
    <Totals month={totalsMonth} totals={monthData ? dfeTotals(monthData.documents) : null} noun={noun} />
    {monthData?.truncated ? <div className={styles.panelBody}><Notice tone="warn" title="Mês com muitas notas">Os totais consideram as {count(monthData.documents.length)} notas mais recentes do mês.</Notice></div> : null}
    {!available ? <EmptyState title="Não foi possível consultar agora">As notas guardadas não puderam ser lidas. Isso não significa que elas não existam; atualize a página em instantes.</EmptyState>
      : documents.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Data</th><th>Fornecedor</th><th>Número</th><th className={styles.numeric}>Valor</th><th>Situação</th><th>Conteúdo</th><th><span className={styles.srOnly}>Ações</span></th></tr></thead>
        <tbody>{documents.map(document => {
          const invalid = document.situation === "cancelled" || document.situation === "denied";
          // Nome e CPF de pessoa física não ficam guardados na lista: sem CNPJ, a linha diz isso em vez de "não identificado".
          const supplier = document.issuerName || (document.issuerDocument ? "Fornecedor sem nome na nota" : "Pessoa física ou fornecedor não identificado");
          return <tr key={document.id} className={invalid ? styles.rowMuted : undefined}>
            <td data-label="Data" className={styles.numeric}>{dateOnly(document.issuedAt, "Sem data")}</td>
            <td data-label="Fornecedor"><div><strong>{supplier}</strong>{formatTaxDocument(document.issuerDocument) ? <small>{formatTaxDocument(document.issuerDocument)}</small> : null}</div></td>
            <td data-label="Número" className={styles.numeric}>{document.number ?? "—"}{document.series !== null ? ` / ${document.series}` : ""}</td>
            <td data-label="Valor" className={styles.numeric}><strong>{money(document.amountCents, "Não informado")}</strong></td>
            <td data-label="Situação">{document.situation ? <Pill tone={invalid ? "bad" : "ok"}>{DFE_SITUATION_LABELS[document.situation]}</Pill> : "—"}</td>
            <td data-label="Conteúdo">{document.kind === "full" ? <span className={styles.seal} data-kind="full">Completa</span>
              : document.kind === "summary" ? <span className={styles.seal} data-kind="summary" title="A SEFAZ só liberou os dados principais até agora">Resumo</span>
              : <span className={styles.seal} data-kind="other">—</span>}</td>
            <td data-label=""><div className={styles.actions}>
              {source === "nfe" && document.hasFullXml ? <DocumentPreview path={`/api/fiscal/recebidas/${document.id}/pdf`} title={supplier}
                origin={`Nota de compra${document.number ? ` nº ${document.number}` : ""}`} fileName={`nota-compra-${document.number ?? document.id}.pdf`} xmlAvailable /> : null}
              <a className={styles.buttonQuiet} href={gestaoPath(`/api/fiscal/recebidas/${document.id}/xml`)} download>Baixar XML</a>
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>
      : <EmptyState title={search.q ? "Nenhuma nota para esta busca" : month ? `Nenhuma nota em ${monthLabel(month)}` : "Nenhuma nota guardada ainda"}>
        {search.q ? "Confira o nome do fornecedor ou escolha outro mês."
          : month ? "Escolha outro mês ou veja todos os meses."
          : <>As notas chegam sozinhas quando a busca na SEFAZ está ligada. Veja em <Link className={styles.link} href={fiscalSectionHref("health")}>Situação</Link> quando foi a última atualização.</>}
      </EmptyState>}
    <Pagination page={page} pageCount={pageCount} href={target => pageHref(source, search, target)} label="Páginas das notas recebidas" />
  </>;
}

/** Notas de serviço em que a pousada é quem contratou. */
async function ServiceTab({ search }: { search: Search }) {
  const month = parseMonth(search.mes);
  const totalsMonth = month ?? monthKey();
  const [result, monthOnly] = await Promise.all([
    listReceivedServiceNotes({ month, search: search.q, page: pageParam(search.pagina) }),
    month ? Promise.resolve(null) : listReceivedServiceNotes({ month: totalsMonth, search: search.q }),
  ]);
  const totals = result.state === "ready" && result.totals ? result.totals : monthOnly?.state === "ready" ? monthOnly.totals : null;
  return <>
    <Filters tab="nfse" search={search} months={recentMonths(24)} />
    <Totals month={totalsMonth} totals={totals} noun="Notas de serviço" />
    {result.state === "unavailable" ? <EmptyState title="Não foi possível consultar agora">
      {result.reason === "configuration" ? "Esta consulta ainda não foi ligada neste endereço do sistema. Avise quem cuida do sistema." : "As notas guardadas não puderam ser lidas. Isso não significa que elas não existam; atualize a página em instantes."}
    </EmptyState> : <>
      {result.truncated ? <div className={styles.panelBody}><Notice tone="warn" title="Muitas notas neste filtro">A busca olhou as 300 notas mais recentes. Escolha um mês para ver as demais.</Notice></div> : null}
      {result.notes.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Data</th><th>Fornecedor</th><th>Número</th><th className={styles.numeric}>Valor</th><th>Situação</th><th>Conteúdo</th><th><span className={styles.srOnly}>Ações</span></th></tr></thead>
        <tbody>{result.notes.map(note => {
          const supplier = note.providerName ?? (note.readable ? "Não informado na nota" : "Nome indisponível");
          return <tr key={note.nsu} className={note.cancelled ? styles.rowMuted : undefined}>
            <td data-label="Data" className={styles.numeric}>{dateOnly(note.issuedAt ?? note.receivedAt)}</td>
            <td data-label="Fornecedor"><div><strong>{supplier}</strong>{formatTaxDocument(note.providerDocument) ? <small>{formatTaxDocument(note.providerDocument)}</small> : null}</div></td>
            <td data-label="Número" className={styles.numeric}>{note.number ?? "—"}</td>
            <td data-label="Valor" className={styles.numeric}><strong>{money(note.amountCents, "Não informado")}</strong></td>
            <td data-label="Situação"><Pill tone={note.cancelled ? "bad" : "ok"}>{note.cancelled ? "Cancelada" : "Válida"}</Pill></td>
            <td data-label="Conteúdo"><span className={styles.seal} data-kind={note.readable ? "full" : "other"}>{note.readable ? "Completa" : "Indisponível"}</span></td>
            <td data-label=""><div className={styles.actions}>
              {/* Nota que não pôde ser aberta não tem PDF para mostrar: sem botão que só levaria a um erro. */}
              {note.readable ? <DocumentPreview path={`/api/fiscal/adn/${encodeURIComponent(note.nsu)}/pdf`} title={supplier}
                origin={`Nota de serviço${note.number ? ` nº ${note.number}` : ""}`} fileName={`nota-servico-${note.number ?? note.nsu}.pdf`} />
                : <small>O arquivo desta nota não pôde ser aberto agora.</small>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div> : <EmptyState title={search.q ? "Nenhuma nota para esta busca" : month ? `Nenhuma nota de serviço em ${monthLabel(month)}` : "Nenhuma nota de serviço guardada ainda"}>
        {search.q ? "Confira o nome do fornecedor ou escolha outro mês." : month ? "Escolha outro mês ou veja todos os meses."
          : <>As notas chegam sozinhas quando a busca está ligada. Veja em <Link className={styles.link} href={fiscalSectionHref("health")}>Situação</Link> quando foi a última atualização.</>}
      </EmptyState>}
      <Pagination page={result.page} pageCount={result.pageCount} href={target => pageHref("nfse", search, target)} label="Páginas das notas de serviço" />
    </>}
  </>;
}

/** Documentos importados antes da busca direta na SEFAZ (origem: exportações do SIEG), preservados para consulta. */
async function ArchiveTab({ search }: { search: Search }) {
  const model: ArchiveModel = search.modelo === "NFE" || search.modelo === "CTE" ? search.modelo : "all";
  const role: ArchiveRole = search.papel === "issuer" || search.papel === "recipient" || search.papel === "other" ? search.papel : "all";
  const month = parseMonth(search.mes);
  const result = await listHistoricalArchive({ model, role, period: month, search: search.q, page: pageParam(search.pagina) });
  if (result.state === "unavailable") return <EmptyState title="Arquivo indisponível agora">
    {result.reason === "configuration" ? "Esta consulta ainda não foi ligada neste endereço do sistema. Avise quem cuida do sistema." : "Os documentos guardados não puderam ser lidos. Atualize a página em instantes."}
  </EmptyState>;
  const months = result.coverage.map(row => row.period).sort().reverse();
  const periods = buildSiegPeriodCoverage(result.coverage, monthKey()).filter(period => period.status !== "not_collected" || period.period <= (months[0] ?? ""));
  const extra = { ...(model !== "all" ? { modelo: model } : {}), ...(role !== "all" ? { papel: role } : {}) };
  return <>
    <Filters tab="arquivo" search={search} months={months}>
      <label>Tipo<select name="modelo" defaultValue={model === "all" ? "" : model}><option value="">Compras e fretes</option><option value="NFE">Compras (NF-e)</option><option value="CTE">Fretes (CT-e)</option></select></label>
      <label>Vínculo<select name="papel" defaultValue={role === "all" ? "" : role}><option value="">Todos</option><option value="recipient">Recebidas</option><option value="issuer">Emitidas pela pousada</option><option value="other">Outro vínculo</option></select></label>
    </Filters>
    {month ? <Totals month={month} totals={result.totals} noun="Documentos" /> : null}
    {result.entries.length ? <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>Data</th><th>Fornecedor</th><th>Tipo</th><th className={styles.numeric}>Valor</th><th>Conteúdo</th><th><span className={styles.srOnly}>Ações</span></th></tr></thead>
      <tbody>{result.entries.map(entry => {
        const supplier = entry.supplier_name || "Fornecedor não identificado";
        return <tr key={entry.id}>
          <td data-label="Data" className={styles.numeric}>{dateOnly(entry.issued_at, "Sem data")}</td>
          <td data-label="Fornecedor"><div><strong>{supplier}</strong><small>Documento final {entry.access_key_suffix}</small></div></td>
          <td data-label="Tipo"><div>{ARCHIVE_MODEL_LABELS[entry.model] ?? entry.model}<small>{ARCHIVE_ROLE_LABELS[entry.company_role] ?? "Vínculo a conferir"}</small></div></td>
          <td data-label="Valor" className={styles.numeric}><strong>{money(entry.note_amount_cents, "Não informado")}</strong></td>
          <td data-label="Conteúdo"><span className={styles.seal} data-kind="full">Completa</span></td>
          <td data-label=""><div className={styles.actions}>
            {entry.pdf_available ? <DocumentPreview path={`/api/fiscal/sieg/${entry.id}/pdf`} title={supplier} origin="Arquivo histórico" fileName={`documento-fiscal-${entry.access_key_suffix}.pdf`} xmlAvailable /> : null}
            <a className={styles.buttonQuiet} href={gestaoPath(`/api/fiscal/sieg/${entry.id}/xml`)} download>Baixar XML</a>
          </div></td>
        </tr>;
      })}</tbody>
    </table></div> : <EmptyState title="Nenhum documento nesta seleção">Ajuste a busca, o mês, o tipo ou o vínculo.</EmptyState>}
    <Pagination page={result.page} pageCount={result.pageCount} href={target => pageHref("arquivo", search, target, extra)} label="Páginas do arquivo histórico" />
    <details className={styles.details} open={search.meses === "abertos"}>
      <summary>Meses importados neste arquivo</summary>
      <div className={styles.detailsBody}>
        <p>Este arquivo veio de exportações mensais do serviço SIEG, feitas antes de o sistema buscar as notas direto na SEFAZ. Ele não recebe documentos novos; serve para consultar o passado.</p>
        {periods.length ? <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Mês</th><th>Situação</th><th>Documentos</th><th>Importado até</th></tr></thead>
          <tbody>{periods.map(period => <tr key={period.period}>
            <td data-label="Mês"><strong>{monthLabel(period.period)}</strong></td>
            <td data-label="Situação"><Pill tone={COVERAGE_LABELS[period.status].tone}>{COVERAGE_LABELS[period.status].label}</Pill></td>
            <td data-label="Documentos" className={styles.numeric}>{period.sourceRows === null ? "—" : `${count(period.importedRows ?? 0)} de ${count(period.sourceRows)}`}</td>
            <td data-label="Importado até" className={styles.numeric}>{calendarDay(period.cutoffDate)}</td>
          </tr>)}</tbody>
        </table></div> : <p>Nenhum mês foi importado.</p>}
      </div>
    </details>
  </>;
}

export default async function ReceivedNotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  triggerFiscalCollection();
  const tab = parseReceivedTab(search.aba);
  const current = RECEIVED_TABS.find(item => item.key === tab)!;
  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal · Notas recebidas" title="Notas recebidas"
      lead="Notas que outras empresas emitiram para a pousada: compras, fretes e serviços. O sistema busca na SEFAZ e guarda o arquivo original de cada uma.">
      <Link className={styles.buttonSecondary} href={fiscalSectionHref("health")}>Quando foi a última atualização?</Link>
    </PageHeader>
    <Notice title="Cupons de compra (NFC-e) não aparecem aqui">
      A SEFAZ não disponibiliza para download os cupons que outras lojas emitem para a pousada. As notas de consumo que a pousada emite ficam em <Link href={fiscalSectionHref("issued")}>Notas emitidas</Link>.
    </Notice>
    <nav className={styles.tabs} aria-label="Tipo de nota recebida">
      {RECEIVED_TABS.map(item => <Link key={item.key} href={gestaoPath(`/fiscal/recebidas?aba=${item.key}`)} aria-current={item.key === tab ? "page" : undefined}>{item.label}</Link>)}
    </nav>
    <section className={styles.panel} aria-labelledby="recebidas-lista">
      <div className={styles.panelHead}><div><h2 id="recebidas-lista">{current.label}</h2><p>{current.hint}</p></div></div>
      {tab === "arquivo" ? <ArchiveTab search={search} /> : tab === "nfse" ? <ServiceTab search={search} /> : <DfeTab source={tab} search={search} />}
    </section>
    <p className={styles.footnote}>
      “Resumo” quer dizer que a SEFAZ só liberou os dados principais da nota (fornecedor, valor e data); a nota completa chega depois, sozinha, e então dá para ver o PDF.
      “Completa” traz todos os itens. Nota recebida não significa despesa paga: o pagamento é controlado no Financeiro.
    </p>
  </div>;
}
