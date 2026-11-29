import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getFiscalOverview, type FiscalTab } from "@/gestao/lib/integrations/fiscal/fiscal-overview.server";
import type { InvoiceArchiveEntry } from "@/gestao/lib/integrations/fiscal/invoice-archive";
import { getInvoiceArchive, getIssuedInvoiceParticipants } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { listInvoices } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { nfceIssuanceEnabled, nfceIssuanceEnvironment } from "@/gestao/lib/integrations/fiscal/nfce-config.server";
import type { NfceDocumentSummary, NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { listNfceDocuments, nfceReadEnvironment } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { getStaysHospitalitySnapshotForPage } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { DocumentPreview } from "../document-preview";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { count, dateTime, money, monthLabel, pageParam, paginate, plural, recentMonths } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { EmptyState, Notice, PageHeader, Pagination } from "../fiscal-ui";
import styles from "../fiscal.module.css";
import { IssuedNoteRowView } from "./issued-note-row";
import {
  ISSUED_STATE_FILTERS, consumptionRows, filterIssuedNotes, issuedPeriod, issuedTotals, lodgingRows, parseIssuedFilters,
  searchesNames, type IssuedNoteRow,
} from "./issued-notes";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Notas emitidas · Vila Corada" };

type Search = { tipo?: string; estado?: string; q?: string; periodo?: string; pagina?: string; origem?: string; ambiente?: string };
const PAGE_SIZE = 50;
const NFCE_BATCH = 200;
const NFCE_MAX_BATCHES = 5;
/** Quantas notas de hospedagem a busca por nome abre para ler a quem foram emitidas (em blocos de 50). */
const NAME_SEARCH_LIMIT = 300;
const PARTICIPANT_BLOCK = 50;

async function loadConsumptionNotes(period: { from: string | null; to: string | null }, environment: NfceEnvironment) {
  const documents: NfceDocumentSummary[] = [];
  let total = 0;
  for (let page = 1; page <= NFCE_MAX_BATCHES; page += 1) {
    const result = await listNfceDocuments({ environment, from: period.from ?? undefined, to: period.to ?? undefined, page, pageSize: NFCE_BATCH });
    if (!result.available) return { available: false, documents: [] as NfceDocumentSummary[], truncated: false };
    documents.push(...result.documents);
    total = result.total;
    if (documents.length >= total || result.documents.length === 0) break;
  }
  return { available: true, documents, truncated: documents.length < total };
}

/** Quantas notas de teste existem ao todo, só para o número da aba. null = não foi possível contar. */
async function countTestNotes(): Promise<number | null> {
  const result = await listNfceDocuments({ environment: "homologation", pageSize: 1 });
  return result.available ? result.total : null;
}

/**
 * Preenche, nas linhas pedidas, o hóspede da reserva e para quem a nota de hospedagem foi emitida. O nome de quem
 * recebeu a nota vem só do arquivo da própria nota (nunca da reserva); CPF e CNPJ não são lidos para a tela.
 * Linha sem leitura fica com o campo ausente, e a tela diz "indisponível", nunca "sem identificação".
 */
async function withNames(rows: readonly IssuedNoteRow[], entries: ReadonlyMap<number, InvoiceArchiveEntry>, knownGuests: ReadonlyMap<string, string>): Promise<IssuedNoteRow[]> {
  const unnamed = [...new Set(rows.flatMap(row => row.reservationExternalId && !knownGuests.has(row.reservationExternalId) ? [row.reservationExternalId] : []))];
  const archived = [...new Map(rows.flatMap(row => {
    const entry = row.archiveEventId === null ? undefined : entries.get(row.archiveEventId);
    return entry ? [[entry.id, entry] as const] : [];
  })).values()];
  const blocks: InvoiceArchiveEntry[][] = [];
  for (let start = 0; start < archived.length; start += PARTICIPANT_BLOCK) blocks.push(archived.slice(start, start + PARTICIPANT_BLOCK));
  const noGuests: ReadonlyMap<string, string> = new Map();
  const [stored, participantBlocks] = await Promise.all([
    unnamed.length ? listReservationCardReadModels(unnamed).then(result => result.guestNames).catch(() => noGuests) : noGuests,
    Promise.all(blocks.map(block => getIssuedInvoiceParticipants(block))),
  ]);
  const recipients = new Map(participantBlocks.flatMap(block => [...block.entries()]));
  return rows.map(row => {
    const guestName = row.reservationExternalId ? knownGuests.get(row.reservationExternalId) ?? stored.get(row.reservationExternalId) ?? null : null;
    const participants = row.archiveEventId === null ? undefined : recipients.get(row.archiveEventId);
    return { ...row, guestName, ...(participants ? { recipientName: participants.recipientName } : {}) };
  });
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
      {result.reason === "configuration" ? "Esta consulta ainda não foi ligada neste endereço do sistema. Avise quem cuida do sistema." : "Não foi possível ler o arquivo de notas. Isso não significa que não existam notas; tente de novo em instantes."}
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
        </table></div> : <EmptyState title={tab === "issued" ? "Nenhuma nota de serviço vista no portal" : "Nenhum aviso recebido do portal"}>
          {result.synced ? "A última atualização não trouxe nenhum registro deste tipo. Se você esperava ver algum, confira em Situação se a busca está ligada."
            : "A primeira atualização ainda não aconteceu. Abra Situação e clique em “Atualizar agora”."}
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
  // Nota de verdade é só a que está gravada como produção, qualquer que seja o ambiente ligado hoje.
  const [archive, invoiceStore, source, consumption, testTotal, canWrite] = await Promise.all([
    filters.test ? null : getInvoiceArchive(), filters.test ? null : listInvoices(), getStaysHospitalitySnapshotForPage(),
    loadConsumptionNotes(period, filters.test ? "homologation" : "production"), filters.test ? null : countTestNotes(),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))),
  ]);
  const reservations = source.state === "connected" ? source.reservations : [];
  const references = new Map(reservations.map(reservation => [reservation.externalId, reservation.reference] as const));
  const knownGuests = new Map(reservations.flatMap(reservation => reservation.primaryGuestName ? [[reservation.externalId, reservation.primaryGuestName] as const] : []));
  const lodgingAvailable = filters.test || (archive?.state === "ready" && invoiceStore?.available === true);
  const entries = new Map((archive?.state === "ready" ? archive.entries : []).map(entry => [entry.id, entry] as const));
  const all = [
    ...(archive?.state === "ready" && invoiceStore?.available ? lodgingRows(archive.entries, [...invoiceStore.invoices.values()], references) : []),
    ...consumptionRows(consumption.documents),
  ];
  // Busca com letras também procura no hóspede e em quem recebeu a nota: os nomes são lidos antes de filtrar.
  const byName = searchesNames(filters.search);
  const candidates = filterIssuedNotes(all, { ...filters, search: "" });
  const lodgingCandidates = candidates.filter(row => row.archiveEventId !== null);
  const searched = byName ? await withNames([...candidates.filter(row => row.archiveEventId === null), ...lodgingCandidates.slice(0, NAME_SEARCH_LIMIT)], entries, knownGuests) : null;
  const rows = filterIssuedNotes(searched ? [...searched, ...lodgingCandidates.slice(NAME_SEARCH_LIMIT)] : all, filters);
  const totals = issuedTotals(rows);
  const pageData = paginate(rows, pageParam(search.pagina), PAGE_SIZE);
  const visible = searched ? pageData.items : await withNames(pageData.items, entries, knownGuests);
  const environment = nfceReadEnvironment();
  // Cancelar exige a emissão ligada no mesmo ambiente da nota; a linha decide com isto (e o servidor confere de novo).
  const issuing = { enabled: nfceIssuanceEnabled(), environment: nfceIssuanceEnvironment() };
  const query = (page: number) => new URLSearchParams({
    ...(filters.test ? { ambiente: "teste" } : filters.kind ? { tipo: filters.kind } : {}), ...(filters.state ? { estado: filters.state } : {}),
    ...(search.q ? { q: search.q } : {}), ...(period.key ? { periodo: period.key } : {}), ...(page > 1 ? { pagina: String(page) } : {}),
  });
  const href = (page: number) => { const params = query(page); return gestaoPath(`/fiscal/emitidas${params.size ? `?${params}` : ""}`); };
  const tabHref = (test: boolean) => gestaoPath(`/fiscal/emitidas${test ? "?ambiente=teste" : ""}`);
  const periodWords = period.key === "tudo" ? "de todo o período" : period.key ? `de ${monthLabel(period.key)}` : "dos últimos 90 dias";

  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal · Notas emitidas" title="Notas emitidas"
      lead="Todas as notas que a pousada emitiu por este sistema: hospedagem (NFS-e) e consumo do bar e do frigobar (NFC-e), numa lista só. As notas de teste ficam numa aba separada.">
      <Link className={styles.buttonSecondary} href={fiscalSectionHref("issue")}>Emitir notas pendentes</Link>
    </PageHeader>
    <nav className={styles.tabs} aria-label="Notas de verdade ou de teste">
      <Link href={tabHref(false)} aria-current={filters.test ? undefined : "page"}>Notas emitidas</Link>
      <Link href={tabHref(true)} aria-current={filters.test ? "page" : undefined}>Notas de teste
        {typeof testTotal === "number" ? <span className={styles.tabCount}>{count(testTotal)}</span> : null}</Link>
    </nav>
    {filters.test ? <Notice tone="warn" title="Estas notas são de teste">
      Foram emitidas no ambiente de teste da SEFAZ e não têm valor fiscal. Não contam como nota emitida em nenhuma tela nem nos totais. Servem para conferir o funcionamento antes de emitir de verdade.
    </Notice> : environment === "homologation" ? <Notice tone="warn" title="A nota de consumo está em ambiente de teste">
      As notas de consumo emitidas agora são de teste e aparecem só na aba “Notas de teste”. Esta lista mostra apenas notas com valor fiscal.
    </Notice> : null}
    {!lodgingAvailable || !consumption.available ? <Notice tone="warn" title="Lista incompleta">
      {!lodgingAvailable && !consumption.available ? "As notas não puderam ser consultadas agora."
        : !lodgingAvailable ? "As notas de hospedagem não puderam ser consultadas agora; a lista mostra só as de consumo."
        : filters.test ? "As notas de teste não puderam ser consultadas agora."
        : "As notas de consumo não puderam ser consultadas agora; a lista mostra só as de hospedagem."} Isso não significa que elas não existam. Atualize a página em instantes.
    </Notice> : null}
    {consumption.truncated ? <Notice tone="warn" title="Período com muitas notas">Foram carregadas as {count(consumption.documents.length)} notas de consumo mais recentes. Escolha um mês para ver as demais.</Notice> : null}
    {byName && lodgingCandidates.length > NAME_SEARCH_LIMIT ? <Notice tone="warn" title="Busca por nome em parte das notas">
      A busca por nome de quem recebeu a nota olhou as {count(NAME_SEARCH_LIMIT)} notas de hospedagem mais recentes da seleção. Escolha um mês para procurar nas demais.
    </Notice> : null}
    {source.state !== "connected" && lodgingAvailable ? <Notice title="Reservas indisponíveis no momento">As notas de hospedagem aparecem sem o código da reserva até a consulta de reservas voltar.</Notice> : null}

    <section className={styles.panel} aria-labelledby="emitidas-lista">
      <div className={styles.panelHead}><div><h2 id="emitidas-lista">{filters.test ? "Notas de teste" : "Notas"} {periodWords}</h2>
        <p>{plural(rows.length, "nota")} nesta visão</p></div></div>
      <form className={styles.filters} method="get" action={gestaoPath("/fiscal/emitidas")}>
        {filters.test ? <input type="hidden" name="ambiente" value="teste" /> : null}
        <label data-grow="true">Buscar por número, reserva ou nome<input type="search" name="q" defaultValue={search.q ?? ""} placeholder="Número da nota, código da reserva, hóspede ou quem recebeu a nota" /></label>
        {filters.test ? null : <label>Tipo<select name="tipo" defaultValue={filters.kind}><option value="">Hospedagem e consumo</option><option value="nfse">Hospedagem (NFS-e)</option><option value="nfce">Consumo (NFC-e)</option></select></label>}
        <label>Situação<select name="estado" defaultValue={filters.state}>{ISSUED_STATE_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        <label>Período<select name="periodo" defaultValue={period.key}><option value="">Últimos 90 dias</option>
          {recentMonths(18).map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}<option value="tudo">Tudo</option></select></label>
        <button className={styles.button} type="submit">Filtrar</button>
      </form>
      {filters.test ? <dl className={styles.totals}>
        <div><dt>Notas de teste nesta visão</dt><dd>{count(totals.test)}</dd></div>
        <div><dt>Valor fiscal</dt><dd>Nenhum</dd></div>
      </dl> : <dl className={styles.totals}>
        <div><dt>Notas de hospedagem emitidas</dt><dd>{count(totals.nfse.issued)} · {money(totals.nfse.issuedCents)}</dd></div>
        <div><dt>Notas de consumo emitidas</dt><dd>{count(totals.nfce.issued)} · {money(totals.nfce.issuedCents)}</dd></div>
        <div><dt>Notas canceladas</dt><dd>{count(totals.nfse.cancelled + totals.nfce.cancelled)}</dd></div>
        <div><dt>Notas que pedem atenção</dt><dd>{count(totals.nfse.attention + totals.nfce.attention)}</dd></div>
      </dl>}
      {visible.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th>Tipo</th><th>Número</th><th>Data</th><th>Reserva e hóspede</th><th>Para quem</th><th className={styles.numeric}>Valor</th><th>Situação</th><th><span className={styles.srOnly}>Ações</span></th></tr></thead>
        <tbody>{visible.map(row => <IssuedNoteRowView key={row.key} row={row} canWrite={canWrite} issuing={issuing} />)}</tbody>
      </table></div> : <EmptyState title={filters.test ? "Nenhuma nota de teste nesta seleção" : "Nenhuma nota nesta seleção"}>
        {all.length ? "Ajuste a busca, a situação ou o período para ver outras notas."
          : filters.test ? "Notas de teste só aparecem enquanto a nota de consumo estiver no ambiente de teste. Se nenhuma foi emitida, não há o que mostrar."
          : "As notas emitidas por este sistema aparecem aqui assim que a primeira for autorizada. Para emitir, abra “Emitir notas”."}
      </EmptyState>}
      <Pagination page={pageData.page} pageCount={pageData.pageCount} href={href} label="Páginas das notas emitidas" />
      {filters.test ? null : <details className={styles.details}>
        <summary>Conferir com o portal nacional de notas de serviço</summary>
        <div className={styles.detailsBody}>
          <p>O portal nacional também mostra notas de serviço emitidas em nome da pousada fora deste sistema e os avisos de cancelamento. Use para conferir se alguma nota não passou por aqui.</p>
          <p><Link className={styles.link} href={gestaoPath("/fiscal/emitidas?origem=portal")}>Abrir a conferência com o portal</Link></p>
        </div>
      </details>}
    </section>
    <p className={styles.footnote}>
      Nota cancelada continua na lista para consulta e não conta nos totais de emitidas. A nota de hospedagem é cancelada no portal nacional e conferida na página da reserva; a nota de consumo é cancelada aqui, com motivo, por um administrador.
      “Para quem” mostra o nome que está na própria nota; CPF e CNPJ não aparecem nesta lista.
      {canWrite ? "" : " Seu acesso permite consultar; cancelar, consultar resposta e baixar o XML da nota de hospedagem exigem um administrador."}
    </p>
  </div>;
}
