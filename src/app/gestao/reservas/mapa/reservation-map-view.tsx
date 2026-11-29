"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { addMapDays, layoutMapBars, MAP_VIEWS, type MapReservationWithFinancial, type MapUnit, type MapViewDays } from "@/gestao/lib/reservations/reservation-map";
import { MapNoteDots, MapNoteLegend, MapNoteLines, mapNoteMarks, tapOpensPreviewFirst } from "./map-note-marks";
import { clearReservationMapCache, getReservationMapCache, reservationMapCacheKey, saveReservationMapCache,
  subscribeReservationMapCache, type ReservationMapResponse } from "@/gestao/lib/reservations/reservation-map-cache";
import styles from "./reservation-map.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type PreviewPosition = { externalId: string; left: number; top: number; width: number };
const subscribeMobile = (onChange: () => void) => {
  const query = window.matchMedia("(max-width: 600px)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const mobileSnapshot = () => window.matchMedia("(max-width: 600px)").matches;
const serverMobileSnapshot = () => false;
const stageLabels = { reserved: "Reservada", hosted: "Hospedada", finalized: "Finalizada",
  blocked: "Bloqueio", maintenance: "Manutenção" } as const;
const shortDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })
  .format(new Date(`${value}T12:00:00Z`));
const longDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
  .format(new Date(`${value}T12:00:00Z`));
