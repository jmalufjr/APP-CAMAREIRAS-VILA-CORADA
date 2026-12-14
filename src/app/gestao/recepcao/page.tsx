import type { Metadata } from "next";
import Link from "next/link";
import { PagePerformanceReporter } from "@/gestao/components/observability/performance-reporter";
import { ReservationAutoRefresh } from "@/gestao/components/reservations/reservation-auto-refresh";
import { getStaysHospitalitySnapshotForPage, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { businessDate } from "@/gestao/lib/integrations/stays/stays.server";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { loadReservationMapFinancials } from "@/gestao/lib/reservations/reservation-map-financial.server";
import type { MapFinancial } from "@/gestao/lib/reservations/reservation-map";
import { addMapDays, mapDate } from "@/gestao/lib/reservations/reservation-map";
import { receptionPayment } from "@/gestao/lib/reservations/reception-payment";
import { buildReceptionDay, buildReceptionForecast } from "@/gestao/lib/reservations/reception-board";
import { reservationOriginLabel } from "@/gestao/lib/reservations/reservation-display";
import { measureServerPage } from "@/gestao/lib/observability/performance-observability.server";
import type { ReceptionGuestForm } from "@/gestao/lib/reservations/reception-guest-form";
import { loadReceptionGuestForms } from "@/gestao/lib/reservations/reception-guest-form.server";
import { ReceptionLanes } from "./reception-lanes";
import styles from "./reception.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Recepção · Vila Corada" };
const money = (cents: number | null | undefined) => cents === null || cents === undefined ? "A conferir"
  : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const fullDate = (value: string) => {
  const label = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "long", timeZone: "UTC" })
    .format(new Date(`${value}T12:00:00Z`));
  return label[0].toUpperCase() + label.slice(1);
};
const shortDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" })
  .format(new Date(`${value}T12:00:00Z`)).replace(" de ", " ").replace(".", "");
const syncTime = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" })
  .format(new Date(value));

const LINK_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>;
const FORM_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>;
const DONE_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>;

/** Os dois sinais da ficha do hóspede no card: o link (gerado ou já enviado) e a ficha (pendente, recebida ou conferida). */
function GuestFormSignals({ value }: { value: ReceptionGuestForm }) {
  const done = (state: string) => state === "sent" || state === "received" || state === "reviewed";
  return <ul className={styles.formSignals} aria-label="Ficha do hóspede">
    {[{ key: "link", icon: LINK_ICON, ...value.link }, { key: "form", icon: FORM_ICON, ...value.form }].map(signal =>
      <li key={signal.key} className={styles.formSignal} data-kind={signal.key} data-state={signal.state} title={signal.detail}>
        <span className={styles.formSignalIcon}>{signal.icon}</span><span>{signal.label}</span>
        {done(signal.state) ? <span className={styles.formSignalDone}>{DONE_ICON}</span> : null}
        <span className={styles.visuallyHidden}>: {signal.detail}</span></li>)}
  </ul>;
}

