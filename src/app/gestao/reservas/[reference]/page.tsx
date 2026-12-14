import Link from "next/link";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ReservationMoneyWorkspace } from "@/gestao/components/reservations/reservation-money-workspace";
import { ReservationNotesPanel } from "@/gestao/components/reservations/reservation-notes-panel";
import { ReservationIndicator, ReservationNoteIndicators } from "@/gestao/components/reservations/reservation-indicators";
import { reservationNotesContext, type ReservationNotesContext } from "../reservation-notes-context";
import { listReservationNotes } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import type { ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { listStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import { listPendingConsumptionForReservations, type UnpaidConsumptionRead } from "@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server";
import { ReservationAutoRefresh } from "@/gestao/components/reservations/reservation-auto-refresh";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import {
  reservationAdrCents,
  reservationNights,
  reservationOriginLabel,
  reservationStayStage,
  reservationStayStageLabels,
  reservationStayDateLabel,
  type ReservationStayStage,
} from "@/gestao/lib/reservations/reservation-display";
import { loadStaysReservationDetailForPage } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { businessDate } from "@/gestao/lib/integrations/stays/stays.server";
import { synchronizeStaysReservationTransactions } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { listReservationReceivables } from "@/gestao/lib/finance/reservation-receivables.server";
import { listReservationCommissions } from "@/gestao/lib/finance/reservation-commission.server";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import { mapReservationReceivables } from "@/gestao/lib/integrations/stays/stays-receivables";
import { gestaoPath } from "@/gestao/lib/base-path";
import { reservationClients, syncReservationClients } from "@/gestao/lib/clients/clients.server";
import { isPlaceholderGuestName, reservationGuestSlots } from "@/gestao/lib/clients/clients";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { ReservationClients } from "@/gestao/components/clients/reservation-clients";
import { GuestFormLinkControl } from "@/gestao/components/guest-form/guest-form-link-control";
import { GuestFormSubmissions } from "@/gestao/components/guest-form/guest-form-submissions";
import { guestFormLink, guestFormLinkForScreen, guestFormSubmissionItems, guestFormSubmissions } from "@/gestao/lib/guest-form/guest-form.server";
import styles from "./reservation-detail.module.css";

export const dynamic = "force-dynamic";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (amount: number | null) => amount === null ? "Não informado" : brl.format(amount / 100);
const dateTime = (item: string | null | undefined) => {
  if (!item) return "Não informado pela Stays";
  const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(item) ? `${item}T12:00:00Z` : item);
  return Number.isFinite(timestamp) ? new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium", timeStyle: "short", timeZone: "America/Sao_Paulo",
  }).format(new Date(timestamp)) : item;
};

/** Consumo em conta do app ainda sem cobrança; null quando a leitura falhou (a reserva fica pendente). */
function pendingConsumptionCents(read: UnpaidConsumptionRead) {
  return read.state === "ready" ? read.bills.reduce((sum, bill) => sum + bill.totalCents, 0) : null;
}

function BackToReservations() {
  return <Link className="reservationDetailBack" href={gestaoPath("/reservas")}>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M19 12H5m6-6-6 6 6 6"/></svg>
    Todas as reservas
  </Link>;
}

function DetailSync({ syncedAt }: { syncedAt: string }) {
  return <div className="reservationDetailSync"><span>Atualizado</span><b>{dateTime(syncedAt)}</b><ReservationAutoRefresh /></div>;
}

function StayTimeline({
  checkInDate, checkInTime, checkOutDate, checkOutTime, nights,
}: { checkInDate: string; checkInTime: string | null; checkOutDate: string; checkOutTime: string | null; nights: number }) {
  return <section className="reservationStayTimeline" aria-label="Período da estadia">
    <div><span>Check-in</span><strong>{reservationStayDateLabel(checkInDate)}</strong><small>{checkInTime ?? "Horário a confirmar"}</small></div>
    <i aria-hidden="true"><b/></i>
    <div><span>Check-out</span><strong>{reservationStayDateLabel(checkOutDate)}</strong><small>{checkOutTime ?? "Horário a confirmar"}</small></div>
    <em>{nights} diária{nights === 1 ? "" : "s"}</em>
  </section>;
}

