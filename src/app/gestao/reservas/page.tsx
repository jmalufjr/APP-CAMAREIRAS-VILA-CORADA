import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { reconciliationHref } from "@/gestao/components/finance/bank-reconciliation-view";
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
import { listReservationReceiptLinks } from "@/gestao/lib/finance/reservation-receipt-links.server";
import {
  RECEIPT_FILTERS, STATEMENT_FILTERS, pendencyFilterMatches, receiptFilterMatches, receiptsMissingStatement, reservationBankCoverage,
  reservationReceiptState, statementFilterMatches, type ReceiptFilter, type StatementFilter,
} from "@/gestao/lib/finance/reservation-receipt-state";
import { listPendingConsumptionForReservations, pendingConsumptionCentsByReservation } from "@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server";
import { listReservationNotes } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { reservationNotesContext } from "./reservation-notes-context";
import { noteLines, lodgingNoteDiffers, testNoteContext } from "@/gestao/components/fiscal/note-state-display";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { completeReservationGuestNames, normalizeReservationSearch, reservationGuestSearchPlan, reservationMatchesQuery } from "@/gestao/lib/reservations/reservation-guest-search";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Search = { q?: string; status?: string; channel?: string; listing?: string; from?: string; to?: string; page?: string; pend?: string; rec?: string; ext?: string };
type PendTab = "" | "any" | "financeiro" | "nota" | "consumo" | "ok";
const PEND_TABS: readonly { value: Exclude<PendTab, "">; label: string; hint: string }[] = [
  { value: "any", label: "Com pendência", hint: "Qualquer coisa para verificar" },
  { value: "financeiro", label: "Financeiro pendente", hint: "Falta receber ou conferir valor" },
  { value: "nota", label: "Nota pendente", hint: "Nota de hospedagem ou consumo a emitir ou conferir" },
  { value: "consumo", label: "Consumo em aberto", hint: "Conta do aplicativo ainda não paga" },
  { value: "ok", label: "Sem pendência", hint: "Tudo quitado e com nota" },
];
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
  const [snapshot, search, cookieStore] = await Promise.all([getStaysHospitalitySnapshotForPage(), searchParams, cookies()]);
  // A situação no extrato do banco (etiqueta, filtro e códigos das entradas) é dado do Financeiro: só aparece, e só é
  // lida, para quem tem acesso às Transações. Quem só vê Reservas não recebe nada disso, nem pela URL (?ext=).
  const canSeeStatement = getBoundSessionIdentity(cookieStore.getAll())?.pageAccess.includes("financial_receipts") === true;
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
  const selectedPend: PendTab = PEND_TABS.some(tab => tab.value === search.pend) ? search.pend as PendTab : "";
  const selectedReceipt: ReceiptFilter | "" = RECEIPT_FILTERS.some(tab => tab.value === search.rec) ? search.rec as ReceiptFilter : "";
  const selectedStatement: StatementFilter | "" = canSeeStatement && STATEMENT_FILTERS.some(tab => tab.value === search.ext) ? search.ext as StatementFilter : "";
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
  // Pendências: com o filtro escolhido, a situação de TODAS as reservas do recorte é lida (financeiro, notas e
  // consumo), para filtrar e contar; sem o filtro, só a da página visível.
  // O mesmo vale para os filtros de recebimento e de extrato.
  const readAhead = selectedPend || selectedReceipt || selectedStatement ? filtered : null;
  const firstPageIds = (readAhead ?? filtered).map(reservation => reservation.externalId);
  const requestedPage = Number.parseInt(search.page ?? "1", 10);
  const preliminaryPageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const preliminaryPage = Number.isFinite(requestedPage) ? Math.min(Math.max(requestedPage, 1), preliminaryPageCount) : 1;
  const readIds = readAhead ? firstPageIds : filtered.slice((preliminaryPage - 1) * PAGE_SIZE, preliminaryPage * PAGE_SIZE).map(reservation => reservation.externalId);
  const [chargeReadModels, priceReadModels, noteStore, pendingConsumption] = await Promise.all([
    listVisibleStayCharges(readIds),
    listPriceBooks(readIds),
    listReservationNotes(readIds),
    listPendingConsumptionForReservations(readIds),
  ]);
  // Mesma regra da página da reserva: consumo em conta do app ainda não paga mantém a reserva pendente;
  // leitura falha = null (nunca "sem consumo").
  const pendingConsumptionCents = pendingConsumption.state === "ready" ? pendingConsumptionCentsByReservation(pendingConsumption.bills) : null;
  const situationOf = (reservation: (typeof filtered)[number]) => {
    const stage = reservationStayStage(reservation.status, reservation.checkInDate, reservation.checkOutDate, snapshot.metrics.asOfDate);
    const charges = chargeReadModels.charges.get(reservation.externalId) ?? [];
    const financial = reservationFinancialSnapshot(reservation, charges, [], priceReadModels, chargeReadModels.state === "connected",
      pendingConsumptionCents ? pendingConsumptionCents.get(reservation.externalId) ?? 0 : null);
    const notesContext = reservationNotesContext(reservation, financial, charges);
    const notes = noteStore.notes.get(reservation.externalId);
    const test = testNoteContext(notes, noteStore.environment);
    const lines = noteLines(notes ? { lodging: notes.lodging.state, consumption: notes.consumption.state, hasTestNote: test.hasTestNote,
      lodgingDiffers: lodgingNoteDiffers(notes.lodging, notesContext.expected) } : null,
      { stage, checkoutPassed: notesContext.checkoutPassed, testEnvironment: test.testEnvironment });
    const inactive = stage === "canceled" || stage === "blocked" || stage === "maintenance";
    const pend = {
      financeiro: !inactive && financial.status.state !== "completed",
      nota: lines.some(line => line.tone === "pending"),
      consumo: (pendingConsumptionCents?.get(reservation.externalId) ?? 0) > 0,
    };
    const receipt = reservationReceiptState({ receivedCents: financial.summary.receivedCents, expectedCents: financial.summary.expectedCents,
      chargesAvailable: financial.chargesAvailable });
    // Reserva cancelada, bloqueio ou manutenção sem recebimento não é pendência: fica fora do filtro "Sem recebimento".
    return { stage, charges, financial, notesContext, pend, receipt, receiptForFilter: inactive && receipt === "none" ? "unknown" as const : receipt };
  };
  const chargeIdsOf = (ids: readonly string[]) => new Map(ids.map(id => [id, (chargeReadModels.charges.get(id) ?? []).map(charge => charge.id)] as const));
  // Extrato: com o filtro escolhido, lê o recorte inteiro; sem ele, só a página visível (mais abaixo).
  const aheadLinks = readAhead && selectedStatement ? await listReservationReceiptLinks(chargeIdsOf(readIds)) : null;
  const coverageIn = (store: NonNullable<typeof aheadLinks>, externalId: string) =>
    store.state === "connected" && chargeReadModels.state === "connected" ? reservationBankCoverage(store.links.get(externalId) ?? []) : null;
  const situations = new Map(readAhead ? readAhead.map(reservation => [reservation.externalId, situationOf(reservation)] as const) : []);
  // Cada faixa conta dentro do que as outras duas já filtraram.
  const passes = (reservation: (typeof filtered)[number], pend: PendTab, receipt: ReceiptFilter | "", statement: StatementFilter | "") => {
    const situation = situations.get(reservation.externalId)!;
    return pendencyFilterMatches(situation.pend, pend) && receiptFilterMatches(situation.receiptForFilter, receipt)
      && (statement === "" || (aheadLinks !== null && statementFilterMatches(coverageIn(aheadLinks, reservation.externalId), statement)));
  };
  const countWith = (pend: PendTab, receipt: ReceiptFilter | "", statement: StatementFilter | "") =>
    readAhead ? readAhead.filter(reservation => passes(reservation, pend, receipt, statement)).length : null;
  const pendCounts = readAhead ? Object.fromEntries(PEND_TABS.map(tab => [tab.value, countWith(tab.value, selectedReceipt, selectedStatement)])) as Record<string, number> : null;
  const receiptCounts = readAhead ? Object.fromEntries(RECEIPT_FILTERS.map(tab => [tab.value, countWith(selectedPend, tab.value, selectedStatement)])) as Record<string, number> : null;
  const statementCounts = aheadLinks ? Object.fromEntries(STATEMENT_FILTERS.map(tab => [tab.value, countWith(selectedPend, selectedReceipt, tab.value)])) as Record<string, number> : null;
  const listed = readAhead ? readAhead.filter(reservation => passes(reservation, selectedPend, selectedReceipt, selectedStatement)) : filtered;
  const pageCount = Math.max(1, Math.ceil(listed.length / PAGE_SIZE));
  const page = Number.isFinite(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1;
  const visible = listed.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const visibleReservationExternalIds = visible.map((reservation) => reservation.externalId);
  const [cardReadModels, visibleLinks] = await Promise.all([listReservationCardReadModels(visibleReservationExternalIds),
    aheadLinks ?? (canSeeStatement ? listReservationReceiptLinks(chargeIdsOf(visibleReservationExternalIds)) : null)]);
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
  const hrefWith = (change: { stage?: StageTab; pend?: PendTab; rec?: ReceiptFilter | ""; ext?: StatementFilter | ""; page?: number }) => {
    const stage = change.stage ?? selectedStage, pend = change.pend ?? selectedPend, rec = change.rec ?? selectedReceipt, ext = change.ext ?? selectedStatement;
    const params = new URLSearchParams();
    if (search.q) params.set("q", search.q);
    if (stage) params.set("status", stage);
    if (search.channel) params.set("channel", search.channel);
    if (search.listing) params.set("listing", search.listing);
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    if (pend) params.set("pend", pend);
    if (rec) params.set("rec", rec);
    if (ext) params.set("ext", ext);
    if (change.page !== undefined) params.set("page", String(change.page));
    const query = params.toString();
    return query ? gestaoPath(`/reservas?${query}`) : gestaoPath("/reservas");
  };
  const pageHref = (target: number) => hrefWith({ page: target });
  const stageHref = (stage: StageTab) => hrefWith({ stage });
  const pendHref = (pend: PendTab) => hrefWith({ pend });
  const activeFilterLabels = [PEND_TABS.find(tab => tab.value === selectedPend)?.label, RECEIPT_FILTERS.find(tab => tab.value === selectedReceipt)?.label,
    STATEMENT_FILTERS.find(tab => tab.value === selectedStatement)?.label].filter((label): label is string => Boolean(label));
  const statementUnavailable = Boolean(selectedStatement) && (aheadLinks?.state !== "connected" || chargeReadModels.state !== "connected");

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
        <p>{listed.length} resultado{listed.length === 1 ? "" : "s"} · mais recentes primeiro · página {page} de {pageCount}</p>
      </div>

      <nav className="reservationStageTabs" aria-label="Estágio da estadia">
        {STAGE_TABS.map(({ value, label }) => <Link key={value} href={stageHref(value)} aria-current={selectedStage === value ? "page" : undefined}>
          <span>{label}</span><strong>{stageCounts[value]}</strong>
        </Link>)}
      </nav>

      <nav className="reservationStageTabs reservationPendTabs" aria-label="Pendências">
        <Link href={pendHref("")} aria-current={selectedPend === "" ? "page" : undefined}><span>Sem filtro de pendência</span><strong>{filtered.length}</strong></Link>
        {PEND_TABS.map(({ value, label, hint }) => <Link key={value} href={pendHref(value)} title={hint} aria-current={selectedPend === value ? "page" : undefined}>
          <span>{label}</span><strong>{pendCounts ? pendCounts[value] : "ver"}</strong>
        </Link>)}
      </nav>
      <nav className="reservationStageTabs reservationPendTabs" aria-label="Recebimento e extrato">
        <Link href={hrefWith({ rec: "", ext: "" })} aria-current={!selectedReceipt && !selectedStatement ? "page" : undefined}><span>Qualquer recebimento</span><strong>{countWith(selectedPend, "", "") ?? filtered.length}</strong></Link>
        {RECEIPT_FILTERS.map(({ value, label, hint }) => <Link key={value} href={hrefWith({ rec: selectedReceipt === value ? "" : value, ext: value === "none" ? "" : selectedStatement })} title={hint} aria-current={selectedReceipt === value ? "page" : undefined}>
          <span>{label}</span><strong>{receiptCounts ? receiptCounts[value] : "ver"}</strong>
        </Link>)}
        {canSeeStatement && STATEMENT_FILTERS.map(({ value, label, hint }) => <Link key={value} href={hrefWith({ ext: selectedStatement === value ? "" : value, rec: selectedReceipt === "none" ? "" : selectedReceipt })} title={hint} aria-current={selectedStatement === value ? "page" : undefined}>
          <span>{label}</span><strong>{statementCounts ? statementCounts[value] : "ver"}</strong>
        </Link>)}
      </nav>
      {activeFilterLabels.length ? <p className="reservationSearchNotice" role="status">Mostrando as reservas com: {activeFilterLabels.join(" + ").toLowerCase()}, dentro do recorte acima. Os números contam todas as reservas do recorte, não só a página.{selectedStatement === "sem" ? <> Para ligar uma entrada ao extrato do banco, abra a <Link href={gestaoPath(reconciliationHref({ pane: "system" }))}>Conciliação</Link>.</> : null}{selectedStatement ? " Recebimento só em dinheiro não entra em nenhum dos dois filtros de extrato." : ""}</p> : null}
      {statementUnavailable ? <p className="reservationSearchNotice" role="alert">Não foi possível conferir o extrato do banco agora, então este filtro não mostra nada. Atualize a página para tentar novamente.</p> : null}

      <form className="reservationFilters" method="get">
        {selectedStage ? <input type="hidden" name="status" value={selectedStage}/> : null}
        {selectedPend ? <input type="hidden" name="pend" value={selectedPend}/> : null}
        {selectedReceipt ? <input type="hidden" name="rec" value={selectedReceipt}/> : null}
        {selectedStatement ? <input type="hidden" name="ext" value={selectedStatement}/> : null}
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
        const situation = situations.get(reservation.externalId) ?? situationOf(reservation);
        const stayStage = situation.stage;
        const nights = reservationNights(reservation.checkInDate, reservation.checkOutDate);
        const financial = situation.financial;
        const cashStatus = financial.status;
        const amountsAvailable = financial.pricesAvailable && financial.chargesAvailable && !financial.stale && reservation.currency === "BRL";
        const dailyRateCents = amountsAvailable ? reservationAdrCents(financial.summary.totalCents, reservation.checkInDate, reservation.checkOutDate) : null;
        const notesContext = situation.notesContext;
        const receiptLinks = visibleLinks?.links.get(reservation.externalId) ?? [];
        const statementCoverage = visibleLinks?.state === "connected" && financial.chargesAvailable ? reservationBankCoverage(receiptLinks) : null;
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
                expected={notesContext.expected} receipt={situation.receipt}
                statement={visibleLinks ? { coverage: statementCoverage, missingCodes: receiptsMissingStatement(receiptLinks) } : undefined}/>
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
