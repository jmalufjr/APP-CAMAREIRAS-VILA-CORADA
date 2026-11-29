import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getFiscalOverview, type FiscalTab } from "@/gestao/lib/integrations/fiscal/fiscal-overview.server";
import { getInvoiceArchive } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { listInvoices } from "@/gestao/lib/integrations/fiscal/invoice.server";
import type { NfceDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { listNfceDocuments, nfceReadEnvironment } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { getStaysHospitalitySnapshotForPage } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { DocumentPreview } from "../document-preview";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { count, dateTime, money, monthLabel, pageParam, paginate, plural, recentMonths } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { EmptyState, Notice, PageHeader, Pagination, StatePill } from "../fiscal-ui";
import styles from "../fiscal.module.css";
import {
  ISSUED_KIND_CODES, ISSUED_KIND_LABELS, ISSUED_STATE_FILTERS, consumptionRows, filterIssuedNotes, issuedPeriod, issuedTotals,
  lodgingRows, parseIssuedFilters, type IssuedNoteRow,
} from "./issued-notes";
import { NfceActions } from "./nfce-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Notas emitidas · Vila Corada" };

type Search = { tipo?: string; estado?: string; q?: string; periodo?: string; pagina?: string; origem?: string };
const PAGE_SIZE = 50;
const NFCE_BATCH = 200;
const NFCE_MAX_BATCHES = 5;

async function loadConsumptionNotes(period: { from: string | null; to: string | null }) {
  const documents: NfceDocumentSummary[] = [];
  let total = 0;
  for (let page = 1; page <= NFCE_MAX_BATCHES; page += 1) {
    const result = await listNfceDocuments({ from: period.from ?? undefined, to: period.to ?? undefined, page, pageSize: NFCE_BATCH });
    if (!result.available) return { available: false, documents: [] as NfceDocumentSummary[], truncated: false };
    documents.push(...result.documents);
    total = result.total;
    if (documents.length >= total || result.documents.length === 0) break;
  }
  return { available: true, documents, truncated: documents.length < total };
}

function NoteRow({ row, canWrite }: { row: IssuedNoteRow; canWrite: boolean }) {
  const reservationHref = row.reservationReference ? gestaoPath(`/reservas/${encodeURIComponent(row.reservationReference)}#notas-fiscais`) : null;
  return <tr className={row.state === "cancelled" ? styles.rowMuted : undefined}>
    <td data-label="Tipo"><div><span className={styles.kind} data-kind={row.kind}>{ISSUED_KIND_CODES[row.kind]}</span><small>{ISSUED_KIND_LABELS[row.kind]}</small></div></td>
    <td data-label="Número"><div><strong className={styles.numeric}>{row.number ?? "—"}</strong>{row.series !== null ? <small>Série {row.series}</small> : null}</div></td>
    <td data-label="Data" className={styles.numeric}>{dateTime(row.date)}</td>
    <td data-label="Reserva">{reservationHref ? <Link className={styles.link} href={reservationHref}>{row.reservationReference}</Link> : "—"}</td>
    <td data-label="Valor" className={styles.numeric}><strong>{money(row.amountCents)}</strong></td>
    <td data-label="Situação"><div><StatePill state={row.state} />
      {row.detail ? <small>{row.detail}</small> : null}
      {!row.current ? <small>Nota anterior da mesma reserva</small> : null}</div></td>
    <td data-label=""><div className={styles.actions}>
      {row.kind === "nfce" ? <NfceActions id={row.id} number={row.number ?? "—"} state={row.state} canWrite={canWrite} />
        : <>
          {row.number && (row.state === "issued" || row.state === "cancelled") ? <DocumentPreview
            path={`/api/reservations/invoices/${encodeURIComponent(row.id)}/pdf?number=${encodeURIComponent(row.number)}`}
            title={`Nota de hospedagem nº ${row.number}${row.state === "cancelled" ? " (cancelada)" : ""}`}
            origin="Nota de hospedagem emitida pela pousada" fileName={`nota-hospedagem-${row.number}.pdf`} /> : null}
          {reservationHref && row.current && row.state !== "cancelled" ? <Link className={styles.buttonQuiet} href={reservationHref}>
            {row.state === "issued" ? "Cancelar ou conferir" : "Resolver na reserva"}</Link> : null}
        </>}
    </div></td>
  </tr>;
}