function DetailCard({ eyebrow, title, children, className = "" }: { eyebrow: string; title: string; children: ReactNode; className?: string }) {
  return <article className={`reservationDetailCard ${className}`}><p>{eyebrow}</p><h3>{title}</h3>{children}</article>;
}

function KeyValue({ items }: { items: readonly [string, ReactNode][] }) {
  return <dl className="reservationKeyValue">{items.map(([term, content]) => <div key={term}><dt>{term}</dt><dd>{content}</dd></div>)}</dl>;
}

function SectionHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <header className="reservationSectionHeading"><div><p>{eyebrow}</p><h2>{title}</h2></div><span>{description}</span></header>;
}

function DetailNavigation() {
  return <nav className={`reservationDetailNav ${styles.fourSections}`} aria-label="Seções da reserva">
    <a href="#estadia"><span>01</span><div><b>Estadia</b><small>Hóspedes e acomodação</small></div></a>
    <a href="#valores"><span>02</span><div><b>Valores</b><small>Hospedagem, extras e consumo</small></div></a>
    <a href="#financeiro"><span>03</span><div><b>Financeiro</b><small>Pagamentos e entradas</small></div></a>
    <a href="#notas"><span>04</span><div><b>Notas fiscais</b><small>Hospedagem e consumo</small></div></a>
  </nav>;
}

function ReservationHero({
  title, reference, financial, stayStage, origin, listing, guestCount, checkInDate, checkInTime, checkOutDate, checkOutTime, nights, notes, notesContext, notesEnvironment, partial = false, guestForm,
}: {
  title: string; reference: string; financial: ReturnType<typeof reservationFinancialSnapshot>; stayStage: ReservationStayStage; origin: string; listing: string;
  notes: ReservationNotesSummary | undefined; notesContext: ReservationNotesContext; notesEnvironment: string;
  guestCount: number; checkInDate: string; checkInTime: string | null; checkOutDate: string; checkOutTime: string | null;
  nights: number; partial?: boolean; guestForm?: ReactNode;
}) {
  const progress = financial.ready && financial.summary.expectedCents !== null && financial.summary.expectedCents > 0
    ? Math.max(0, Math.min(100, Math.round(financial.summary.receivedCents / financial.summary.expectedCents * 100))) : null;
  return <header className="reservationDetailHero reservationCaseHero">
    <div className="reservationHeroIdentity">
      <div className="reservationHeroEyebrow"><span>{partial ? "Dados em atualização" : "Dossiê da reserva"}</span><ReservationIndicator kind="stay" label="Estadia" value={reservationStayStageLabels[stayStage]} tone={stayStage==="hosted"?"success":stayStage==="canceled"?"danger":"neutral"}/><ReservationIndicator kind="finance" label="Financeiro" value={financial.status.state==="completed"?"Quitada":"Pendente"} tone={financial.status.state==="completed"?"success":"pending"} title={financial.status.reason}/><ReservationNoteIndicators notes={notes} stage={stayStage} checkoutPassed={notesContext.checkoutPassed} environment={notesEnvironment} expected={notesContext.expected}/></div>
      <h1>{title}</h1>
      <p>{listing} <i aria-hidden="true">·</i> {guestCount} hóspede{guestCount === 1 ? "" : "s"} <i aria-hidden="true">·</i> {origin}</p>
      <div className="reservationHeroCode"><span>Código da reserva</span><strong>{reference}</strong></div>
      {guestForm}
      <div className="reservationHeroFinancial" data-state={financial.status.state} role="status">
        <div><span>Recebido nesta reserva</span><strong>{financial.chargesAvailable ? money(financial.summary.receivedCents) : "A conferir"}</strong></div>
        <div><span>Previsto em conta</span><strong>{financial.ready && financial.summary.expectedCents !== null ? money(financial.summary.expectedCents) : "A definir"}</strong></div>
        <div><span>{financial.summary.excessCents && financial.ready ? "Excesso" : "Falta receber"}</span><strong>{financial.ready && financial.summary.remainingCents !== null ? money(financial.summary.excessCents ? financial.summary.excessCents : financial.summary.remainingCents) : "A conferir"}</strong></div>
        {progress !== null ? <div className="reservationHeroProgress" role="progressbar" aria-label="Parcela do valor previsto recebida" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><i style={{ width: `${progress}%` }}/></div> : null}
        <p>{financial.status.reason}</p>
      </div>
    </div>
    <StayTimeline checkInDate={checkInDate} checkInTime={checkInTime} checkOutDate={checkOutDate} checkOutTime={checkOutTime} nights={nights}/>
  </header>;
}

