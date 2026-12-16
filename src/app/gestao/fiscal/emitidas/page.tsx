import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { notePaymentTotals, type NotePayment } from "@/gestao/lib/finance/note-payment-state";
import { listNotePayments } from "@/gestao/lib/finance/note-payments.server";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getFiscalOverview, type FiscalTab } from "@/gestao/lib/integrations/fiscal/fiscal-overview.server";
import type { InvoiceArchiveEntry } from "@/gestao/lib/integrations/fiscal/invoice-archive";
import { getInvoiceArchive, getIssuedInvoiceParticipants } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { listInvoices } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { nfceIssuanceEnabled, nfceIssuanceEnvironment } from "@/gestao/lib/integrations/fiscal/nfce-config.server";
import type { NfceDocumentSummary, NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { listNfceDocuments, nfceReadEnvironment } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { getCachedPrimaryGuestNames, getStaysHospitalitySnapshotForPage, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import {
  ActionBar, ButtonLink, Card, DataCell, DataRow, DataTable, EmptyState, FISCAL_TRAIL, FiscalPage, InlineNotice, Pagination, Tabs, TextLink, Toolbar,
} from "../_ui";
import { DocumentPreview } from "../document-preview";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { dateTime, pageParam, paginate } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import {
  consumptionRows, filterIssuedNotes, guestNameFrom, issuedPeriod, issuedTabCounts, issuedTotals, hasPayment, lodgingRows, parseIssuedFilters, searchesNames,
  type IssuedNoteRow, type IssuedTab,
} from "./issued-notes";
import { IssuedNotesView } from "./issued-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Notas emitidas · Vila Corada" };

type Search = { tipo?: string; estado?: string; pagamento?: string; q?: string; periodo?: string; pagina?: string; origem?: string; ambiente?: string };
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

/** Quantas notas de teste existem no período, só para o número da aba. null = não foi possível contar. */
async function countTestNotes(period: { from: string | null; to: string | null }): Promise<number | null> {
  const result = await listNfceDocuments({ environment: "homologation", from: period.from ?? undefined, to: period.to ?? undefined, pageSize: 1 });
  return result.available ? result.total : null;
}

/**
 * Preenche, nas linhas pedidas, o hóspede da reserva e para quem a nota de hospedagem foi emitida. O hóspede vem,
 * nesta ordem, do retrato da Stays, das cobranças gravadas e dos nomes que a lista de reservas e a recepção já
 * buscaram na Stays (guardados na memória): sem nenhuma chamada nova à Stays. O nome de quem recebeu a nota vem só
 * do arquivo da própria nota (nunca da reserva); CPF e CNPJ não são lidos para a tela.
 * Linha sem leitura fica com o campo ausente, e a tela diz "indisponível", nunca "sem identificação".
 */
async function withNames(rows: readonly IssuedNoteRow[], entries: ReadonlyMap<number, InvoiceArchiveEntry>, knownGuests: ReadonlyMap<string, string>,
  reservationsById: ReadonlyMap<string, StaysReservationCore> = new Map()): Promise<IssuedNoteRow[]> {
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
  const stillUnnamed = unnamed.filter(id => !stored.get(id)?.trim());
  const remembered = getCachedPrimaryGuestNames(stillUnnamed);
  // Só as linhas da página que continuam sem nome: a mesma busca que Emitir notas e a lista de reservas fazem na Stays.
  const toFetch = stillUnnamed.filter(id => !remembered.get(id)).flatMap(id => { const r = reservationsById.get(id); return r ? [r] : []; });
  const fetched = toFetch.length ? await getVisiblePrimaryGuestNames(toFetch).catch(() => new Map<string, string>()) : new Map<string, string>();
  return rows.map(row => {
    const guestName = guestNameFrom(row.reservationExternalId, [knownGuests, stored, remembered, fetched]);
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
  return <FiscalPage title="Conferência com o portal nacional" trail={[...FISCAL_TRAIL, { label: "Notas emitidas", href: fiscalSectionHref("issued") }]}
    lead="Notas de serviço em nome da pousada que o portal nacional mostra, inclusive as emitidas fora deste sistema. Serve para conferir se alguma nota não passou por aqui."
    actions={<ButtonLink href={fiscalSectionHref("issued")}>Voltar para as notas emitidas</ButtonLink>}>
    {result.state === "unavailable" ? <InlineNotice tone="warn" title="Consulta indisponível agora">
      {result.reason === "configuration" ? "Esta consulta ainda não foi ligada neste endereço do sistema. Avise quem cuida do sistema." : "Não foi possível ler o arquivo de notas. Isso não significa que não existam notas; tente de novo em instantes."}
    </InlineNotice> : <Card padded={false}>
      <Tabs label="O que conferir" active={tab} items={[
        { key: "issued", label: "Notas emitidas", href: href("issued"), count: result.counts.issued },
        { key: "events", label: "Cancelamentos e alterações", href: href("events"), count: result.counts.events },
      ]} />
      <Toolbar inset actions={<TextLink href={fiscalSectionHref("health")}>Ver a situação da atualização</TextLink>}>
        {result.synced ? `Última atualização: ${dateTime(result.lastCheckedAt)}` : "Ainda não houve nenhuma atualização. Uma lista vazia não quer dizer que não existam notas."}
      </Toolbar>
      {result.entries.length ? <DataTable caption={tab === "issued" ? "Notas de serviço vistas no portal" : "Avisos recebidos do portal"}
        columns={[{ label: "Documento" }, { label: "Recebido em" }, { label: "Quem prestou" }, { label: "Para quem" }, { label: "Ações", hidden: true }]}>
        {result.entries.map(entry => <DataRow key={entry.nsu}>
          <DataCell label="Documento" primary><strong>{entry.documentType === "EVENTO" ? "Aviso" : "Nota de serviço"}</strong>
            <small>{entry.eventType ? entry.eventType.replaceAll("_", " ").toLocaleLowerCase("pt-BR") : `Registro nº ${entry.nsu}`}</small></DataCell>
          <DataCell label="Recebido em">{dateTime(entry.generatedAt)}</DataCell>
          <DataCell label="Quem prestou">{entry.documentType === "NFSE" ? entry.participants?.providerName ?? "Nome indisponível" : "—"}</DataCell>
          <DataCell label="Para quem">{entry.documentType === "NFSE" ? entry.participants?.recipientName ?? "Não informado na nota" : "—"}</DataCell>
          <DataCell actions>{entry.documentType === "NFSE" ? <ActionBar>
            <DocumentPreview path={`/api/fiscal/adn/${encodeURIComponent(entry.nsu)}/pdf`} title={`Nota de serviço · registro ${entry.nsu}`} origin="Portal nacional de notas de serviço" fileName={`nota-servico-${entry.nsu}.pdf`} />
          </ActionBar> : null}</DataCell>
        </DataRow>)}
      </DataTable> : <EmptyState title={tab === "issued" ? "Nenhuma nota de serviço vista no portal" : "Nenhum aviso recebido do portal"}
        action={<ButtonLink href={fiscalSectionHref("health")}>Abrir Situação</ButtonLink>}>
        {result.synced ? "A última atualização não trouxe nenhum registro deste tipo. Se você esperava ver algum, confira em Situação se a busca está ligada."
          : "A primeira atualização ainda não aconteceu. Abra Situação e clique em “Atualizar agora”."}
      </EmptyState>}
      <Pagination page={result.page} pageCount={result.pageCount} href={page => href(tab, page)} label="Páginas da conferência" />
    </Card>}
  </FiscalPage>;
}

export default async function IssuedNotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  triggerFiscalCollection();
  if (search.origem === "portal") return <PortalView search={search} />;

  const period = issuedPeriod(search.periodo);
  const parsedFilters = parseIssuedFilters(search, period);
  // Pagamento é dado do financeiro: só para quem pode abrir Transações, como o selo de extrato em Reservas.
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const canSeePayments = !parsedFilters.test && identity?.pageAccess.includes("financial_receipts") === true;
  const filters = canSeePayments ? parsedFilters : { ...parsedFilters, payment: "" as const };
  // O contador da aba de teste conta o período inteiro; com situação ou busca escolhidas ele não bateria com a lista.
  const plainSelection = !filters.state && !filters.payment && !filters.search;
  // Nota de verdade é só a que está gravada como produção, qualquer que seja o ambiente ligado hoje.
  const [archive, invoiceStore, source, consumption, testTotal, canWrite] = await Promise.all([
    filters.test ? null : getInvoiceArchive(), filters.test ? null : listInvoices(), getStaysHospitalitySnapshotForPage(),
    loadConsumptionNotes(period, filters.test ? "homologation" : "production"), filters.test || !plainSelection ? null : countTestNotes(period),
    canStartFiscalSync(identity),
  ]);
  const reservations = source.state === "connected" ? source.reservations : [];
  const references = new Map(reservations.map(reservation => [reservation.externalId, reservation.reference] as const));
  const reservationsById = new Map(reservations.map(reservation => [reservation.externalId, reservation] as const));
  const knownGuests = new Map(reservations.flatMap(reservation => reservation.primaryGuestName ? [[reservation.externalId, reservation.primaryGuestName] as const] : []));
  const lodgingAvailable = filters.test || (archive?.state === "ready" && invoiceStore?.available === true);
  const entries = new Map((archive?.state === "ready" ? archive.entries : []).map(entry => [entry.id, entry] as const));
  const read = [
    ...(archive?.state === "ready" && invoiceStore?.available ? lodgingRows(archive.entries, [...invoiceStore.invoices.values()], references) : []),
    ...consumptionRows(consumption.documents),
  ];
  // Totais e pagamentos do período: todas as notas de verdade dele, qualquer que seja a aba, a situação ou a busca.
  const inPeriod = filterIssuedNotes(read, { kind: "", state: "", search: "", from: filters.from, to: filters.to, test: false });
  const payable = canSeePayments ? inPeriod.filter(hasPayment) : [];
  const payments = canSeePayments ? await listNotePayments(payable.map(row => ({ key: row.key, kind: row.kind, accountId: row.accountId,
    includesConsumption: row.includesConsumption, reservationExternalId: row.reservationExternalId! }))) : null;
  const paymentOf = (row: IssuedNoteRow): NotePayment | null | undefined => hasPayment(row) ? payments?.get(row.key) : null;
  const all: IssuedNoteRow[] = canSeePayments ? read.map(row => ({ ...row, payment: paymentOf(row) })) : read;
  // A seleção (período, situação e busca) é montada sem olhar a aba de tipo: dela saem a lista e os contadores das abas.
  const everyKind = { ...filters, kind: filters.test ? filters.kind : "" as const };
  // Busca com letras também procura no hóspede e em quem recebeu a nota: os nomes são lidos antes de filtrar.
  const byName = searchesNames(filters.search);
  const candidates = filterIssuedNotes(all, { ...everyKind, search: "" });
  const lodgingCandidates = candidates.filter(row => row.archiveEventId !== null);
  const searched = byName ? await withNames([...candidates.filter(row => row.archiveEventId === null), ...lodgingCandidates.slice(0, NAME_SEARCH_LIMIT)], entries, knownGuests) : null;
  const selection = filterIssuedNotes(searched ? [...searched, ...lodgingCandidates.slice(NAME_SEARCH_LIMIT)] : all, everyKind);
  const rows = filters.kind ? selection.filter(row => row.kind === filters.kind) : selection;
  const pageData = paginate(rows, pageParam(search.pagina), PAGE_SIZE);
  const visible: IssuedNoteRow[] = searched ? pageData.items : await withNames(pageData.items, entries, knownGuests, reservationsById);
  const inSelection = issuedTabCounts(selection);
  // Aba sem leitura não mostra contador: zero ali pareceria "não existe nota".
  const counts: Partial<Record<IssuedTab, number>> = filters.test ? (consumption.available ? { teste: rows.length } : {}) : {
    ...(lodgingAvailable && consumption.available ? { todas: inSelection.todas } : {}), ...(lodgingAvailable ? { nfse: inSelection.nfse } : {}),
    ...(consumption.available ? { nfce: inSelection.nfce } : {}), ...(typeof testTotal === "number" ? { teste: testTotal } : {}),
  };

  return <IssuedNotesView
    filters={filters} periodKey={period.key} search={search.q ?? ""} rows={visible} page={pageData.page} pageCount={pageData.pageCount}
    totals={filters.test ? null : issuedTotals(inPeriod)} payments={!canSeePayments ? null : payments ? notePaymentTotals([...payments.values()]) : "unavailable"}
    counts={counts} hasAnyNote={all.length > 0} lodgingAvailable={lodgingAvailable} consumptionAvailable={consumption.available}
    consumptionLoaded={consumption.truncated ? consumption.documents.length : null}
    nameSearchLimit={byName && filters.kind !== "nfce" && lodgingCandidates.length > NAME_SEARCH_LIMIT ? NAME_SEARCH_LIMIT : null}
    reservationsAvailable={source.state === "connected"} testEnvironment={nfceReadEnvironment() === "homologation"} canWrite={canWrite}
    // Cancelar exige a emissão ligada no mesmo ambiente da nota; a linha decide com isto (e o servidor confere de novo).
    issuing={{ enabled: nfceIssuanceEnabled(), environment: nfceIssuanceEnvironment() }} />;
}