/** Conferência com o portal nacional: notas de serviço em nome da pousada que a distribuição nacional mostra. */
async function PortalView({ search }: { search: Search }) {
  const tab: FiscalTab = search.tipo === "eventos" ? "events" : "issued";
  const result = await getFiscalOverview(tab, pageParam(search.pagina), true);
  const href = (target: FiscalTab, page = 1) => gestaoPath(`/fiscal/emitidas?${new URLSearchParams({
    origem: "portal", ...(target === "events" ? { tipo: "eventos" } : {}), ...(page > 1 ? { pagina: String(page) } : {}),
  })}`);
  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal · Notas emitidas" title="Conferência com o portal nacional"
      lead="Notas de serviço em nome da pousada que o portal nacional distribui, inclusive as emitidas fora deste sistema. Serve para conferir se há alguma nota que não passou por aqui.">
      <Link className={styles.buttonSecondary} href={fiscalSectionHref("issued")}>Voltar para as notas emitidas</Link>
    </PageHeader>
    {result.state === "unavailable" ? <Notice tone="warn" title="Consulta indisponível agora">
      {result.reason === "configuration" ? "A conexão com o banco ainda não está configurada neste ambiente." : "Não foi possível ler o arquivo de notas. Isso não significa que não existam notas; tente de novo em instantes."}
    </Notice> : <>
      <nav className={styles.tabs} aria-label="O que conferir">
        <Link href={href("issued")} aria-current={tab === "issued" ? "page" : undefined}>Notas emitidas <span className={styles.tabCount}>{count(result.counts.issued)}</span></Link>
        <Link href={href("events")} aria-current={tab === "events" ? "page" : undefined}>Cancelamentos e alterações <span className={styles.tabCount}>{count(result.counts.events)}</span></Link>
      </nav>
      <section className={styles.panel} aria-labelledby="portal-lista">
        <div className={styles.panelHead}><div><h2 id="portal-lista">{tab === "issued" ? "Notas de serviço vistas no portal" : "Avisos recebidos do portal"}</h2>
          <p>{result.synced ? `Última atualização: ${dateTime(result.lastCheckedAt)}` : "Ainda não houve nenhuma atualização. Uma lista vazia não quer dizer que não existam notas."}</p></div>
          <Link className={styles.link} href={fiscalSectionHref("health")}>Ver a situação da atualização</Link></div>
        {result.entries.length ? <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Documento</th><th>Recebido em</th><th>Quem prestou</th><th>Para quem</th><th><span className={styles.srOnly}>Ação</span></th></tr></thead>
          <tbody>{result.entries.map(entry => <tr key={entry.nsu}>
            <td data-label="Documento"><div><strong>{entry.documentType === "EVENTO" ? "Aviso" : "Nota de serviço"}</strong>
              <small>{entry.eventType ? entry.eventType.replaceAll("_", " ").toLocaleLowerCase("pt-BR") : `Registro nº ${entry.nsu}`}</small></div></td>
            <td data-label="Recebido em" className={styles.numeric}>{dateTime(entry.generatedAt)}</td>
            <td data-label="Quem prestou">{entry.documentType === "NFSE" ? entry.participants?.providerName ?? "Nome indisponível" : "—"}</td>
            <td data-label="Para quem">{entry.documentType === "NFSE" ? entry.participants?.recipientName ?? "Não informado na nota" : "—"}</td>
            <td data-label=""><div className={styles.actions}>{entry.documentType === "NFSE"
              ? <DocumentPreview path={`/api/fiscal/adn/${encodeURIComponent(entry.nsu)}/pdf`} title={`Nota de serviço · registro ${entry.nsu}`} origin="Portal nacional de notas de serviço" fileName={`nota-servico-${entry.nsu}.pdf`} />
              : null}</div></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState title="Nada para mostrar aqui">
          {result.synced ? "Nenhum registro deste tipo foi recebido até agora." : "A primeira atualização ainda não aconteceu. Veja em Situação como iniciar."}
        </EmptyState>}
        <Pagination page={result.page} pageCount={result.pageCount} href={page => href(tab, page)} label="Páginas da conferência" />
      </section>
    </>}
  </div>;
}

export default async function IssuedNotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  triggerFiscalCollection();
  if (search.origem === "portal") return <PortalView search={search} />;

  const period = issuedPeriod(search.periodo);
  const filters = parseIssuedFilters(search, period);
  const [archive, invoiceStore, source, consumption, canWrite] = await Promise.all([
    getInvoiceArchive(), listInvoices(), getStaysHospitalitySnapshotForPage(), loadConsumptionNotes(period),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))),
  ]);
  const references = new Map(source.state === "connected" ? source.reservations.map(reservation => [reservation.externalId, reservation.reference] as const) : []);
  const lodgingAvailable = archive.state === "ready" && invoiceStore.available;
  const all = [
    ...(archive.state === "ready" && invoiceStore.available ? lodgingRows(archive.entries, [...invoiceStore.invoices.values()], references) : []),
    ...consumptionRows(consumption.documents),
  ];
  const rows = filterIssuedNotes(all, filters);
  const totals = issuedTotals(rows);
  const pageData = paginate(rows, pageParam(search.pagina), PAGE_SIZE);
  const environment = nfceReadEnvironment();
  const query = (page: number) => new URLSearchParams({
    ...(filters.kind ? { tipo: filters.kind } : {}), ...(filters.state ? { estado: filters.state } : {}),
    ...(search.q ? { q: search.q } : {}), ...(period.key ? { periodo: period.key } : {}), ...(page > 1 ? { pagina: String(page) } : {}),
  });
  const href = (page: number) => { const params = query(page); return gestaoPath(`/fiscal/emitidas${params.size ? `?${params}` : ""}`); };
  const periodTitle = period.key === "tudo" ? "Notas de todo o período" : period.key ? `Notas de ${monthLabel(period.key)}` : "Notas dos últimos 90 dias";

  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal · Notas emitidas" title="Notas emitidas"
      lead="Todas as notas que a pousada emitiu por este sistema: hospedagem (NFS-e) e consumo do bar e do frigobar (NFC-e), numa lista só.">
      <Link className={styles.buttonSecondary} href={fiscalSectionHref("issue")}>Emitir notas pendentes</Link>
    </PageHeader>
    {environment === "homologation" ? <Notice tone="warn" title="Notas de consumo em ambiente de teste">
      A lista mostra as notas de consumo emitidas em teste, sem valor fiscal.
    </Notice> : null}
    {!lodgingAvailable || !consumption.available ? <Notice tone="warn" title="Lista incompleta">
      {!lodgingAvailable && !consumption.available ? "As notas não puderam ser consultadas agora."
        : !lodgingAvailable ? "As notas de hospedagem não puderam ser consultadas agora; a lista mostra só as de consumo."
        : "As notas de consumo não puderam ser consultadas agora; a lista mostra só as de hospedagem."} Isso não significa que elas não existam. Atualize a página em instantes.
    </Notice> : null}
    {consumption.truncated ? <Notice tone="warn" title="Período com muitas notas">Foram carregadas as {count(consumption.documents.length)} notas de consumo mais recentes. Escolha um mês para ver as demais.</Notice> : null}
    {source.state !== "connected" && lodgingAvailable ? <Notice title="Reservas indisponíveis no momento">As notas de hospedagem aparecem sem o código da reserva até a consulta de reservas voltar.</Notice> : null}

    <section className={styles.panel} aria-labelledby="emitidas-lista">
      <div className={styles.panelHead}><div><h2 id="emitidas-lista">{periodTitle}</h2>
        <p>{plural(rows.length, "nota")} nesta visão</p></div></div>
      <form className={styles.filters} method="get" action={gestaoPath("/fiscal/emitidas")}>
        <label data-grow="true">Buscar por número ou reserva<input type="search" name="q" defaultValue={search.q ?? ""} placeholder="Número da nota ou código da reserva" /></label>
        <label>Tipo<select name="tipo" defaultValue={filters.kind}><option value="">Hospedagem e consumo</option><option value="nfse">Hospedagem (NFS-e)</option><option value="nfce">Consumo (NFC-e)</option></select></label>
        <label>Situação<select name="estado" defaultValue={filters.state}>{ISSUED_STATE_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        <label>Período<select name="periodo" defaultValue={period.key}><option value="">Últimos 90 dias</option>
          {recentMonths(18).map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}<option value="tudo">Tudo</option></select></label>
        <button className={styles.button} type="submit">Filtrar</button>
      </form>
      <dl className={styles.totals}>
        <div><dt>Hospedagem emitidas</dt><dd>{count(totals.nfse.issued)} · {money(totals.nfse.issuedCents)}</dd></div>
        <div><dt>Consumo emitidas</dt><dd>{count(totals.nfce.issued)} · {money(totals.nfce.issuedCents)}</dd></div>
        <div><dt>Canceladas</dt><dd>{count(totals.nfse.cancelled + totals.nfce.cancelled)}</dd></div>
        <div><dt>Pedem atenção</dt><dd>{count(totals.nfse.attention + totals.nfce.attention)}</dd></div>
      </dl>
      {pageData.items.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Tipo</th><th>Número</th><th>Data</th><th>Reserva</th><th className={styles.numeric}>Valor</th><th>Situação</th><th><span className={styles.srOnly}>Ações</span></th></tr></thead>
        <tbody>{pageData.items.map(row => <NoteRow key={row.key} row={row} canWrite={canWrite} />)}</tbody>
      </table></div> : <EmptyState title="Nenhuma nota nesta seleção">
        {all.length ? "Ajuste a busca, a situação ou o período para ver outras notas." : "As notas emitidas por este sistema aparecem aqui assim que a primeira for autorizada."}
      </EmptyState>}
      <Pagination page={pageData.page} pageCount={pageData.pageCount} href={href} label="Páginas das notas emitidas" />
      <details className={styles.details}>
        <summary>Conferir com o portal nacional de notas de serviço</summary>
        <div className={styles.detailsBody}>
          <p>O portal nacional também mostra notas de serviço emitidas em nome da pousada fora deste sistema e os avisos de cancelamento. Use para conferir se alguma nota não passou por aqui.</p>
          <p><Link className={styles.link} href={gestaoPath("/fiscal/emitidas?origem=portal")}>Abrir a conferência com o portal</Link></p>
        </div>
      </details>
    </section>
    <p className={styles.footnote}>
      Nota cancelada continua na lista para consulta e não conta nos totais de emitidas. A nota de hospedagem é cancelada no portal nacional e conferida na página da reserva; a nota de consumo é cancelada aqui, com motivo, por um administrador.
      {canWrite ? "" : " Seu acesso permite consultar; cancelar e consultar resposta exigem um administrador."}
    </p>
  </div>;
}
