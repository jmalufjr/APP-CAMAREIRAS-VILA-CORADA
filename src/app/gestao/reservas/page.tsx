import Link from "next/link";
import { ReservationIndicators } from "@/gestao/components/reservations/reservation-indicators";
import { ReservationAutoRefresh } from "@/gestao/components/reservations/reservation-auto-refresh";
import { ReservationCardFinancialSummary } from "@/gestao/components/reservations/reservation-card-financial-summary";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import {
  reservationAdrCents,
  reservationCreatedAtLabel,
  reservationCreationOrder,
  reservationNights,
  reservationOriginDisplayLabel,
  reservationStayStage,
  reservationStayDateLabel,
} from "@/gestao/lib/reservations/reservation-display";
import { describeStaysReason } from "@/gestao/lib/integrations/stays/stays-connection.server";
import { getStaysHospitalitySnapshotForPage, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { listVisibleStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import { listPendingConsumptionForReservations, pendingConsumptionCentsByReservation } from "@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server";
import { listReservationNotes } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { reservationNotesContext } from "./reservation-notes-context";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { completeReservationGuestNames, normalizeReservationSearch, reservationGuestSearchPlan, reservationMatchesQuery } from "@/gestao/lib/reservations/reservation-guest-search";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Search = { q?: string; status?: string; channel?: string; listing?: string; from?: string; to?: string; page?: string };
type StageTab = "" | "reserved" | "hosted" | "finalized";
const STAGE_TABS: readonly { value: StageTab; label: string }[] = [
  { value: "", label: "Todas" },
  { value: "reserved", label: "Reservadas" },
  { value: "hosted", label: "Hospedadas" },
  { value: "finalized", label: "Finalizadas" },
];
const PAGE_SIZE = 15;
const formatDateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
}).format(new Date(value));
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);


