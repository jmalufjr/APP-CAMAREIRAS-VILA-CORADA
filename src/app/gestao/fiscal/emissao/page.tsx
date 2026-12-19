import type { Metadata } from "next";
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
import { ReservationInvoicePdf } from "@/gestao/components/reservations/reservation-invoice-pdf";
import { FISCAL_ENV } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { lodgingWaiverActions } from "@/gestao/lib/integrations/fiscal/lodging-waiver";
import { getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { ButtonLink, Disclosure, FISCAL_TRAIL, FiscalPage, InlineNotice, Section, Stack } from "../_ui";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { loadEmissionBoard, type EmissionRow } from "../fiscal-data.server";
import { calendarDay, daysAgoKey, money, normalizeText, pageParam, paginate } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import {
  emissionActions, issuedInvoiceDifferenceCents, lodgingDifferenceCents, lodgingForecastCents, matchesEmissionFilter, missingSentence,
  parseEmissionFilter, parseEmissionPeriod, selectedInvoiceFailure, splitConsumption, summarizeEmission,
} from "./emission-board";
import { EmissionRowActions, InvoiceForm } from "./emission-row";
import { EMISSION_LEAD, EmissionView, type EmissionListRow } from "./emission-view";
import styles from "./emission.module.css";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Emitir notas · Vila Corada" };

type Search = { reserva?: string; q?: string; falta?: string; periodo?: string; pagina?: string };
const PAGE_SIZE = 25;

/** A nota de hospedagem de uma reserva: a composição do valor, a emissão (pela confirmação compartilhada) e as consultas ao portal. */
async function SelectedInvoice({ reference }: { reference: string }) {
  const loaded = await getInvoiceEditor(reference).then(editor => ({ editor, failure: "" }),
    (error: unknown) => ({ editor: null, failure: error instanceof Error ? error.message : "" }));
  const editor = loaded.editor;
  if (!editor) {
    // Reserva cancelada ou sem valor para esta nota é definitivo: a frase diz isso, sem pedir para tentar de novo.
    const view = selectedInvoiceFailure(loaded.failure);
    return <InlineNotice tone={view.tone} title={view.title}>{view.text}</InlineNotice>;
  }
  const { current, invoice } = editor;
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const canWrite = await canStartFiscalSync(identity);
  const difference = invoice ? issuedInvoiceDifferenceCents({ status: invoice.status, amountCents: Number(invoice.amount_cents), scope: invoice.scope },
    { scope: current.scope, amountCents: current.amountCents, stayTotalCents: current.financial.summary.totalCents, expectedCents: editor.expectedCents }) : null;
  return <Section title={`Reserva ${reference}`} id="preparacao" padded={false}
    description={`Estadia de ${calendarDay(current.reservation.checkInDate)} a ${calendarDay(current.reservation.checkOutDate)}`}
    actions={<ButtonLink size="sm" href={gestaoPath(`/reservas/${encodeURIComponent(reference)}#notas`)}>Abrir a reserva</ButtonLink>}>
    <div className={styles.cardBody}><Stack>
      <dl className={styles.composition}>
        <div><dt>Hospedagem</dt><dd>{money(current.financial.split.lodgingCents)}</dd></div>
        <div><dt>Extras</dt><dd>{money(current.financial.summary.extrasCents)}</dd></div>
        <div data-total="true"><dt>Valor desta nota</dt><dd>{money(current.amountCents)}</dd></div>
        {current.importedConsumptionCents > 0 ? <div><dt>Consumo (fora desta nota, sai em nota de consumo)</dt><dd>{money(current.importedConsumptionCents)}</dd></div> : null}
      </dl>
      <p className={styles.hint}>Esta nota leva só a hospedagem e os extras. {current.importedConsumptionCents > 0
        ? "O consumo da reserva fica fora dela: cada conta tem a sua nota de consumo, emitida em “Emitir notas” ou na página da reserva."
        : "O consumo nunca entra nesta nota: ele sai em nota de consumo."} A comissão do canal de venda não é descontada do valor da nota.</p>
      {invoice?.status === "issued" ? <InlineNotice tone="ok" title={`Nota de hospedagem nº ${invoice.number} emitida`}>Valor da nota: {money(invoice.amount_cents)}.</InlineNotice> : null}
      {difference ? <InlineNotice tone="warn" title="A nota e a reserva têm valores diferentes">
        A nota saiu por {money(Number(invoice!.amount_cents))} e a reserva hoje vale {money(Math.abs(difference))} {difference > 0 ? "a mais" : "a menos"} do que isso.
        Se a diferença veio de um lançamento feito depois da emissão, veja com a contabilidade se a nota deve ser cancelada no portal e emitida de novo.
      </InlineNotice> : null}
      <InvoiceForm key={`${reference}:${invoice?.revision ?? 0}`} invoiceId={invoice?.id} reference={reference} revision={invoice?.revision ?? 0}
        status={invoice?.status ?? null} eligible={invoiceCheckoutPassed(current.reservation.checkOutDate, current.reservation.checkOutTime)}
        configured={issuanceConfigured()} canWrite={canWrite} />
    </Stack></div>
    {editor.history.length > 0 ? <Disclosure summary="Notas anteriores desta reserva">{editor.history.map((event, index) =>
      <p className={styles.hint} key={index}>Nota nº {event.number} · {event.status === "cancelled" ? "Cancelada" : "Emitida"} · {new Date(event.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" })}
        {invoice && event.number ? <>{" "}<ReservationInvoicePdf id={invoice.id} number={event.number} cancelled={event.status === "cancelled"} label="Ver PDF" quiet/></> : null}</p>)}</Disclosure> : null}
  </Section>;
}

export default async function FiscalIssuancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  if (search.reserva) {
    const reference = /^[A-Za-z0-9_-]{1,80}$/.test(search.reserva) ? search.reserva : null;
    return <FiscalPage title="Nota de hospedagem" trail={[...FISCAL_TRAIL, { label: "Emitir notas", href: fiscalSectionHref("issue") }]}
      lead="Confira a reserva antes de emitir. Nenhuma nota sai sozinha."
      actions={<ButtonLink href={fiscalSectionHref("issue")}>Voltar para as reservas com nota pendente</ButtonLink>}>
      {reference ? <SelectedInvoice reference={reference} /> : <InlineNotice tone="warn" title="Reserva não encontrada">Volte à lista e escolha a reserva de novo.</InlineNotice>}
    </FiscalPage>;
  }

  triggerFiscalCollection();
  const filter = parseEmissionFilter(search.falta);
  const period = parseEmissionPeriod(search.periodo);
  const board = await loadEmissionBoard(period.days === null ? null : daysAgoKey(period.days));

  if (board.state === "unavailable") return <FiscalPage title="Emitir notas" lead={EMISSION_LEAD}
    actions={<ButtonLink href={fiscalSectionHref("issued")}>Ver notas emitidas</ButtonLink>}>
    <InlineNotice tone="warn" title={board.reason === "reservations" ? "As reservas não puderam ser consultadas agora" : "As notas não puderam ser consultadas agora"}>
      Sem essa consulta não dá para dizer quais reservas já têm nota. Nada foi emitido nem alterado; atualize a página em instantes.
    </InlineNotice>
  </FiscalPage>;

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

  const listRows: EmissionListRow[] = visible.map(row => {
    const reservation = row.reservation;
    const reservationCharges = charges.charges.get(reservation.externalId) ?? [];
    const financial = reservationFinancialSnapshot(reservation, reservationCharges, [], prices, charges.state === "connected");
    const reliable = financial.pricesAvailable && financial.chargesAvailable && !financial.stale && reservation.currency === "BRL";
    const split = charges.state === "connected" ? splitConsumption(reservationCharges) : null;
    const totalCents = reliable && split ? financial.summary.totalCents : null;
    const expectedCents = totalCents !== null && split ? lodgingForecastCents(totalCents, split, consumptionNoteLive) : null;
    return {
      key: reservation.externalId, reference: reservation.reference, guest: guestName(row),
      stay: `${calendarDay(reservation.checkInDate)} a ${calendarDay(reservation.checkOutDate)}`, status: missingSentence(row.need),
      pending: row.need.lodging || row.need.consumption || row.need.problems > 0, notes: row.notes, split,
      expectedCents,
      differenceCents: split ? lodgingDifferenceCents(row.notes.lodging, totalCents, split) : null,
      actions: emissionActions(row.notes, { canWrite, testEnvironment, hasAccounts: !!split?.accountIds.length }),
      // Cortesia 100%: oferecida só com a próxima nota valendo exatamente R$ 0,00; o servidor confere de novo.
      waiver: lodgingWaiverActions(row.notes.lodging, expectedCents, canWrite),
    };
  });

  return <EmissionView summary={summarizeEmission(board.rows.map(row => row.need))} filter={filter} period={period} periodChosen={!!search.periodo}
    search={term ? (search.q ?? "").trim() : ""} rows={listRows} total={pageData.total} page={pageData.page} pageCount={pageData.pageCount}
    testEnvironment={board.environment === "homologation"} lodgingAvailable={board.lodgingAvailable} consumptionAvailable={board.consumptionAvailable}
    consumptionNoteLive={consumptionNoteLive} canWrite={canWrite} Row={EmissionRowActions} />;
}