const weekDay = (value: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" })
  .format(new Date(`${value}T12:00:00Z`)).replace(".", "");
const syncTime = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" })
  .format(new Date(value));
const money = (cents: number | null | undefined, fallback = "A conferir") => cents === null || cents === undefined
  ? fallback : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

function FinancialPreview({ reservation, position, testNotes }: { reservation: MapReservationWithFinancial; position: PreviewPosition; testNotes: boolean }) {
  const financial = reservation.financial;
  const guest = reservation.primaryGuestName?.trim() || "Hóspede não informado pela Stays";
  return createPortal(<aside id="reservation-map-financial-tooltip" role="tooltip" className={styles.financialPreview}
    style={{ left: position.left, top: position.top, width: position.width }}>
    <header><span>Reserva {reservation.reference}</span><strong>{guest}</strong></header>
    <div className={styles.previewFacts}>
      <div><span>Hóspedes</span><strong>{reservation.guestCount > 0 ? reservation.guestCount : "A conferir"}</strong></div>
      <div><span>Estadia</span><strong>{stageLabels[reservation.stage]}</strong></div>
      <div><span>Canal</span><strong>{reservation.channel}</strong></div>
    </div>
    <div className={styles.previewTotal}><span>Total da reserva</span><strong>{money(financial?.totalCents)}</strong></div>
    <dl>
      <div><dt>Hospedagem</dt><dd>{money(financial?.lodgingCents)}</dd></div>
      <div><dt>Extras</dt><dd>{money(financial?.extrasCents)}</dd></div>
      <div><dt>Consumo</dt><dd>{money(financial?.consumptionCents)}</dd></div>
      {financial?.isOta ? <div><dt>Comissão da OTA{financial.commissionOrigin === "stays" ? " · Stays"
        : financial.commissionOrigin === "manual" ? " · manual" : financial.commissionOrigin === "batch" ? " · lote" : ""}</dt>
        <dd>{money(financial.commissionCents, financial.commissionOrigin === "stale" ? "Revisar" : "A definir")}</dd></div> : null}
    </dl>
    <dl className={styles.previewSettlement}>
      <div><dt>Previsto em conta</dt><dd>{money(financial?.expectedCents, "A definir")}</dd></div>
      <div><dt>Recebido nesta reserva</dt><dd>{money(financial?.receivedCents)}</dd></div>
      <div><dt>Falta receber</dt><dd>{money(financial?.remainingCents, "A definir")}</dd></div>
    </dl>
    <MapNoteLines notes={reservation.notes} stage={reservation.stage} testNotes={testNotes} />
    <p className={styles.previewTouchHint}>Toque de novo na reserva para abrir a ficha.</p>
    <footer data-state={financial?.status ?? "pending"}>{financial?.status === "completed" ? "Financeiro quitado" : "Financeiro pendente"}</footer>
  </aside>, document.getElementById("gestao-root") ?? document.body);
}

function UnitRow({ unit, reservations, start, days, today, dayWidth, onPreview, onDismiss, previewId, testNotes }: {
  unit: MapUnit; reservations: readonly MapReservationWithFinancial[]; start: string; days: MapViewDays; today: string;
  dayWidth: number; onPreview: (reservation: MapReservationWithFinancial, element: HTMLElement) => void;
  onDismiss: () => void; previewId: string | null; testNotes: boolean;
}) {
  const { bars, lanes } = layoutMapBars(reservations, start, days);
  // Toque: o que se sabia quando o dedo encostou na barra (o resumo dela já estava aberto?).
  const tap = useRef<{ id: string; wasOpen: boolean } | null>(null);
  return <tr style={{ height: 16 + lanes * 40 }}>
    <th scope="row" className={styles.unitCell}><strong>{unit.internalName}</strong>
      <small>{unit.status === "active" ? bars.length ? `${bars.length} reserva${bars.length === 1 ? "" : "s"}` : "Sem reservas no período" : "Unidade não ativa"}</small>
    </th>
    {Array.from({ length: days }, (_, index) => {
      const day = addMapDays(start, index);
      const weekend = [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
      return <td key={day} className={`${styles.dayCell} ${day === today ? styles.todayCell : ""} ${weekend ? styles.weekendCell : ""}`}>
        {index === 0 ? bars.map(bar => {
          const r = bar.reservation;
          const guest = r.stage === "blocked" || r.stage === "maintenance"
            ? stageLabels[r.stage] : r.primaryGuestName?.trim() || "Hóspede não informado pela Stays";
          const noteLabels = mapNoteMarks(r.notes, r.stage, testNotes).map(line => line.label);
          const details = [`${guest} · ${r.reference} · ${stageLabels[r.stage]} · ${shortDate(r.checkInDate)} a ${shortDate(r.checkOutDate)} · ${r.guestCount} hóspede${r.guestCount === 1 ? "" : "s"}`,
            ...noteLabels].join(" · ");
          const geometry = { left: bar.left * dayWidth, width: bar.width * dayWidth, top: 10 + bar.lane * 40 };
          const hasFinancialPreview = r.stage !== "blocked" && r.stage !== "maintenance";
          return <Link key={r.externalId} href={gestaoPath(`/reservas/${encodeURIComponent(r.reference)}`)}
            className={styles.bar} data-stage={r.stage} data-clipped-start={bar.clippedStart || undefined}
            data-clipped-end={bar.clippedEnd || undefined} style={geometry} title={hasFinancialPreview ? undefined : details}
            onMouseEnter={hasFinancialPreview ? event => onPreview(r, event.currentTarget) : undefined} onMouseLeave={onDismiss}
            onFocus={hasFinancialPreview ? event => onPreview(r, event.currentTarget) : undefined} onBlur={onDismiss}
            onPointerDown={hasFinancialPreview ? event => { tap.current = event.pointerType === "touch" ? { id: r.externalId, wasOpen: previewId === r.externalId } : null; } : undefined}
            onClick={hasFinancialPreview ? event => {
              // No celular o primeiro toque só mostra o resumo (com as notas por extenso); o segundo abre a reserva.
              const first = tapOpensPreviewFirst(tap.current, r.externalId);
              tap.current = null;
              if (first) { event.preventDefault(); onPreview(r, event.currentTarget); }
            } : undefined}
            aria-describedby={hasFinancialPreview && previewId === r.externalId ? "reservation-map-financial-tooltip" : undefined}
            aria-label={`Abrir reserva ${r.reference}: ${details}`}>
            <span>{guest}</span><MapNoteDots notes={r.notes} stage={r.stage} testNotes={testNotes} /><small>{r.reference}</small>
          </Link>;
        }) : null}
      </td>;
    })}
  </tr>;
}

export function ReservationMapView({ today, testNotes }: { today: string;
  /** false = nota de consumo ligada em produção: o mapa não mostra nenhum sinal de nota de teste. Obrigatório: quem monta o mapa decide. */ testNotes: boolean }) {
  const minStart = `${today.slice(0, 4)}-01-01`;
  const initial = addMapDays(today, -2);
  const [start, setStart] = useState(initial < minStart ? minStart : initial);
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, serverMobileSnapshot);
  const dayWidth = mobile ? 66 : 104;
  const unitWidth = mobile ? 142 : 246;
  const [viewOverride, setViewOverride] = useState<MapViewDays | null>(null);
  const days: MapViewDays = viewOverride ?? (mobile ? 7 : 15);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; error: string | null } | null>(null);
  const [previewPosition, setPreviewPosition] = useState<PreviewPosition | null>(null);
  const cacheKey = reservationMapCacheKey(today, start, days);
  const cached = useSyncExternalStore(subscribeReservationMapCache,
    () => getReservationMapCache(cacheKey), () => null);
  const requestKey = `${cacheKey}:${refresh}`;

  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") setRefresh(value => value + 1); }, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") setRefresh(value => value + 1); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ start, days: String(days) });
    fetch(gestaoPath(`/api/reservations/map?${params}`), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 401 || response.status === 403 || response.redirected) {
          clearReservationMapCache();
          throw new Error("Sessão expirada. Entre novamente para consultar o mapa.");
        }
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Não foi possível consultar o mapa.");
        return body as ReservationMapResponse;
      }).then(data => {
        if (controller.signal.aborted) return;
        saveReservationMapCache(cacheKey, data);
        setResult({ key: requestKey, error: null });
      }).catch(caught => {
        if (controller.signal.aborted) return;
        setResult({ key: requestKey, error: caught instanceof Error && /^(Período inválido|Este período|A Stays está|Não autorizado|Sessão expirada)/.test(caught.message)
          ? caught.message : "Não foi possível consultar o mapa. Tente novamente." });
      });
    return () => controller.abort();
  }, [start, days, cacheKey, requestKey]);

  const visible = cached?.data.start === start && cached.data.days === days ? cached.data : null;
  const error = result?.key === requestKey ? result.error : null;
  const loading = result?.key !== requestKey;
  const syncState = error ? "error" : loading || visible?.cacheState === "stale" || visible?.sourceState === "stored" ? "loading" : "ready";
  const dates = useMemo(() => Array.from({ length: days }, (_, index) => addMapDays(start, index)), [start, days]);
  const end = dates.at(-1)!;
  const byUnit = useMemo(() => {
    const groups = new Map<string, MapReservationWithFinancial[]>();
    for (const reservation of visible?.reservations ?? []) {
      const list = groups.get(reservation.listingId) ?? [];
      list.push(reservation); groups.set(reservation.listingId, list);
    }
    return groups;
  }, [visible]);
  const preview = visible?.reservations.find(reservation => reservation.externalId === previewPosition?.externalId);
  const showPreview = (reservation: MapReservationWithFinancial, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    // Altura estimada do resumo, já com as duas linhas das notas fiscais (sem medir o elemento).
    const estimatedHeight = 500;
    const top = rect.bottom + estimatedHeight + 12 < window.innerHeight
      ? rect.bottom + 8 : Math.max(12, rect.top - estimatedHeight - 8);
    setPreviewPosition({ externalId: reservation.externalId, left, top, width });
  };
  const previous = addMapDays(start, -days);
  return <section className={styles.workspace} aria-labelledby="map-title">
    <header className={styles.hero}><div><p className={styles.kicker}>Hospedagem · operação</p><h1 id="map-title">Mapa de reservas</h1>
      <p>Uma visão das suítes, entradas e saídas. Selecione uma reserva para abrir seus detalhes.</p></div>
      <Link href={gestaoPath("/reservas")}>Ver lista de reservas <span aria-hidden="true">↗</span></Link>
    </header>

    <div className={styles.toolbar}>
      <div className={styles.periodControls}><button type="button" onClick={() => setStart(previous < minStart ? minStart : previous)} disabled={start <= minStart} aria-label="Período anterior">←</button>
        <button type="button" className={styles.todayButton} onClick={() => setStart(initial < minStart ? minStart : initial)}>Hoje</button>
        <button type="button" onClick={() => setStart(addMapDays(start, days))} aria-label="Próximo período">→</button></div>
      <strong className={styles.periodLabel}>{longDate(start)} — {longDate(end)}</strong>
      <div className={styles.viewControls} role="group" aria-label="Dias visíveis">
        {MAP_VIEWS.map(view => <button key={view} type="button" aria-pressed={days === view} onClick={() => setViewOverride(view)}>{view} dias</button>)}
      </div>
    </div>

    {visible ? <><section className={styles.metrics} aria-label="Indicadores de hoje">
      <div><span>Ocupação hoje</span><strong>{visible.metrics.occupancyPercent === null ? "—" : `${visible.metrics.occupancyPercent}%`}</strong><small>{visible.metrics.occupied} de {visible.metrics.units} unidades ativas</small></div>
      <div><span>Entradas hoje</span><strong>{visible.metrics.arrivals}</strong><small>Previstas na Stays</small></div>
      <div><span>Saídas hoje</span><strong>{visible.metrics.departures}</strong><small>Previstas na Stays</small></div>
      <div><span>Hóspedes em estadia</span><strong>{visible.metrics.inHouseGuests}</strong><small>{visible.metrics.available} {visible.metrics.available === 1 ? "unidade disponível" : "unidades disponíveis"}</small></div>
    </section>
      <div className={styles.sourceLine}><div className={styles.syncMeta} role="status" aria-live="polite">
        <span className={styles.syncBadge} data-state={syncState}>
          <i aria-hidden="true"/>{error ? "Atualização falhou · dados salvos" : loading || visible.cacheState === "stale" || visible.sourceState === "stored" ? "Dados salvos · conferindo atualizações" : "Mapa atualizado"}
        </span><span>Stays: {syncTime(visible.syncedAt)}</span>
      </div><span>Atualização automática a cada 60 s</span></div>
      <div className={styles.scrollHint}>Deslize para ver os próximos dias. A coluna de suítes permanece visível.</div>
      <div className={styles.mapScroller} tabIndex={0} aria-label="Mapa de suítes e datas; role horizontalmente para ver todos os dias"
        onScroll={() => setPreviewPosition(null)}>
        <table className={styles.mapTable} style={{ width: unitWidth + days * dayWidth }}>
          <thead><tr><th scope="col" className={styles.unitHeading}>Suíte <small>{visible.units.length} no inventário</small></th>
            {dates.map(day => {
              const weekend = [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
              return <th key={day} scope="col" className={`${day === today ? styles.todayHeading : ""} ${weekend ? styles.weekendHeading : ""}`}>
                <span>{weekDay(day)}</span><strong>{shortDate(day)}</strong></th>;
            })}</tr></thead>
          <tbody>{visible.units.map(unit => <UnitRow key={unit.externalId} unit={unit}
            reservations={byUnit.get(unit.externalId) ?? []} start={start} days={days} today={today} dayWidth={dayWidth}
            onPreview={showPreview} onDismiss={() => setPreviewPosition(null)} previewId={previewPosition?.externalId ?? null} testNotes={testNotes} />)}</tbody>
        </table>
        {!visible.units.length ? <p className={styles.empty}>Nenhuma unidade foi retornada pela Stays para esta propriedade.</p> : null}
      </div>
      {preview && previewPosition ? <FinancialPreview reservation={preview} position={previewPosition} testNotes={testNotes} /> : null}
      <div className={styles.legend} aria-label="Legenda das reservas">
        {(["reserved", "hosted", "finalized", "blocked", "maintenance"] as const).map(stage => <span key={stage}><i data-stage={stage}/>{stageLabels[stage]}</span>)}
      </div>
      <MapNoteLegend testNotes={testNotes} />
      {visible.unassigned.length ? <section className={styles.unassigned} aria-label="Reservas sem suíte identificada">
        <strong>{visible.unassigned.length} reserva{visible.unassigned.length === 1 ? "" : "s"} sem suíte encontrada no inventário</strong>
        <p>Estas reservas vieram da Stays, mas a suíte informada não consta entre as unidades retornadas. Elas não foram posicionadas na grade.</p>
        <div>{visible.unassigned.map(reservation => <Link key={reservation.externalId}
          href={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`)}>Ver reserva {reservation.reference}</Link>)}</div>
      </section> : null}
      <p className={styles.note}>Os dois pontinhos em cada reserva mostram a nota de hospedagem (círculo) e a nota de consumo (quadradinho); passe o mouse sobre a reserva para ler por extenso; no celular, o primeiro toque mostra o resumo e o segundo abre a reserva. “Indisponível” quer dizer que a consulta falhou agora, não que a nota não existe.{testNotes ? " “Teste” é nota emitida no ambiente de teste, sem valor fiscal." : ""}</p>
      <p className={styles.note}>As cores indicam a fase da estadia pela data, não confirmam check-in ou check-out. Bloqueios e manutenções aparecem na grade; reservas canceladas não aparecem. O mapa é somente leitura: alterações operacionais continuam na Stays.</p>
    </> : <div className={styles.emptyState} role="status" aria-live="polite">
      {error ? <><strong>Mapa indisponível</strong><p>{error}</p><button type="button" onClick={() => setRefresh(value => value + 1)}>Tentar novamente</button></>
        : <><span className={styles.syncBadge} data-state="loading"><i aria-hidden="true"/>Consultando reservas</span>
          <div className={styles.initialSkeleton} aria-hidden="true"><div/><div/><div/><div/></div></>}
    </div>}
  </section>;
}