function ReservationLine({ reservation, unitName, guestName, financial, guestForm }: {
  reservation: StaysReservationCore; unitName: string; guestName: string | null; financial: MapFinancial | null; guestForm: ReceptionGuestForm | null;
}) {
  const payment = receptionPayment(financial);
  const received = financial?.receivedCents ?? null;
  return <article className={styles.reservation} data-ota={financial?.isOta || undefined}>
    <div className={styles.reservationMain}>
      <div className={styles.unitTag}>{unitName}</div>
      <div className={styles.guestBlock}><strong>{guestName ?? "Hóspede a conferir"}</strong><span>{reservation.reference} · {reservationOriginLabel(reservation.originName)} · {reservation.guestCount} hóspede{reservation.guestCount === 1 ? "" : "s"}</span>
        <small>{shortDate(reservation.checkInDate)} → {shortDate(reservation.checkOutDate)}{reservation.checkInTime ? ` · entrada ${reservation.checkInTime}` : ""}{reservation.checkOutTime ? ` · saída ${reservation.checkOutTime}` : ""}</small></div>
      {guestForm ? <GuestFormSignals value={guestForm}/> : null}
      <div className={styles.paymentHeadline} data-state={payment.state}><span>{payment.label}</span>
        <strong>{payment.amountCents === null ? "—" : money(payment.amountCents)}</strong><small>{payment.amountCaption}</small></div>
    </div>
    <div className={styles.paymentProgress}><div className={styles.progressTrack} data-state={payment.state} role="progressbar"
      aria-label="Pagamento recebido em conta" aria-valuemin={0} aria-valuemax={100} aria-valuenow={payment.percent ?? undefined}
      aria-valuetext={payment.percent === null ? "Percentual indisponível" : `${payment.percent}% recebido${payment.state === "paid" ? ", quitado" : ""}`}>
      {payment.percent !== null ? <span style={{ width: `${payment.percent}%` }}/>: null}</div>
      <small>{payment.percent === null ? "A conferir" : `${payment.percent}% pago`}</small></div>
    <div className={styles.reservationFooter}><span>Total {money(financial?.totalCents)} · Recebido {money(received)}</span>
      <div><details className={styles.details}><summary>Ver valores</summary><div className={styles.detailGrid}>
        <span>Hospedagem <b>{money(financial?.lodgingCents)}</b></span><span>Extras <b>{money(financial?.extrasCents)}</b></span>
        <span>Consumo <b>{money(financial?.consumptionCents)}</b></span><span>Comissão OTA <b>{financial?.isOta ? money(financial.commissionCents) : "Não se aplica"}</b></span>
        <span>Total da estadia <b>{money(financial?.totalCents)}</b></span><span>{payment.preview ? "Repasse estimado" : "Previsto em conta"} <b>{money(payment.expectedCents)}</b></span>
        <span>Recebido em conta <b>{money(received)}</b></span><span>{payment.preview ? "Estimativa a receber" : "Falta receber"} <b>{money(payment.remainingCents)}</b></span>
        <span>Pagamento informado pela Stays <b>{money(reservation.paidCents)}</b></span>
        <p>{financial?.isOta ? "O hóspede pode ter pago à OTA; o repasse para a pousada é separado." : "A informação da Stays não substitui as entradas financeiras registradas."}</p>
      </div></details><Link className={styles.openReservation} href={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`)}>Abrir reserva</Link></div>
    </div>
  </article>;
}

function Lane({ title, subtitle, reservations, units, names, financials, guestForms, tone }: {
  title: string; subtitle: string; reservations: StaysReservationCore[]; units: ReadonlyMap<string, string>;
  names: ReadonlyMap<string, string>; financials: ReadonlyMap<string, MapFinancial>; guestForms: ReadonlyMap<string, ReceptionGuestForm> | null;
  tone: "arrival" | "house" | "departure";
}) {
  return <section className={styles.lane} data-tone={tone} aria-label={title}>
    <header><div><span className={styles.laneDot}/><div><h2>{title}</h2><p>{subtitle}</p></div></div><strong>{reservations.length}</strong></header>
    <div className={styles.laneItems}>{reservations.length ? reservations.map(reservation => <ReservationLine key={reservation.externalId}
      reservation={reservation} unitName={units.get(reservation.listingId) ?? "Suíte a conferir"}
      guestName={names.get(reservation.externalId) ?? null} financial={financials.get(reservation.externalId) ?? null}
      guestForm={guestForms?.get(reservation.externalId) ?? null}/>)
      : <p className={styles.empty}>Nenhuma reserva prevista nesta etapa para o dia selecionado.</p>}</div>
  </section>;
}

export default async function ReceptionPage({ searchParams }: { searchParams: Promise<{ date?: string; horizon?: string }> }) {
  return measureServerPage("reception", async () => {
    const [search, snapshot] = await Promise.all([searchParams, getStaysHospitalitySnapshotForPage()]);
    const today = businessDate(new Date());
    const date = search.date && mapDate(search.date) !== null ? search.date : today;
    const horizon: 7 | 14 = search.horizon === "14" ? 14 : 7;
    if (snapshot.state !== "connected" || !snapshot.complete) return <section className={styles.workspace}><PagePerformanceReporter routeKey="reception"/>
      <header className={styles.hero}><span>Hospedagem · operação</span><h1>Recepção</h1><p>Chegadas, saídas e situação financeira da estadia em uma só visão.</p></header>
      <div className={styles.unavailable} role="status"><strong>Dados completos indisponíveis</strong><p>Não vamos exibir uma escala parcial. Atualize a página quando a Stays voltar a responder.</p></div>
    </section>;
    if (date < snapshot.window.from || date > snapshot.window.to)
      return <section className={styles.workspace}><h1>Recepção</h1><p className={styles.unavailable}>A data escolhida está fora da cobertura das reservas. <Link href={gestaoPath("/recepcao")}>Voltar para hoje</Link></p></section>;
    const day = buildReceptionDay(snapshot.listings, snapshot.reservations, date);
    const forecast = buildReceptionForecast(snapshot.listings, snapshot.reservations, date, horizon);
    const visible = [...new Map([...day.arrivals, ...day.continuing, ...day.departures]
      .map(reservation => [reservation.externalId, reservation])).values()];
    const ids = visible.map(reservation => reservation.externalId);
    const [financials, readModels, guestForms] = await Promise.all([loadReservationMapFinancials(visible), listReservationCardReadModels(ids),
      loadReceptionGuestForms(ids)]);
    const names = new Map(visible.flatMap(reservation => {
      const name = reservation.primaryGuestName?.trim() || readModels.guestNames.get(reservation.externalId)?.trim();
      return name ? [[reservation.externalId, name] as const] : [];
    }));
    const missing = visible.filter(reservation => !names.has(reservation.externalId));
    const fetchedNames = missing.length ? await getVisiblePrimaryGuestNames(missing) : new Map<string, string>();
    for (const [id, name] of fetchedNames) names.set(id, name);
    const units = new Map(snapshot.listings.map(listing => [listing.externalId, listing.internalName]));
    const directPending = visible.filter(reservation => {
      const financial = financials.get(reservation.externalId);
      return financial && !financial.isOta && financial.remainingCents !== null && financial.remainingCents > 0;
    }).length;
    const unknownFinance = visible.filter(reservation =>
      receptionPayment(financials.get(reservation.externalId) ?? null).expectedCents === null).length;
    const href = (target: string) => gestaoPath(`/recepcao?date=${target}&horizon=${horizon}`);
    return <section className={styles.workspace}><PagePerformanceReporter routeKey="reception"/>
      <header className={styles.hero}><div><span>Hospedagem · operação diária</span><h1>Recepção</h1><p>Uma escala para receber, acompanhar e encerrar estadias com os valores à vista.</p></div>
        <Link href={gestaoPath("/reservas/mapa")} className={styles.mapLink}><span className={styles.mapIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7.5 3v4M16.5 3v4M3 10h18M7 14h4M13 17h4"/></svg></span><span className={styles.mapLabel}><strong>Mapa de reservas</strong><small>Ocupação por suíte</small></span></Link></header>
      <div className={styles.toolbar}><div className={styles.dateSwitch}><Link href={href(addMapDays(date, -1))} aria-label="Dia anterior">←</Link>
        <Link href={href(today)} aria-current={date === today ? "date" : undefined}>Hoje</Link><Link href={href(addMapDays(date, 1))} aria-label="Próximo dia">→</Link></div>
        <form action={gestaoPath("/recepcao")} method="get"><label>Escolher dia <input type="date" name="date" defaultValue={date} min={snapshot.window.from} max={snapshot.window.to}/></label>
          <input type="hidden" name="horizon" value={horizon}/><button type="submit">Ver dia</button></form>
        <div className={styles.sync}><span>{snapshot.sourceState === "stored" ? "Dados salvos · atualizando origem" : "Stays consultada"} · {syncTime(snapshot.syncedAt)}</span><ReservationAutoRefresh seconds={60} description="Atualizações em segundo plano a cada 60s"/></div></div>
      <section className={styles.dayboard} aria-labelledby="reception-date"><div className={styles.dayboardTop}><div><p>ESCALA DO DIA</p><h2 id="reception-date">{fullDate(date)}</h2><span>Previsões baseadas nas datas das reservas; não confirmam check-in ou checkout realizado.</span></div>
        <div className={styles.occupancy}><span>Ocupação da noite</span><strong>{day.occupancyPercent === null ? "—" : `${day.occupancyPercent}%`}</strong><small>{day.occupied} de {day.activeUnits} suítes ativas</small></div></div>
        <div className={styles.occupancyTrack} aria-hidden="true"><span style={{ width: `${day.occupancyPercent ?? 0}%` }}/></div>
        <div className={styles.metrics}><div><span>Chegadas</span><b>{day.arrivals.length}</b></div><div><span>Continuam na casa</span><b>{day.continuing.length}</b></div>
          <div><span>Saídas</span><b>{day.departures.length}</b></div><div><span>Disponíveis à noite</span><b>{day.available}</b></div>
          <div><span>Hóspedes previstos</span><b>{day.overnightGuests}</b></div><div><span>Recebimento direto pendente</span><b>{directPending}</b></div></div>
      </section>
      {day.blocked || day.unassigned || day.overlappingUnits || unknownFinance ? <div className={styles.attention} role="status">
        <strong>A conferir</strong><span>{[day.blocked ? `${day.blocked} suíte${day.blocked === 1 ? "" : "s"} bloqueada${day.blocked === 1 ? "" : "s"}` : "",
          day.unassigned ? `${day.unassigned} reserva${day.unassigned === 1 ? "" : "s"} sem suíte ativa` : "",
          day.overlappingUnits ? `${day.overlappingUnits} suíte${day.overlappingUnits === 1 ? "" : "s"} com sobreposição` : "",
          unknownFinance ? `${unknownFinance} reserva${unknownFinance === 1 ? "" : "s"} sem valor a receber definido` : ""].filter(Boolean).join(" · ")}</span></div> : null}
      <ReceptionLanes arrivalCount={day.arrivals.length} departureCount={day.departures.length} houseCount={day.continuing.length}
        arrivals={<Lane title="Chegadas" subtitle="Check-ins previstos" reservations={day.arrivals} units={units} names={names} financials={financials} guestForms={guestForms} tone="arrival"/>}
        house={<Lane title="Na casa" subtitle="Estadias que continuam" reservations={day.continuing} units={units} names={names} financials={financials} guestForms={guestForms} tone="house"/>}
        departures={<Lane title="Saídas" subtitle="Checkouts previstos" reservations={day.departures} units={units} names={names} financials={financials} guestForms={guestForms} tone="departure"/>}/>
      <section className={styles.forecast} aria-labelledby="forecast-heading"><div className={styles.forecastHeading}><div><span>PRÓXIMOS DIAS</span><h2 id="forecast-heading">O que vem pela frente</h2><p>Ocupação projetada para cada noite; saídas liberam a suíte antes do próximo pernoite.</p></div>
        <div className={styles.horizon} role="group" aria-label="Período da projeção"><Link href={gestaoPath(`/recepcao?date=${date}&horizon=7`)} aria-current={horizon === 7 ? "true" : undefined}>7 dias</Link><Link href={gestaoPath(`/recepcao?date=${date}&horizon=14`)} aria-current={horizon === 14 ? "true" : undefined}>14 dias</Link></div></div>
        <div className={styles.forecastList}>{forecast.map(next => <Link key={next.date} href={href(next.date)} className={styles.forecastRow}>
          <time dateTime={next.date}>{shortDate(next.date)}</time><span className={styles.forecastBar}><i style={{ width: `${next.occupancyPercent ?? 0}%` }}/></span>
          <strong>{next.occupancyPercent === null ? "—" : `${next.occupancyPercent}%`}</strong><small>{next.occupied}/{next.activeUnits} suítes</small>
          <span className={styles.forecastMovements}>+{next.arrivals.length} chegam · −{next.departures.length} saem</span></Link>)}</div>
      </section>
      <p className={styles.footnote}>O status financeiro considera entradas efetivamente distribuídas à reserva. Pagamentos informados pela Stays são exibidos separadamente; nas OTAs, saldo pendente pode ser repasse à pousada, não dívida do hóspede.</p>
    </section>;
  });
}