export default async function ReservationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  return measureServerPage("reservations_list", async () => {
  const [snapshot, search] = await Promise.all([getStaysHospitalitySnapshotForPage(), searchParams]);
  if (snapshot.state !== "connected") return <section className="reservationWorkspace"><PagePerformanceReporter routeKey="reservations_list"/>
    <header className="reservationMasthead">
      <div>
        <p className="reservationKicker">Hospedagem · operação</p>
        <h1>Reservas</h1>
        <p className="reservationLead">O registro operacional da Vila Corada, alimentado exclusivamente pela Stays.</p>
      </div>
    </header>
    <section className="reservationUnavailable" aria-labelledby="reservation-source-title">
      <p className="reservationKicker">Fonte operacional</p>
      <h2 id="reservation-source-title">A Stays não está disponível agora.</h2>
      <dl>
        <div><dt>Estado</dt><dd>{describeStaysReason(snapshot.reason)}</dd></div>
        <div><dt>Janela solicitada</dt><dd>{snapshot.window.from} em diante</dd></div>
        <div><dt>Dados exibidos</dt><dd>Nenhum registro sintético</dd></div>
      </dl>
    </section>
  </section>;

  const listingNames = new Map(snapshot.listings.map((listing) => [listing.externalId, listing.internalName]));
  const sortedListings = [...snapshot.listings].sort((left, right) =>
    left.internalName.localeCompare(right.internalName, "pt-BR", { numeric: true, sensitivity: "base" })
    || left.externalId.localeCompare(right.externalId, "pt-BR"));
  const normalizedQuery = normalizeReservationSearch(search.q ?? "");
  const selectedStage: StageTab = search.status === "reserved" || search.status === "hosted" || search.status === "finalized" ? search.status : "";
  const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(search.from ?? "") ? search.from : undefined;
  const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(search.to ?? "") ? search.to : undefined;
  const missingGuestExternalIds = snapshot.reservations.filter(reservation => !reservation.primaryGuestName)
    .map(reservation => reservation.externalId);
  const searchCardReadModels = normalizedQuery && missingGuestExternalIds.length
    ? await listReservationCardReadModels(missingGuestExternalIds)
    : null;
  const searchGuestPlan = normalizedQuery
    ? reservationGuestSearchPlan(snapshot.reservations, searchCardReadModels?.guestNames ?? new Map())
    : null;
  const fetchedSearchGuestNames = searchGuestPlan?.unresolved.length
    ? await getVisiblePrimaryGuestNames(searchGuestPlan.unresolved)
    : new Map<string, string>();
  const primaryGuestNamesForSearch = searchGuestPlan
    ? completeReservationGuestNames(snapshot.reservations, searchGuestPlan.names, fetchedSearchGuestNames)
    : null;
  const searchNamesUnavailable = normalizedQuery && searchGuestPlan
    ? searchGuestPlan.unresolved.some(reservation => !fetchedSearchGuestNames.has(reservation.externalId)) : false;
  const channels = [...new Set(snapshot.reservations.map((reservation) => reservationOriginDisplayLabel(reservation.originName)))].sort((left, right) => left.localeCompare(right, "pt-BR"));
  const matching = snapshot.reservations
    .map((reservation, sourceIndex) => ({ reservation, sourceIndex, stage: reservationStayStage(reservation.status, reservation.checkInDate, reservation.checkOutDate, snapshot.metrics.asOfDate) }))
    .filter(({ reservation }) => {
      const listing = listingNames.get(reservation.listingId) ?? "";
      const guestName = primaryGuestNamesForSearch?.get(reservation.externalId) ?? reservation.primaryGuestName ?? "";
      const channel = reservationOriginDisplayLabel(reservation.originName);
      const overlapsDateRange = (!dateFrom || reservation.checkOutDate > dateFrom)
        && (!dateTo || reservation.checkInDate <= dateTo);
      return reservationMatchesQuery(guestName, reservation.reference, listing, normalizedQuery)
        && (!search.channel || channel === search.channel)
        && (!search.listing || reservation.listingId === search.listing)
        && overlapsDateRange;
    });
  const stageCounts = {
    "": matching.length,
    reserved: matching.filter(({ stage }) => stage === "reserved").length,
    hosted: matching.filter(({ stage }) => stage === "hosted").length,
    finalized: matching.filter(({ stage }) => stage === "finalized").length,
  };
  const filtered = matching
    .filter(({ stage }) => !selectedStage || stage === selectedStage)
    .sort((left, right) => {
      const byCreation = reservationCreationOrder(right.reservation.createdAt) - reservationCreationOrder(left.reservation.createdAt);
      return byCreation || left.sourceIndex - right.sourceIndex;
    })
    .map(({ reservation }) => reservation);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const requestedPage = Number.parseInt(search.page ?? "1", 10);
  const page = Number.isFinite(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1;
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const visibleReservationExternalIds = visible.map((reservation) => reservation.externalId);
  const [cardReadModels, chargeReadModels, priceReadModels, noteStore, pendingConsumption] = await Promise.all([
    listReservationCardReadModels(visibleReservationExternalIds),
    listVisibleStayCharges(visibleReservationExternalIds),
    listPriceBooks(visibleReservationExternalIds),
    listReservationNotes(visibleReservationExternalIds),
    listPendingConsumptionForReservations(visibleReservationExternalIds),
  ]);
  // Mesma regra da página da reserva: consumo em conta do app ainda não paga mantém a reserva pendente;
  // leitura falha = null (nunca "sem consumo").
  const pendingConsumptionCents = pendingConsumption.state === "ready" ? pendingConsumptionCentsByReservation(pendingConsumption.bills) : null;
  const storedGuestNames = cardReadModels.guestNames;
  const knownPrimaryGuestNames = new Map(visible.flatMap((reservation) => {
    const name = primaryGuestNamesForSearch?.get(reservation.externalId) ?? reservation.primaryGuestName ?? storedGuestNames.get(reservation.externalId);
    return name ? [[reservation.externalId, name] as const] : [];
  }));
  const unresolvedGuestReservationExternalIds = visible
    .filter((reservation) => !knownPrimaryGuestNames.has(reservation.externalId));
  const fetchedPrimaryGuestNames = unresolvedGuestReservationExternalIds.length
    ? await getVisiblePrimaryGuestNames(unresolvedGuestReservationExternalIds)
    : new Map<string, string>();
  const primaryGuestNames = new Map([...knownPrimaryGuestNames, ...fetchedPrimaryGuestNames]);
  const current = snapshot.reservations.filter((reservation) =>
    reservationStayStage(reservation.status, reservation.checkInDate, reservation.checkOutDate, snapshot.metrics.asOfDate) === "hosted");
  const pageHref = (target: number) => {
    const params = new URLSearchParams();
    if (search.q) params.set("q", search.q);
    if (selectedStage) params.set("status", selectedStage);
    if (search.channel) params.set("channel", search.channel);
    if (search.listing) params.set("listing", search.listing);
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    params.set("page", String(target));
    return gestaoPath(`/reservas?${params}`);
  };
  const stageHref = (stage: StageTab) => {
    const params = new URLSearchParams();
    if (search.q) params.set("q", search.q);
    if (stage) params.set("status", stage);
    if (search.channel) params.set("channel", search.channel);
    if (search.listing) params.set("listing", search.listing);
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    const query = params.toString();
    return query ? gestaoPath(`/reservas?${query}`) : gestaoPath("/reservas");
  };

  return <section className="reservationWorkspace"><PagePerformanceReporter routeKey="reservations_list"/>
    <header className="reservationMasthead">
      <div className="reservationMastheadCopy">
        <p className="reservationKicker">Hospedagem · operação</p>
        <h1>Reservas</h1>
        <p className="reservationLead">Entradas, saídas e alterações reunidas em um único ritmo de trabalho.</p>
      </div>
      <div className="reservationSourceCard">
        <span>Fonte operacional</span>
        <strong>Stays</strong>
        <small>Leitura segura · cobertura completa</small>
      </div>
    </header>

    <div className="reservationSyncBar">
      <div><span>{snapshot.sourceState === "stored" ? "Dados salvos · conferindo Stays" : "Sincronizado em"}</span>
        <b>{formatDateTime(snapshot.syncedAt)}</b></div>
      <ReservationAutoRefresh />
    </div>

    <section className="reservationMetrics" aria-label="Resumo das reservas">
      <article className="reservationMetric reservationMetricFeatured"><span>Reservas no recorte</span><strong>{snapshot.reservations.length}</strong><small>Deduplicadas pelo ID externo</small></article>
      <article className="reservationMetric"><span>Hospedadas hoje</span><strong>{current.length}</strong><small>Em curso na data de referência</small></article>
      <article className="reservationMetric"><span>Acomodações cadastradas</span><strong>{snapshot.listings.length}</strong><small>Inventário completo recebido da Stays</small></article>
      <article className="reservationMetric"><span>Atualização</span><strong>60s</strong><small>Novas reservas, edições e cancelamentos</small></article>
    </section>

    <section className="reservationRegister" aria-labelledby="reservation-register-title">
      <div className="reservationRegisterHeader">
        <div>
          <p className="reservationKicker">Registro de estadias</p>
          <h2 id="reservation-register-title">Reservas reais</h2>
        </div>
        <p>{filtered.length} resultado{filtered.length === 1 ? "" : "s"} · mais recentes primeiro · página {page} de {pageCount}</p>
      </div>

      <nav className="reservationStageTabs" aria-label="Estágio da estadia">
        {STAGE_TABS.map(({ value, label }) => <Link key={value} href={stageHref(value)} aria-current={selectedStage === value ? "page" : undefined}>
          <span>{label}</span><strong>{stageCounts[value]}</strong>
        </Link>)}
      </nav>

      <form className="reservationFilters" method="get">
        {selectedStage ? <input type="hidden" name="status" value={selectedStage}/> : null}
        <label className="reservationFilterSearch"><span>Buscar reserva</span><span className="reservationSearchInput"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="5.8"/><path d="m16 16 4 4"/></svg><input type="search" name="q" defaultValue={search.q} placeholder="Hóspede, código ou acomodação"/></span></label>
        <div className="reservationFilterControls">
          <label><span>Canal</span><select name="channel" defaultValue={search.channel ?? ""}><option value="">Todos os canais</option>{channels.map((channel) => <option value={channel} key={channel}>{channel}</option>)}</select></label>
          <label><span>Acomodação</span><select name="listing" defaultValue={search.listing ?? ""}><option value="">Todas</option>{sortedListings.map((listing) => <option value={listing.externalId} key={listing.externalId}>{listing.internalName}</option>)}</select></label>
          <label><span>Estadia de</span><input type="date" name="from" defaultValue={dateFrom} max={dateTo}/></label>
          <label><span>Até</span><input type="date" name="to" defaultValue={dateTo} min={dateFrom}/></label>
        </div>
        <div className="reservationFilterActions"><button className="reservationFilterSubmit" type="submit">Aplicar filtros</button><Link className="reservationFilterClear" href={gestaoPath("/reservas")}>Limpar</Link></div>
      </form>

      {searchNamesUnavailable ? <p role="status" className="reservationSearchNotice">Alguns nomes não estão disponíveis na Stays agora. Os resultados por nome podem estar incompletos; busque pelo código da reserva ou tente novamente.</p> : null}

      {visible.length ? <ul className="reservationList">{visible.map((reservation) => {
        const stayStage = reservationStayStage(reservation.status, reservation.checkInDate, reservation.checkOutDate, snapshot.metrics.asOfDate);
        const nights = reservationNights(reservation.checkInDate, reservation.checkOutDate);
        const charges = chargeReadModels.charges.get(reservation.externalId) ?? [];
        const financial = reservationFinancialSnapshot(reservation, charges, [], priceReadModels, chargeReadModels.state === "connected",
          pendingConsumptionCents ? pendingConsumptionCents.get(reservation.externalId) ?? 0 : null);
        const cashStatus = financial.status;
        const amountsAvailable = financial.pricesAvailable && financial.chargesAvailable && !financial.stale && reservation.currency === "BRL";
        const dailyRateCents = amountsAvailable ? reservationAdrCents(financial.summary.totalCents, reservation.checkInDate, reservation.checkOutDate) : null;
        const notesContext = reservationNotesContext(reservation, financial, charges);
        return <li key={reservation.externalId}>
          <Link className="reservationCard" href={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`)}>
            <div className="reservationCardDate" aria-label={`Estadia de ${reservation.checkInDate} a ${reservation.checkOutDate}`}>
              <span><small>Entrada</small><b>{reservationStayDateLabel(reservation.checkInDate)}</b></span>
              <i aria-hidden="true">→</i>
              <span><small>Saída</small><b>{reservationStayDateLabel(reservation.checkOutDate)}</b></span>
            </div>
            <div className="reservationCardContent">
              <div className="reservationCardTopline"><span className="reservationReference">Reserva <strong>{reservation.reference}</strong></span><time dateTime={reservation.createdAt ?? undefined}>{reservationCreatedAtLabel(reservation.createdAt)}</time></div>
              <h3>{primaryGuestNames.get(reservation.externalId) ?? "Hóspede principal não informado pela Stays"}</h3>
              <p>{listingNames.get(reservation.listingId) ?? "Acomodação não mapeada"}</p>
              <div className="reservationCardMeta"><span>{reservation.guestCount} hóspede{reservation.guestCount === 1 ? "" : "s"}</span><i aria-hidden="true"/><span>{nights} diária{nights === 1 ? "" : "s"}</span>{dailyRateCents !== null ? <><i aria-hidden="true"/><span className="reservationCardDailyRate">{money(dailyRateCents)} / diária</span></> : null}</div>
            </div>
            <div className="reservationCardStatus" aria-label="Estado da reserva">
              <ReservationIndicators stage={stayStage} completed={cashStatus.state==="completed"} financialReason={cashStatus.reason} originName={reservation.originName}
                notes={noteStore.notes.get(reservation.externalId)} checkoutPassed={notesContext.checkoutPassed} environment={noteStore.environment}
                expected={notesContext.expected}/>
            </div>
            <ReservationCardFinancialSummary summary={{totalCents:amountsAvailable?financial.summary.totalCents:null,
              receivedCents:financial.chargesAvailable?financial.summary.receivedCents:null,
              remainingCents:amountsAvailable?financial.summary.remainingCents:null,expectedCents:amountsAvailable?financial.summary.expectedCents:null,
              extrasCents:amountsAvailable?financial.summary.extrasCents:null,consumptionCents:amountsAvailable?financial.summary.consumptionCents:null,
              commissionCents:amountsAvailable?financial.summary.commissionCents:null}}/>
          </Link>
        </li>;
      })}</ul> : <div className="emptyState"><b>Nenhuma reserva encontrada.</b><span>Ajuste a busca ou remova os filtros.</span></div>}
      <nav className="pagination" aria-label="Paginação">
        {page > 1 ? <Link href={pageHref(page - 1)}>Anterior</Link> : <span>Anterior</span>}
        <b>{page} / {pageCount}</b>
        {page < pageCount ? <Link href={pageHref(page + 1)}>Próxima</Link> : <span>Próxima</span>}
      </nav>
    </section>
  </section>;
  });
}