export default async function ReservationDetailPage({ params }: { params: Promise<{ reference: string }> }) {
  return measureServerPage("reservation_detail", async () => {
    const { reference } = await params;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) notFound();
    const asOfDate = businessDate(new Date());
    const result = await loadStaysReservationDetailForPage(reference);
    if (result.state === "not_found") notFound();

    if (result.state === "partial") {
      const { reservation, snapshot } = result;
      const listing = snapshot.listings.find((item) => item.externalId === reservation.listingId);
      const listingName = listing?.internalName ?? "Acomodação não informada pela Stays";
      const nights = reservationNights(reservation.checkInDate, reservation.checkOutDate);
      const adrCents = reservationAdrCents(reservation.grossCents, reservation.checkInDate, reservation.checkOutDate);
      const [receivableStore, chargeStore, prices, commissionStore, noteStore, pendingConsumption] = await Promise.all([
        listReservationReceivables({ reservationExternalId: reservation.externalId, pageSize: 100 }),
        listStayCharges(reservation.externalId),
        listPriceBooks([reservation.externalId]),
        listReservationCommissions([reservation.externalId]),
        listReservationNotes([reservation.externalId]),
        listPendingConsumptionForReservations([reservation.externalId]),
      ]);
      const notes = noteStore.notes.get(reservation.externalId);
      const charges = chargeStore.state === "connected" ? chargeStore.charges : [];
      const currentReceivables = receivableStore.state === "connected" ? receivableStore.receivables : [];
      const financial = reservationFinancialSnapshot(reservation, charges, currentReceivables, prices, chargeStore.state === "connected", pendingConsumptionCents(pendingConsumption));
      const notesContext = reservationNotesContext(reservation, financial, charges);

      return <section className="reservationDetailWorkspace reservationCaseFile"><PagePerformanceReporter routeKey="reservation_detail"/>
        <div className="reservationDetailUtility"><BackToReservations/><DetailSync syncedAt={snapshot.syncedAt}/></div>
        <ReservationHero title="Reserva em atualização" reference={reservation.reference} financial={financial} stayStage={reservationStayStage(reservation.status, reservation.checkInDate, reservation.checkOutDate, asOfDate)} origin={reservationOriginLabel(reservation.originName)} listing={listingName} guestCount={reservation.guestCount} checkInDate={reservation.checkInDate} checkInTime={reservation.checkInTime} checkOutDate={reservation.checkOutDate} checkOutTime={reservation.checkOutTime} nights={nights} notes={notes} notesContext={notesContext} notesEnvironment={noteStore.environment} partial/>
        <DetailNavigation/>

        <section className="reservationCaseSection" id="estadia">
          <SectionHeading eyebrow="Estadia" title="O essencial para receber esta reserva" description="O resumo operacional continua disponível enquanto a Stays conclui o enriquecimento dos demais dados."/>
          <div className="reservationOverviewGrid">
            <DetailCard eyebrow="Resumo preservado" title="Estadia e ocupação"><KeyValue items={[["Acomodação", listingName], ["Hóspedes", reservation.guestCount], ["Origem", reservationOriginLabel(reservation.originName)], ["Diária média", money(adrCents)]]}/></DetailCard>
            <DetailCard className="reservationAttentionCard" eyebrow="Atualização automática" title="Dados complementares pendentes"><p className="reservationDetailMessage">Contatos e pagamentos individuais não ficaram disponíveis nesta consulta. Nenhum dado foi estimado ou preenchido artificialmente.</p><KeyValue items={[["Motivo informado", result.reason], ["Próxima tentativa", "Na atualização automática da página"]]}/></DetailCard>
          </div>
        </section>

        <ReservationMoneyWorkspace reservation={reservation} charges={charges} receivables={currentReceivables} financial={financial} paymentsAvailable={receivableStore.state === "connected"} commissionStore={commissionStore} pendingConsumption={pendingConsumption}/>
        <ReservationNotesPanel reference={reservation.reference} initial={notes ?? null} checkoutPassed={notesContext.checkoutPassed} environment={noteStore.environment} nfceProduction={noteStore.nfceProduction}
          stage={reservationStayStage(reservation.status, reservation.checkInDate, reservation.checkOutDate, asOfDate)}
          expected={notesContext.expected} stamp={notesContext.stamp}/>
      </section>;
    }

    const { detail, listings } = result;
    const listing = listings.find((item) => item.externalId === detail.listingId);
    const listingName = listing?.internalName ?? "Acomodação não informada pela Stays";
    const nights = reservationNights(detail.checkInDate, detail.checkOutDate);
    const adrCents = reservationAdrCents(detail.grossCents, detail.checkInDate, detail.checkOutDate);
    // Cadastro de clientes desta reserva (corrigível aqui). Na primeira visita ele ainda não existe: grava antes de ler;
    // nas outras, só completa depois da resposta (melhor esforço; banco sem o 07 só não grava).
    let people = await reservationClients(detail.reference);
    if (people.state === "ready" && !people.clients.length) {
      const saved = await syncReservationClients(detail);
      if (saved.state === "saved") people = await reservationClients(detail.reference);
    } else {
      after(() => syncReservationClients(detail));
    }
    const readOnly = getBoundSessionIdentity((await cookies()).getAll())?.readOnly === true;
    const realName = (name: string | null | undefined) => name && !isPlaceholderGuestName(name) ? name : null;
    const registeredTitular = people.state === "ready" ? people.clients.find((client) => client.role === "titular")?.name : undefined;
    const staysTitular = realName(detail.client?.name) ?? realName(detail.primaryGuestName) ?? realName(detail.guestsList.find((guest) => guest.primary)?.name);
    const primaryGuest = registeredTitular ?? staysTitular ?? "Hóspede principal não informado";
    const companions = detail.guestsList.filter((guest) => guest.name !== staysTitular && realName(guest.name));
    const receivables = mapReservationReceivables(detail, detail.payments, listings, result.syncedAt.slice(0, 10), primaryGuest);
    const completePaymentRead = detail.paymentsState === "available" && (detail.paymentsRejectedCount ?? 0) === 0 && receivables.conflictCount === 0;
    after(() => synchronizeStaysReservationTransactions(receivables.items, { reconcileStale: completePaymentRead }));
    const [receivableStore, chargeStore, prices, commissionStore, noteStore, guestLink, guestForms, pendingConsumption] = await Promise.all([
      listReservationReceivables({ reservationExternalId: detail.externalId, pageSize: 100 }),
      listStayCharges(detail.externalId),
      listPriceBooks([detail.externalId]),
      listReservationCommissions([detail.externalId]),
      listReservationNotes([detail.externalId]),
      guestFormLink(detail.externalId),
      guestFormSubmissions({ externalId: detail.externalId }),
      listPendingConsumptionForReservations([detail.externalId]),
    ]);
    const requestHeaders = await headers();
    const siteOrigin = `${requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https"}://${requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? ""}`;
    const notes = noteStore.notes.get(detail.externalId);
    const charges = chargeStore.state === "connected" ? chargeStore.charges : [];
    const currentReceivables = receivableStore.state === "connected" ? receivableStore.receivables : [];
    const financial = reservationFinancialSnapshot(detail, charges, currentReceivables, prices, chargeStore.state === "connected", pendingConsumptionCents(pendingConsumption));
    const notesContext = reservationNotesContext(detail, financial, charges);

    return <section className="reservationDetailWorkspace reservationCaseFile"><PagePerformanceReporter routeKey="reservation_detail"/>
      <div className="reservationDetailUtility"><BackToReservations/><DetailSync syncedAt={result.syncedAt}/></div>
      <ReservationHero title={primaryGuest} reference={detail.reference} financial={financial} stayStage={reservationStayStage(detail.status, detail.checkInDate, detail.checkOutDate, asOfDate)} origin={reservationOriginLabel(detail.originName)} listing={listingName} guestCount={detail.guestCount} checkInDate={detail.checkInDate} checkInTime={detail.checkInTime} checkOutDate={detail.checkOutDate} checkOutTime={detail.checkOutTime} nights={nights} notes={notes} notesContext={notesContext} notesEnvironment={noteStore.environment}
        guestForm={<GuestFormLinkControl reference={detail.reference} readOnly={readOnly}
          initial={guestLink.state === "ready" ? guestLink.link ? guestFormLinkForScreen(guestLink.link, siteOrigin) : null : guestLink.state}/>}/>
      <DetailNavigation/>

      <section className="reservationCaseSection" id="estadia">
        <SectionHeading eyebrow="Estadia" title="Pessoas, acomodação e período" description="As informações operacionais mais usadas ficam reunidas antes dos controles financeiros."/>
        <div className="reservationOverviewGrid">
          <DetailCard className="reservationGuestCard" eyebrow="Hóspedes · acesso restrito" title="Quem está nesta reserva">
            <ReservationClients reference={detail.reference} slots={reservationGuestSlots(detail)} clients={people.state === "ready" ? people.clients : null} readOnly={readOnly}
              fallback={{ titular: staysTitular, companions: companions.map((guest) => guest.name) }}/>
          </DetailCard>
          <DetailCard className="reservationGuestCard" eyebrow="Ficha do hóspede · acesso restrito" title="Dados enviados pelo hóspede">
            {guestForms.state === "ready"
              ? <GuestFormSubmissions items={guestFormSubmissionItems(guestForms.submissions)} readOnly={readOnly}
                emptyText="Nenhuma ficha recebida ainda. Gere o link no topo da página e envie ao hóspede."/>
              : <p className="reservationDetailMessage">{guestForms.state === "missing" ? "Ficha do hóspede aguardando atualização do banco." : "Não foi possível ler as fichas agora."}</p>}
          </DetailCard>
          <DetailCard eyebrow="Acomodação e ocupação" title={listingName}><KeyValue items={[["Categoria", listing?.propertyType ?? "Não informada pela Stays"], ["Capacidade", listing ? `${listing.maxGuests} hóspede${listing.maxGuests === 1 ? "" : "s"}` : "Não informada pela Stays"], ["Ocupação", `${detail.adults ?? 0} adulto(s) · ${detail.children ?? 0} criança(s) · ${detail.infants ?? 0} bebê(s)`], ["Diária média", money(adrCents)]]}/></DetailCard>
        </div>
      </section>

      <ReservationMoneyWorkspace reservation={detail} charges={charges} receivables={currentReceivables} financial={financial} paymentsAvailable={receivableStore.state === "connected"} commissionStore={commissionStore} pendingConsumption={pendingConsumption}/>
      <ReservationNotesPanel reference={detail.reference} initial={notes ?? null} checkoutPassed={notesContext.checkoutPassed} environment={noteStore.environment} nfceProduction={noteStore.nfceProduction}
        stage={reservationStayStage(detail.status, detail.checkInDate, detail.checkOutDate, asOfDate)}
        expected={notesContext.expected} stamp={notesContext.stamp}/>
    </section>;
  });
}
