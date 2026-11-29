import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { listReservationCardReadModels } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { listVisibleStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import { listPriceBooks } from "@/gestao/lib/finance/reservation-pricing.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { invoiceCheckoutPassed } from "@/gestao/lib/integrations/fiscal/invoice";
import { getInvoiceEditor, issuanceConfigured } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { FISCAL_ENV } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { loadEmissionBoard, type EmissionRow } from "../fiscal-data.server";
import { calendarDay, daysAgoKey, money, normalizeText, pageParam, paginate, plural } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { EmptyState, Notice, PageHeader, Pagination } from "../fiscal-ui";
import shared from "../fiscal.module.css";
import {
  EMISSION_FILTERS, EMISSION_PERIODS, emissionActions, issuedInvoiceDifferenceCents, lodgingDifferenceCents, lodgingForecastCents, matchesEmissionFilter,
  missingSentence, parseEmissionFilter, parseEmissionPeriod, selectedInvoiceFailure, splitConsumption, summarizeEmission,
} from "./emission-board";
import { ConsumptionCell, LodgingCell } from "./emission-cells";
import { EmissionRowActions } from "./emission-row";
import { InvoiceForm } from "./InvoiceForm";
import styles from "./issuance.module.css";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Emitir notas · Vila Corada" };

type Search = { reserva?: string; q?: string; falta?: string; periodo?: string; pagina?: string };
const PAGE_SIZE = 50;

/** Preparação e autorização da nota de hospedagem de uma reserva (o caminho que já existia, mantido). */
async function SelectedInvoice({ reference }: { reference: string }) {
  const loaded = await getInvoiceEditor(reference).then(editor => ({ editor, failure: "" }),
    (error: unknown) => ({ editor: null, failure: error instanceof Error ? error.message : "" }));
  const editor = loaded.editor;
  if (!editor) {
    // Reserva cancelada ou sem valor para esta nota é definitivo: a frase diz isso, sem pedir para tentar de novo.
    const view = selectedInvoiceFailure(loaded.failure);
    return <Notice tone={view.tone} title={view.title}>{view.text}</Notice>;
  }
  const { current, invoice, recipient, changed } = editor;
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const canWrite = await canStartFiscalSync(identity);
  const difference = invoice ? issuedInvoiceDifferenceCents({ status: invoice.status, amountCents: Number(invoice.amount_cents), scope: invoice.scope },
    { scope: current.scope, amountCents: current.amountCents, stayTotalCents: current.financial.summary.totalCents }) : null;
  return <section className={styles.panel} id="preparacao">
    <div className={styles.panelHeader}>
      <div><span className={styles.kicker}>Nota de hospedagem</span><h2>Reserva {reference}</h2>
        <p className={styles.hint}>Estadia de {calendarDay(current.reservation.checkInDate)} a {calendarDay(current.reservation.checkOutDate)}</p></div>
      <Link className={styles.secondary} href={gestaoPath(`/reservas/${encodeURIComponent(reference)}#notas`)}>Abrir a reserva</Link>
    </div>
    <dl className={styles.composition}>
      <div><dt>Hospedagem</dt><dd>{money(current.financial.split.lodgingCents)}</dd></div>
      <div><dt>Extras</dt><dd>{money(current.financial.summary.extrasCents)}</dd></div>
      <div><dt>Consumo que sai nesta nota</dt><dd>{money(Math.max(0, current.financial.summary.consumptionCents - current.importedConsumptionCents))}</dd></div>
      <div><dt>Valor desta nota</dt><dd>{money(current.amountCents)}</dd></div>
      {current.importedConsumptionCents > 0 ? <div><dt>Consumo com nota própria (fora desta nota)</dt><dd>{money(current.importedConsumptionCents)}</dd></div> : null}
    </dl>
    <p className={styles.hint}>{current.importedConsumptionCents > 0
      ? "O consumo do bar e do frigobar que tem nota própria (nota de consumo) fica fora desta nota; ele é emitido em “Emitir notas” ou na página da reserva."
      : "Esta nota leva a hospedagem, os extras e o consumo da estadia."} A comissão do canal de venda não é descontada do valor da nota.</p>
    {invoice?.status === "draft" && <p className={styles.success} role="status">Dados salvos. Confira abaixo e autorize somente quando estiver tudo certo.</p>}
    {invoice?.status === "issued" && <p className={styles.success}>Nota de hospedagem nº {invoice.number} emitida · valor {money(invoice.amount_cents)}.</p>}
    {difference ? <Notice tone="warn" title="A nota e a reserva têm valores diferentes">
      A nota saiu por {money(Number(invoice!.amount_cents))} e a reserva hoje vale {money(Math.abs(difference))} {difference > 0 ? "a mais" : "a menos"} do que isso.
      Se a diferença veio de um lançamento feito depois da emissão, veja com a contabilidade se a nota deve ser cancelada no portal e emitida de novo.
    </Notice> : null}
    <InvoiceForm key={`${reference}:${invoice?.revision ?? 0}`} invoiceId={invoice?.id} reference={reference} revision={invoice?.revision ?? 0}
      status={invoice?.status ?? null} recipient={recipient} changed={changed} amountCents={current.amountCents}
      eligible={invoiceCheckoutPassed(current.reservation.checkOutDate, current.reservation.checkOutTime)}
      configured={issuanceConfigured()} canWrite={canWrite} />
    {editor.history.length > 0 && <details><summary>Notas anteriores desta reserva</summary>{editor.history.map((event, index) =>
      <p className={styles.hint} key={index}>Nota nº {event.number} · {event.status === "cancelled" ? "Cancelada" : "Emitida"} · {new Date(event.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" })}</p>)}</details>}
  </section>;
}

export default async function FiscalIssuancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  if (search.reserva) {
    const reference = /^[A-Za-z0-9_-]{1,80}$/.test(search.reserva) ? search.reserva : null;
    // shared.tokens traz as cores dos avisos (Notice) para esta tela, que ainda usa a moldura antiga.
    return <div className={`${styles.workspace} ${shared.tokens}`}>
      <header className={styles.heading}><Link className={styles.secondary} href={fiscalSectionHref("issue")}>Voltar para as reservas com nota pendente</Link>
        <h1>Nota de hospedagem</h1><p>Confira a reserva antes de autorizar. Nenhuma nota sai sozinha.</p></header>
      {reference ? <SelectedInvoice reference={reference} /> : <Notice tone="warn" title="Reserva não encontrada">Volte à lista e escolha a reserva de novo.</Notice>}
    </div>;
  }

  triggerFiscalCollection();
  const filter = parseEmissionFilter(search.falta);
  const period = parseEmissionPeriod(search.periodo);
  const board = await loadEmissionBoard(period.days === null ? null : daysAgoKey(period.days));
  const header = <PageHeader eyebrow="Fiscal · Emitir" title="Emitir notas"
    lead="Reservas já encerradas e o que falta em cada uma: a nota de hospedagem e a nota de consumo do bar e do frigobar. Emita aqui mesmo: cada botão mostra o valor e só envia depois da sua confirmação." />;

  if (board.state === "unavailable") return <div className={shared.page}>
    {header}
    <Notice tone="warn" title={board.reason === "reservations" ? "As reservas não puderam ser consultadas agora" : "As notas não puderam ser consultadas agora"}>
      Sem essa consulta não dá para dizer quais reservas já têm nota. Nada foi emitido nem alterado; atualize a página em instantes.
    </Notice>
  </div>;

  const summary = summarizeEmission(board.rows.map(row => row.need));
  const term = normalizeText(search.q);
  let rows: EmissionRow[] = board.rows.filter(row => matchesEmissionFilter(row.need, filter));
  let knownNames: ReadonlyMap<string, string> = new Map();
  if (term) {
    const exact = rows.filter(row => normalizeText(row.reservation.reference) === term);
    if (exact.length) rows = exact;
    else {
      const unnamed = rows.filter(row => !row.reservation.primaryGuestName).map(row => row.reservation.externalId);
      knownNames = unnamed.length ? (await listReservationCardReadModels(unnamed)).guestNames : knownNames;
      rows = rows.filter(row => normalizeText(`${row.reservation.reference} ${row.reservation.primaryGuestName ?? knownNames.get(row.reservation.externalId) ?? ""}`).includes(term));
    }
  }
  const pageData = paginate(rows, pageParam(search.pagina), PAGE_SIZE);
  const visible = pageData.items;
  const ids = visible.map(row => row.reservation.externalId);
  const [charges, prices, cardModels] = await Promise.all([listVisibleStayCharges(ids), listPriceBooks(ids), listReservationCardReadModels(ids)]);
  const canWrite = await canStartFiscalSync(getBoundSessionIdentity((await cookies()).getAll()));
  const consumptionNoteOn = process.env[FISCAL_ENV.nfceIssuanceEnabled] === "true";
  // A nota de consumo só "vale" quando está ligada E em produção; em teste nada muda na nota de hospedagem.
  const consumptionNoteLive = board.nfceProduction;
  const testEnvironment = consumptionNoteOn && board.environment === "homologation";
  const stillUnnamed = visible.filter(row => !row.reservation.primaryGuestName && !cardModels.guestNames.get(row.reservation.externalId)
    && !knownNames.get(row.reservation.externalId)).map(row => row.reservation);
  const fetchedNames = stillUnnamed.length ? await getVisiblePrimaryGuestNames(stillUnnamed) : new Map<string, string>();
  const guestName = (row: EmissionRow) => row.reservation.primaryGuestName ?? cardModels.guestNames.get(row.reservation.externalId)
    ?? knownNames.get(row.reservation.externalId) ?? fetchedNames.get(row.reservation.externalId) ?? "Nome não informado";
  const href = (page: number) => gestaoPath(`/fiscal/emissao?${new URLSearchParams({
    ...(search.q ? { q: search.q } : {}), ...(filter !== "pendentes" ? { falta: filter } : {}),
    ...(search.periodo ? { periodo: period.key } : {}), ...(page > 1 ? { pagina: String(page) } : {}),
  })}`);

  return <div className={shared.page}>
    {header}
    {board.environment === "homologation" ? <Notice tone="warn" title="Nota de consumo em ambiente de teste">
      As notas de consumo emitidas agora são de teste e não têm valor fiscal: aparecem como “Teste”, nunca como emitidas, e o consumo continua saindo na nota de hospedagem. Quem liga a nota de consumo de verdade é quem cuida do sistema; o ambiente atual aparece em Situação.
    </Notice> : null}
    {!board.lodgingAvailable || !board.consumptionAvailable ? <Notice tone="warn" title="Consulta incompleta">
      {!board.lodgingAvailable ? "As notas de hospedagem" : "As notas de consumo"} não puderam ser consultadas agora. As colunas marcadas como “Indisponível” não significam que a nota não existe.
    </Notice> : null}

    <section className={shared.panel} aria-labelledby="emitir-lista">
      <div className={shared.panelHead}>
        <div><h2 id="emitir-lista">Reservas encerradas</h2>
          <p>{period.days === null ? "Todas as reservas conhecidas pelo sistema" : `Check-out nos ${period.label.toLowerCase()}`} · {plural(summary.lodgingMissing, "reserva sem nota de hospedagem", "reservas sem nota de hospedagem")} · {plural(summary.consumptionAccountsMissing, "conta de consumo sem nota", "contas de consumo sem nota")}</p></div>
      </div>
      <form className={shared.filters} method="get" action={gestaoPath("/fiscal/emissao")}>
        <label data-grow="true">Buscar reserva ou hóspede<input type="search" name="q" defaultValue={search.q ?? ""} placeholder="Nome ou código da reserva" /></label>
        <label>Mostrar<select name="falta" defaultValue={filter}>{EMISSION_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        <label>Período<select name="periodo" defaultValue={period.key}>{EMISSION_PERIODS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        <button className={shared.button} type="submit">Filtrar</button>
      </form>
      {visible.length ? <div className={shared.tableWrap}><table className={shared.table}>
        <thead><tr><th>Reserva</th><th>Estadia</th><th>Nota de hospedagem</th><th>Nota de consumo</th><th><span className={shared.srOnly}>Ações</span></th></tr></thead>
        <tbody>{visible.map(row => {
          const reservation = row.reservation;
          const reservationCharges = charges.charges.get(reservation.externalId) ?? [];
          const financial = reservationFinancialSnapshot(reservation, reservationCharges, [], prices, charges.state === "connected");
          const reliable = financial.pricesAvailable && financial.chargesAvailable && !financial.stale && reservation.currency === "BRL";
          const split = charges.state === "connected" ? splitConsumption(reservationCharges) : null;
          const totalCents = reliable && split ? financial.summary.totalCents : null;
          const actions = emissionActions(row.notes, { canWrite, testEnvironment, hasAccounts: !!split?.accountIds.length });
          const pending = row.need.lodging || row.need.consumption || row.need.problems > 0;
          const name = guestName(row);
          return <tr key={reservation.externalId}>
            <td data-label="Reserva"><div><strong>{name}</strong><small>Reserva {reservation.reference}</small></div></td>
            <td data-label="Estadia"><div>{calendarDay(reservation.checkInDate)} a {calendarDay(reservation.checkOutDate)}<small>{missingSentence(row.need)}</small></div></td>
            <td data-label="Hospedagem"><LodgingCell notes={row.notes}
              expectedCents={totalCents !== null && split ? lodgingForecastCents(totalCents, split, consumptionNoteLive) : null}
              differenceCents={split ? lodgingDifferenceCents(row.notes.lodging, totalCents, split) : null} /></td>
            <td data-label="Consumo"><ConsumptionCell notes={row.notes} split={split} /></td>
            <td data-label=""><EmissionRowActions reference={reservation.reference} guest={name}
              reservationHref={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}#notas`)}
              lodging={actions.lodging} consumption={actions.consumption} consumptionIsTest={actions.consumptionIsTest}
              accountIds={split?.accountIds ?? []} pending={pending} /></td>
          </tr>;
        })}</tbody>
      </table></div> : <EmptyState title={term ? "Nenhuma reserva encontrada" : filter === "todas" ? "Nenhuma reserva encerrada neste período" : "Nada pendente neste período"}>
        {term ? "Nenhuma reserva deste filtro combina com a busca. Confira o nome ou o código, ou troque o filtro para “Todas as reservas encerradas”."
          : filter === "todas" ? "Aumente o período para ver reservas mais antigas."
          : "Todas as reservas encerradas do período estão com as notas em dia. Para conferir as já emitidas, troque o filtro para “Todas as reservas encerradas”."}
      </EmptyState>}
      <Pagination page={pageData.page} pageCount={pageData.pageCount} href={href} label="Páginas das reservas" />
    </section>
    <p className={shared.footnote}>
      {consumptionNoteLive
        ? "O valor previsto da nota de hospedagem soma hospedagem, extras e o consumo lançado ou ajustado à mão. O consumo do bar e do frigobar vindo do aplicativo sai na nota de consumo; a taxa de serviço fica fora dela."
        : "Enquanto a nota de consumo não estiver valendo de verdade, o valor previsto da nota de hospedagem soma hospedagem, extras e todo o consumo da estadia."}
      {" "}“Pendente” considera só as notas feitas por este sistema: se alguma nota foi emitida por fora, confira antes de emitir outra.
      {canWrite ? "" : " Seu acesso permite consultar; emitir exige um administrador."}
    </p>
  </div>;
}
