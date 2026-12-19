import "server-only";
import { gestaoPath } from "@/gestao/lib/base-path";
import { listExistingStayChargesByReference, listStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listConsumptionBillIdsForReservation } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import {
  EXTERNAL_LODGING_NOTE_NUMBER, UNCHARGED_PAID_ACCOUNT_MESSAGE, consumptionAccountState, consumptionNoteKey, isImportedConsumption,
  lodgingNoteMayCarryConsumption, nfceMode, nfceProductionActive, nfceStartDate, oldLodgingNoteCoverage, routingBillFacts,
  type ConsumptionResolve, type ConsumptionRoute, type ConsumptionRouteReason, type OldLodgingNoteCoverage, type RoutingBillFacts, type RoutingCharge,
  type RoutingLodgingInvoice,
} from "./consumption-note-routing";
import {
  invoiceCheckoutPassed, lodgingInvoiceDiffers, lodgingNoteBreakdown, type InvoiceScope, type InvoiceState, type LodgingNoteBreakdown,
} from "./invoice";
import { getInvoiceEditor, issuanceConfigured, listInvoices } from "./invoice.server";
import { LODGING_WAIVER_DESCRIPTION, isLiveLodgingInvoice, lodgingWaiverEligibility, lodgingWaiverSentence, type LodgingWaiverView } from "./lodging-waiver";
import { getLodgingWaiver } from "./lodging-waiver.server";
import { getExternalNoteLink } from "./external-notes.server";
import { nfceIssuanceEnabled, nfceIssuanceEnvironment } from "./nfce-config.server";
import type { NfceConsumerView } from "./nfce-consumer";
import { SERVICE_CHARGE_ONLY_MESSAGE, formatBrl } from "./nfce-items";
import { nfceErrorMessage } from "./nfce-errors";
import { nfceIssuanceReadiness, previewNfce } from "./nfce-issuance.server";
import {
  LODGING_BEFORE_CHECKOUT_DESCRIPTION, LODGING_CANCELLED_DESCRIPTION, NOTE_STATE_LABELS, consumptionNoteState, lodgingNoteState,
  nfceRejectionCheckPending, testNoteSignal,
  type NfceBlock, type NfceDocumentSummary, type NfceEnvironment, type NfceIssuePreview, type NoteState,
} from "./notes-contract";
import { listNfceConsumers, listNfceDocuments, nfceReadEnvironment } from "./notes-read.server";
import { latestGuestForm } from "@/gestao/lib/guest-form/guest-form.server";
import { guestFormInvoiceRecipient, type GuestFormData } from "@/gestao/lib/guest-form/guest-form";

/**
 * Resumo completo das notas de UMA reserva, para o painel "Notas fiscais" do detalhe da reserva:
 * a nota de hospedagem (NFS-e) e cada conta de consumo com a prévia e a situação da sua nota (NFC-e).
 * Só leitura: nada aqui emite, consulta a SEFAZ ou grava.
 *
 * O estado de cada conta vem de consumptionAccountState (consumption-note-routing.ts), a mesma regra dos selos da
 * lista, do mapa e do topo da reserva: só nota de produção conta; nota de teste só acende hasTestNote, e só enquanto
 * a nota de consumo não está ligada em produção (testNoteSignal, a mesma regra dos selos).
 */

const REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_ACCOUNTS = 10;

export type LodgingNoteCard = {
  /** false quando não foi possível conferir a nota de hospedagem agora. */
  available: boolean;
  state: NoteState;
  stateLabel: string;
  invoice: { id: string; status: InvoiceState; revision: number; number: string | null; amountCents: number; scope: InvoiceScope;
    /** Data e hora da emissão da nota emitida (ou cancelada); null quando não dá para ler agora. */ issuedAt: string | null } | null;
  /** Valor da nota: o da nota já enviada, ou o que seria emitido agora. É o que a confirmação mostra e manda em expectedAmountCents. */
  amountCents: number | null;
  /**
   * O que compõe amountCents: diárias + extras lançados na reserva + consumo que sai dentro da nota (as partes somam
   * o valor da nota). null quando não foi possível conferir, ou quando a nota já enviada vale diferente do que a
   * reserva soma hoje (aí a composição de hoje não é a da nota).
   */
  breakdown: LodgingNoteBreakdown | null;
  /** Quanto uma nota só de hospedagem valeria HOJE (diárias + extras, sem consumo nenhum); null quando não foi possível conferir. */
  todayAmountCents: number | null;
  /** Consumo da reserva que fica FORA desta nota (todo o consumo: ele sai em nota de consumo). */
  consumptionOutsideCents: number | null;
  /** Só nota ANTIGA: ela saiu levando consumo dentro. Nota nova nunca leva; null quando não foi possível conferir. */
  includesConsumption: boolean | null;
  /**
   * Só nota "lodging_only" enviada: ela pode ser ANTIGA, com consumo dentro, pelo texto e pela data gravados nela
   * (lodgingNoteMayCarryConsumption). false = nota nova. null quando não há nota enviada ou não foi possível conferir.
   */
  oldRule: boolean | null;
  /**
   * Tomador informado na preparação; null = sem tomador identificado. O e-mail vai junto porque o painel da
   * reserva prepara a nota de novo antes de autorizar: sem ele, o e-mail já salvo seria regravado em branco.
   */
  recipient: { name: string; document: string; email: string; phone?: string } | null;
  /** Texto do serviço que vai (ou foi) na nota; null quando não foi possível conferir a reserva. */
  description: string | null;
  /** Data de competência (dia do serviço) salva na preparação ou, antes disso, o padrão (check-out); null quando não deu para conferir. */
  competence?: string | null;
  /** Data do check-out da reserva, para a confirmação oferecer "usar o check-out"; null quando não deu para conferir. */
  checkOutDate?: string | null;
  /** O check-out já passou (a nota só sai depois dele); null quando não foi possível conferir. */
  eligible: boolean | null;
  /** A emissão de notas de hospedagem está ligada no servidor. */
  configured: boolean;
  /** Nota emitida com valor diferente do que a reserva cobra hoje ("conferir diferença"). */
  amountMismatch: boolean;
  /** Valor que a nota emitida deveria ter hoje, conforme o scope dela; null quando não dá para comparar. */
  currentAmountCents: number | null;
  /** Avisos em frase curta, com link para resolver. */
  blocks: { code: string; message: string; href?: string }[];
  /** Onde preparar, autorizar e consultar a nota de hospedagem. */
  manageHref: string;
  pdfHref: string | null;
  /** XML da nota autorizada (só administrador da área fiscal consegue baixar). */
  xmlHref: string | null;
  /**
   * Marcação "Cortesia 100% (sem nota)" ativa; null = sem marcação, ou não foi possível ler (aí tudo fica como antes).
   * Sem nota viva, a cortesia deixa o estado em "not_applicable" com o aviso LODGING_WAIVED em blocks.
   */
  waiver: LodgingWaiverView | null;
  /** O servidor aceitaria marcar a cortesia agora: nota de R$ 0,00, sem nota viva e sem marcação. */
  canWaive: boolean;
  /** false = nota emitida fora do sistema que ainda não foi ligada à nota do portal nacional: não há PDF nem XML. */
  filesAvailable?: boolean;
  /** true = a nota de agora foi emitida fora do sistema (no portal nacional): o sistema não a cancela. */
  external?: boolean;
  /** Notas de hospedagem desta reserva canceladas antes da nota de agora (a mais recente primeiro): o PDF continua disponível. */
  cancelledNotes?: { number: string; cancelledAt: string | null }[];
};
export type ConsumptionAccountCard = {
  /** Chave da nota: a conta do aplicativo ou, no consumo lançado à mão, a cobrança da reserva. */
  accountId: string;
  /** "manual" = consumo lançado à mão na reserva (sem conta no aplicativo). */
  source: "account" | "manual";
  /** Descrição do consumo lançado à mão, para o título do cartão; null nas contas do aplicativo. */
  title: string | null;
  suiteLabel: string | null;
  /** Estado REAL da conta: só nota de produção conta. Nota de teste nunca vira "emitida". */
  state: NoteState;
  stateLabel: string;
  /** "lodging_note" só no caso histórico (nota de hospedagem antiga que já levou este consumo). */
  route: ConsumptionRoute | null;
  routeReason: ConsumptionRouteReason | null;
  /** Motivo da pendência em frase curta (ex.: "Consumo lançado sem os produtos. Para emitir a nota de consumo, lance os produtos pelo aplicativo..."). */
  routeMessage: string | null;
  /** Onde resolver a pendência (Fiscal > Situação, a reserva); null quando não há link. */
  routeHref: string | null;
  /** Aviso que NÃO bloqueia (ex.: "Conta antiga: confira antes de emitir"). */
  routeWarning: string | null;
  /** A confirmação da emissão pede a forma de pagamento (conta paga sem forma registrada, ou consumo lançado à mão). */
  paymentChoiceRequired: boolean;
  /** Existe nota de TESTE (homologação) emitida para esta conta. Com a nota de consumo ligada em produção, sempre false. */
  hasTestNote: boolean;
  /** Prévia ao vivo; null quando não foi possível ler a conta agora (ver previewError). */
  preview: NfceIssuePreview | null;
  previewError: { code: string; message: string } | null;
  /**
   * Nota em vigor (ou a última tentativa) desta conta no ambiente configurado. Em teste, document.state é "test".
   * Nota emitida traz document.protocol (protocolo de autorização) e document.issuedAt (data e hora da autorização).
   */
  document: NfceDocumentSummary | null;
  /**
   * Cliente identificado na nota de `document`: CPF ou CNPJ MASCARADO ("***.456.789-**", "**.345.678/0001-**") e o
   * nome informado na emissão (null quando a nota saiu só com o documento). O documento inteiro nunca vem para a tela.
   * null = nota sem identificação do cliente, conta sem nota, ou não foi possível ler agora
   * (document.consumerIdentified continua dizendo se a nota tem cliente).
   */
  consumer: NfceConsumerView | null;
  /** Todas as tentativas desta conta no ambiente configurado, da mais recente para a mais antiga. */
  history: NfceDocumentSummary[];
  /** "Taxa de serviço (fora da nota): R$ x", para o valor da nota não parecer erro. */
  serviceFeeNote: string | null;
  actions: { issue: boolean; query: boolean; cancel: boolean; download: boolean };
  pdfHref: string | null;
  xmlHref: string | null;
  /** XML do evento de cancelamento, quando a nota está cancelada (só administrador da área fiscal consegue baixar). */
  cancellationXmlHref: string | null;
};
/**
 * Titular da reserva como está cadastrado na Stays, para as duas notas saírem em nome dele (decisão de 02/12/2026:
 * a nota sai com os dados de quem se hospedou, o beneficiário do serviço). cpf null = a Stays não tem CPF válido.
 * Vai só para a sessão que abre a confirmação de emissão; o CPF nunca entra em log nem em lista.
 */
export type ReservationGuestForNote = { name: string; email: string | null; cpf: string | null; foreignDocument: boolean; phone?: string | null;
  /** Veio da ficha do hóspede: "cpf" pode ser o CNPJ que ele indicou para as notas. */ fromGuestForm?: true };
export type ReservationNotesPanel = {
  reference: string;
  reservationExternalId: string;
  /** null = não foi possível ler o cadastro do titular agora (a emissão segue com o que a pessoa informar). */
  guest: ReservationGuestForNote | null;
  lodging: LodgingNoteCard;
  consumption: {
    available: boolean;
    /** Ambiente configurado: é o da prévia e o das notas em document/history. */
    environment: NfceEnvironment;
    /** true = o servidor está no ambiente de teste: o que for emitido agora é nota de teste, sem valor fiscal. */
    testMode: boolean;
    /** A nota de consumo está ligada em produção (regra de consumption-note-routing.ts). */
    nfceProduction: boolean;
    /** Chaves do servidor prontas para emitir nota de consumo. */
    issuanceReady: boolean;
    /** Estado REAL do consumo da reserva: o mesmo dos selos da lista, do mapa e do topo. */
    state: NoteState;
    stateLabel: string;
    hasTestNote: boolean;
    accounts: ConsumptionAccountCard[];
    /** true quando há mais contas do que o painel mostra. */
    truncated: boolean;
  };
};

export class ReservationNotesError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "RESERVATION_NOT_FOUND" | "SOURCE_UNAVAILABLE") { super(code); this.name = "ReservationNotesError"; }
}
export function reservationNotesErrorMessage(error: unknown): { code: string; message: string; status: number } {
  const code = error instanceof ReservationNotesError ? error.code : "SOURCE_UNAVAILABLE";
  if (code === "INVALID_INPUT") return { code, message: "Reserva inválida.", status: 400 };
  if (code === "RESERVATION_NOT_FOUND") return { code, message: "Reserva não encontrada.", status: 404 };
  return { code, message: "Não foi possível consultar as notas desta reserva agora. Tente de novo em instantes.", status: 503 };
}

/** Identificador da reserva na Stays a partir do código curto; sem a Stays, pelo que a gestão já tem gravado. */
async function resolveExternalId(reference: string): Promise<string> {
  const snapshot = await getStaysHospitalitySnapshot().catch(() => null);
  if (snapshot?.state === "connected") {
    const listed = snapshot.reservations.find(reservation => reservation.reference === reference);
    if (listed) return listed.externalId;
    if (snapshot.complete) {
      // Fora da janela da Stays ainda pode haver cobrança antiga gravada na gestão.
      const stored = await listExistingStayChargesByReference(reference);
      const id = stored.charges[0]?.reservationExternalId;
      if (id) return id;
      throw new ReservationNotesError(stored.state === "connected" ? "RESERVATION_NOT_FOUND" : "SOURCE_UNAVAILABLE");
    }
  }
  const stored = await listExistingStayChargesByReference(reference);
  const id = stored.charges[0]?.reservationExternalId;
  if (!id) throw new ReservationNotesError("SOURCE_UNAVAILABLE");
  return id;
}

/**
 * O cartão da nota de hospedagem e, só para uso do servidor, o que a nota só de hospedagem antiga levou
 * (oldLodgingNote): as prévias das notas de consumo usam a mesma conferência, sem ler a reserva de novo.
 */
async function lodgingCard(reference: string, externalId: string): Promise<{ card: LodgingNoteCard; oldLodgingNote?: OldLodgingNoteCoverage;
  /** Titular cadastrado na Stays, quando a reserva foi lida agora. */ guest?: ReservationGuestForNote | null;
  /** A nota com o que está gravado nela (texto do serviço e envio), para a regra do consumo. */ routingInvoice: RoutingLodgingInvoice }> {
  const manageHref = gestaoPath(`/fiscal/emissao?reserva=${encodeURIComponent(reference)}`);
  const pdfHref = (id: string) => gestaoPath(`/api/reservations/invoices/${id}/pdf`);
  const xmlHref = (id: string) => gestaoPath(`/api/reservations/invoices/${id}/xml`);
  const configured = issuanceConfigured();
  let editorError = "";
  let noAmountCents: number | null = null;
  const [editor, waiverRead] = await Promise.all([
    getInvoiceEditor(reference).catch((error: unknown) => {
      editorError = error instanceof Error ? error.message : "";
      // InvoiceNoAmountError (invoice.server.ts) traz o valor calculado: a cortesia só vale com exatamente R$ 0,00.
      const amount = (error as { amountCents?: unknown } | null)?.amountCents;
      if (editorError === "INVOICE_NO_AMOUNT" && typeof amount === "number") noAmountCents = amount;
      return null;
    }),
    // undefined = não foi possível ler as marcações: nada muda (a nota continua como antes, sem oferecer cortesia).
    getLodgingWaiver(externalId).catch(() => undefined),
  ]);
  const waiver = waiverRead ?? null;
  const waiverBlock = (current: LodgingWaiverView) => ({ code: "LODGING_WAIVED", message: `${LODGING_WAIVER_DESCRIPTION}. ${lodgingWaiverSentence(current)}.` });
  if (editor && editor.current.reservation.externalId === externalId) {
    const { current, invoice } = editor;
    const recorded = lodgingNoteState(invoice?.status);
    const sent = !!invoice && ["submitting", "unknown", "issued", "cancelled"].includes(invoice.status);
    const eligible = invoiceCheckoutPassed(current.reservation.checkOutDate, current.reservation.checkOutTime);
    // Cortesia 100% marcada e nenhuma nota viva: "Não se aplica". A reserva hoje daria nota com valor: avisa.
    const waived = !!waiver && !isLiveLodgingInvoice(invoice?.status ?? null);
    // Antes do check-out não há nada a emitir: neutro ("Não se aplica"), nunca "Pendente".
    const state: NoteState = waived || (recorded === "pending" && !eligible) ? "not_applicable" : recorded;
    const blocks: LodgingNoteCard["blocks"] = [];
    if (waived) {
      blocks.push(waiverBlock(waiver!));
      if (current.amountCents > 0) blocks.push({ code: "LODGING_WAIVER_STALE", href: manageHref, message: `A reserva hoje daria uma nota de hospedagem de ${formatBrl(current.amountCents)}. `
        + "Se a cortesia não vale mais, desfaça a cortesia e emita a nota." });
    }
    else if (recorded === "pending" || recorded === "rejected" || recorded === "cancelled") {
      if (!configured) blocks.push({ code: "ISSUANCE_DISABLED", message: "A emissão de notas de hospedagem ainda não foi ligada no servidor.", href: gestaoPath("/fiscal/situacao") });
      if (!eligible) blocks.push({ code: "CHECKOUT_REQUIRED", message: `${LODGING_BEFORE_CHECKOUT_DESCRIPTION}.` });
      if (editor.changed) blocks.push({ code: "TOTAL_CHANGED", message: "Os dados da reserva mudaram depois da preparação. Ao emitir, a nota é conferida de novo com os valores de hoje.", href: manageHref });
      if (recorded === "rejected") blocks.push({ code: "INVOICE_REJECTED", message: "A nota de hospedagem foi recusada. Confira os dados e emita de novo.", href: manageHref });
    }
    if (recorded === "processing") blocks.push({ code: "IN_PROGRESS", message: "A nota de hospedagem foi enviada e aguarda confirmação. Consulte o resultado; não será feito outro envio.", href: manageHref });
    const amountMismatch = lodgingInvoiceDiffers(invoice, editor.expectedCents);
    if (amountMismatch) blocks.push({ code: "AMOUNT_DIFFERENT", href: manageHref, message: `A nota foi emitida por ${formatBrl(Number(invoice!.amount_cents))}, mas hoje a reserva soma ${formatBrl(editor.expectedCents)} `
      + "para esta nota. Confira a diferença: a nota emitida não muda sozinha." });
    const named = editor.recipient.name.trim() && editor.recipient.document.trim();
    const downloadable = !!invoice && (invoice.status === "issued" || invoice.status === "cancelled");
    const amountCents = sent ? Number(invoice!.amount_cents) : current.amountCents;
    // Composição do valor, com os mesmos números que a nota usa (diárias e extras da reserva). Nota já enviada só
    // ganha composição quando a reserva de hoje ainda soma o valor dela; senão vale o aviso de diferença.
    const financial = (current as { financial?: Partial<typeof current.financial> }).financial;
    const breakdown = financial?.book && financial.split && (!sent || editor.expectedCents === amountCents)
      ? lodgingNoteBreakdown({ noteCents: amountCents, bookTotalCents: financial.book.totalCents, extrasCents: financial.split.extrasCents,
        undifferentiated: financial.split.undifferentiated }) : null;
    return { oldLodgingNote: editor.oldLodgingNote, routingInvoice: invoice, guest: guestForNote(current.reservation.client), card: {
      available: true, state, stateLabel: NOTE_STATE_LABELS[state],
      invoice: invoice ? { id: invoice.id, status: invoice.status, revision: invoice.revision, number: invoice.number,
        amountCents: Number(invoice.amount_cents), scope: invoice.scope,
        // "Emitida em", igual ao cartão da nota de consumo: só para nota emitida ou cancelada.
        issuedAt: downloadable ? editor.issuedAt ?? null : null } : null,
      amountCents, breakdown, todayAmountCents: current.amountCents,
      // Nota antiga (scope "total") já levou o consumo junto: para ela não há consumo "de fora".
      consumptionOutsideCents: sent && invoice!.scope === "total" ? 0 : current.importedConsumptionCents,
      // Só nota ANTIGA leva consumo dentro: a "total", ou a só de hospedagem antiga (pelo texto e pela data gravados
      // nela) cuja sobra fecha com o consumo da regra antiga. Na dúvida (valores que não fecham), não se afirma: null.
      includesConsumption: !sent ? false : invoice!.scope === "total" ? true
        : editor.oldLodgingNote.kind === "check" ? null : editor.oldLodgingNote.kind === "covers",
      oldRule: sent && invoice!.scope === "lodging_only" ? lodgingNoteMayCarryConsumption(invoice) : null,
      recipient: named ? { name: editor.recipient.name, document: editor.recipient.document, email: editor.recipient.email ?? "",
        ...(editor.recipient.phone ? { phone: editor.recipient.phone } : {}) } : null,
      description: editor.description, competence: editor.competence, checkOutDate: editor.checkOutDate, eligible, configured, amountMismatch,
      currentAmountCents: invoice?.status === "issued" ? editor.expectedCents : null,
      blocks, manageHref, pdfHref: downloadable ? pdfHref(invoice!.id) : null, xmlHref: downloadable ? xmlHref(invoice!.id) : null,
      // A nota aqui tem valor (> R$ 0,00): cortesia 100% não se aplica; só desfazer, se houver marcação.
      waiver, canWaive: false,
      cancelledNotes: earlierCancelledNotes(editor.history, invoice),
    } };
  }
  // Sem os valores de hoje (Stays fora do ar, reserva cancelada...), a nota que já existe continua visível.
  const store = await listInvoices([externalId]);
  const invoice = store.invoices.get(externalId);
  const recorded: NoteState = !store.available ? "unavailable" : lodgingNoteState(invoice?.status);
  // "Reserva sem nota a emitir" (cancelada ou sem valor) é diferente de "não deu para conferir agora".
  const nothingToIssue = editorError === "INVOICE_NOT_APPLICABLE" || editorError === "INVOICE_NO_AMOUNT";
  // Cortesia 100% marcada e nenhuma nota viva (com a leitura da nota feita): "Não se aplica", com quem marcou.
  const waived = !!waiver && store.available && !isLiveLodgingInvoice(invoice?.status ?? null);
  const state: NoteState = waived || (nothingToIssue && recorded === "pending") ? "not_applicable" : recorded;
  const downloadable = !!invoice && (invoice.status === "issued" || invoice.status === "cancelled");
  const blocks: LodgingNoteCard["blocks"] = waived ? [waiverBlock(waiver!)] : nothingToIssue
    ? (recorded === "pending" ? [{ code: "NOT_APPLICABLE", message: editorError === "INVOICE_NO_AMOUNT"
      ? "Esta reserva não tem valor para nota de hospedagem." : `${LODGING_CANCELLED_DESCRIPTION}.` }] : [])
    : [{ code: "SOURCE_UNAVAILABLE", message: "Não foi possível conferir os valores desta reserva agora. Nenhuma emissão foi iniciada." }];
  // Marcar cortesia: só com o valor conferido agora em exatamente R$ 0,00, a leitura das marcações feita e sem nota viva.
  const canWaive = waiverRead === null && store.available && editorError === "INVOICE_NO_AMOUNT"
    && lodgingWaiverEligibility({ amountCents: noAmountCents, invoiceStatus: invoice?.status ?? null, waived: false }).ok;
  return { routingInvoice: invoice, card: {
    available: store.available, state, stateLabel: NOTE_STATE_LABELS[state],
    // Sem a leitura completa da nota (Stays fora do ar, reserva cancelada) a data da emissão não é lida: o cartão mostra só o número.
    invoice: invoice ? { id: invoice.id, status: invoice.status, revision: invoice.revision, number: invoice.number,
      amountCents: Number(invoice.amount_cents), scope: invoice.scope, issuedAt: null } : null,
    amountCents: invoice ? Number(invoice.amount_cents) : null, breakdown: null, todayAmountCents: null, consumptionOutsideCents: null, includesConsumption: null,
    oldRule: invoice && invoice.scope === "lodging_only" && invoice.status !== "draft" && invoice.status !== "rejected" ? lodgingNoteMayCarryConsumption(invoice) : null, recipient: null,
    description: null, eligible: nothingToIssue ? false : null, configured, amountMismatch: false, currentAmountCents: null,
    blocks, manageHref, pdfHref: downloadable ? pdfHref(invoice!.id) : null, xmlHref: downloadable ? xmlHref(invoice!.id) : null,
    waiver, canWaive,
  } };
}

/**
 * Nota emitida fora do sistema (marcação EMITIDA-EXTERNA): ligada à nota do portal nacional, mostra o número e a data
 * verdadeiros e abre o PDF/XML de lá; ainda sem vínculo, o cartão diz isso e não oferece arquivo que não existe.
 */
async function withExternalNote(card: LodgingNoteCard): Promise<LodgingNoteCard> {
  // Nota do sistema cancelada por duplicidade, com a nota de fora ligada depois: a de fora é a nota de agora, e a
  // cancelada passa para a lista das canceladas (com o PDF dela).
  if (card.invoice?.status === "cancelled") {
    const link = await getExternalNoteLink(card.invoice.id).catch(() => null);
    if (!link) return card;
    const cancelled = card.invoice.number && /^\d{1,20}$/.test(card.invoice.number) ? [{ number: card.invoice.number, cancelledAt: null }] : [];
    return { ...card, state: "issued", stateLabel: NOTE_STATE_LABELS.issued, external: true,
      invoice: { ...card.invoice, status: "issued", number: link.number, issuedAt: link.issuedAt ?? null },
      blocks: card.blocks.filter(block => block.code !== "AMOUNT_DIFFERENT"),
      cancelledNotes: [...cancelled, ...(card.cancelledNotes ?? []).filter(note => !cancelled.some(item => item.number === note.number))].slice(0, 10) };
  }
  if (!card.invoice || card.invoice.status !== "issued" || card.invoice.number !== EXTERNAL_LODGING_NOTE_NUMBER) return card;
  const link = await getExternalNoteLink(card.invoice.id).catch(() => null);
  if (link) return { ...card, external: true, invoice: { ...card.invoice, number: link.number, issuedAt: link.issuedAt ?? card.invoice.issuedAt } };
  return { ...card, invoice: { ...card.invoice, number: null }, pdfHref: null, xmlHref: null, filesAvailable: false,
    blocks: [...card.blocks, { code: "EXTERNAL_NOTE_UNLINKED", message: "Nota emitida fora do sistema. O arquivo ainda não foi localizado no portal nacional; confira na área fiscal." }] };
}

function serviceFeeNote(preview: NfceIssuePreview): string | null {
  if (preview.serviceFeeCents <= 0) return null;
  const corkage = preview.serviceChargeCents && preview.serviceChargeCents > 0 ? ` (inclui taxa de rolha ${formatBrl(preview.serviceChargeCents)})` : "";
  return preview.serviceFeeMode === "excluded" ? `Taxa de serviço (fora da nota): ${formatBrl(preview.serviceFeeCents)}${corkage}`
    : `Taxa de serviço (incluída na nota): ${formatBrl(preview.serviceFeeCents)}${corkage}`;
}

export async function getReservationNotesPanel(reference: string): Promise<ReservationNotesPanel> {
  if (typeof reference !== "string" || !REFERENCE.test(reference)) throw new ReservationNotesError("INVALID_INPUT");
  const externalId = await resolveExternalId(reference);
  const environment = nfceReadEnvironment();
  const nfceProduction = nfceProductionActive();
  const enabled = nfceIssuanceEnabled();
  const configuredEnvironment = nfceIssuanceEnvironment();
  const [lodgingRead, bills, charges, documents, guestForm] = await Promise.all([
    lodgingCard(reference, externalId),
    listConsumptionBillIdsForReservation(externalId),
    listStayCharges(externalId),
    // Todos os ambientes: produção define o estado; o ambiente configurado é o que o cartão mostra e opera.
    listNfceDocuments({ environment: "all", reservationExternalId: externalId, pageSize: 200 }),
    // Ficha que o hóspede enviou pelo link: em nome de quem ele pediu as notas (vale mais que o cadastro da Stays).
    latestGuestForm(externalId).catch(() => null),
  ]);
  // Todo consumo ativo da reserva tem o seu cartão: o do aplicativo (pela conta) e o lançado à mão (pela cobrança).
  const chargeByAccount = new Map<string, RoutingCharge>();
  const manualTitles = new Map<string, string>();
  if (charges.state === "connected") {
    for (const charge of charges.charges) {
      if (charge.status !== "active" || charge.kind !== "consumption") continue;
      const key = consumptionNoteKey(charge);
      if (!key) continue;
      chargeByAccount.set(key, charge);
      if (!isImportedConsumption(charge)) manualTitles.set(key, charge.description);
    }
  }
  const lodging = await withExternalNote(lodgingRead.card);
  // Notas de consumo pela CONTA também (e não só pela reserva gravada na nota): conta movida de reserva continua
  // com a nota dela, e o consumo nunca ganha uma segunda nota.
  const moved = chargeByAccount.size ? await listNfceDocuments({ environment: "all", accountIds: [...chargeByAccount.keys()], pageSize: 200 })
    : { available: true, documents: [] as NfceDocumentSummary[] };
  const everyDocument = [...new Map([...documents.documents, ...moved.documents].map(document => [document.id, document])).values()];
  const documentsAvailable = documents.available && moved.available;
  const allByAccount = new Map<string, NfceDocumentSummary[]>();
  for (const document of everyDocument) allByAccount.set(document.accountId, [...(allByAccount.get(document.accountId) ?? []), document]);
  const liveNfceAccountIds = new Set(everyDocument.filter(document => document.environment === "production"
    && (document.status === "issued" || document.status === "submitting" || document.status === "unknown")).map(document => document.accountId));
  // Sem saber da nota de hospedagem, não dá para dizer se uma nota antiga já levou o consumo.
  const lodgingUnknown = !lodging.available;
  // Ordem: as contas do aplicativo (por abertura), depois as que só a gestão conhece (inclusive o consumo lançado à mão).
  const accountIds = [...new Set([...(bills.state === "ready" ? bills.accountIds : []), ...chargeByAccount.keys(), ...allByAccount.keys()])];
  const shown = accountIds.slice(0, MAX_ACCOUNTS);
  const isManual = (accountId: string) => manualTitles.has(accountId);
  const previews = await Promise.all(shown.map(async accountId => {
    try {
      return { accountId, previewError: null as ConsumptionAccountCard["previewError"],
        preview: await previewNfce(accountId, { source: isManual(accountId) ? "manual" : "account", oldLodgingNote: lodgingRead.oldLodgingNote }) };
    }
    catch (error) { return { accountId, preview: null, previewError: nfceErrorMessage(error) as ConsumptionAccountCard["previewError"] }; }
  }));
  // Pagamento de cada conta do aplicativo (data e forma), lido na própria prévia: serve para o aviso de conta antiga,
  // para pedir a forma de pagamento na confirmação e para reconhecer o consumo de nota antiga.
  const billFacts = new Map<string, RoutingBillFacts>(previews.flatMap(({ accountId, preview }) => preview && preview.source !== "manual"
    ? [[accountId, routingBillFacts({ paid: preview.accountStatus === "paid", paidAt: preview.paidAt, paymentMethod: preview.paymentChoice ? null : preview.payment.method })] as [string, RoutingBillFacts]] : []));
  const startDate = nfceStartDate();
  // O que a nota só de hospedagem antiga levou: a conferência do cartão de hospedagem (com o valor de hoje) ou, sem
  // ela (valores de hoje indisponíveis), a mesma conta com todas as cobranças da reserva e sem o valor de hoje.
  const oldLodgingNote = lodgingRead.oldLodgingNote ?? oldLodgingNoteCoverage(lodgingRead.routingInvoice, [...chargeByAccount.values()],
    { billFacts, nfceStartDate: startDate, liveNfceAccountIds, lodgingOnlyTodayCents: null });
  const routing = { nfceProduction, nfceMode: nfceMode(), lodgingInvoice: lodgingRead.routingInvoice, liveNfceAccountIds, nfceStartDate: startDate, billFacts,
    lodgingOnlyTodayCents: lodging.todayAmountCents, oldLodgingNote };
  const resolveHref: Record<ConsumptionResolve, string> = { fiscal_status: gestaoPath("/fiscal/situacao"),
    reservation: gestaoPath(`/reservas/${encodeURIComponent(reference)}`) };
  const evaluated = previews.map(({ accountId, preview, previewError }) => {
    const every = allByAccount.get(accountId) ?? [];
    const history = every.filter(document => document.environment === environment);
    const document = (preview?.existing?.environment === environment ? preview.existing : null) ?? history[0] ?? null;
    const hasConsumption = !!preview && (preview.items.length > 0 || (preview.courtesyItems?.length ?? 0) > 0);
    const computed = consumptionAccountState({ charge: chargeByAccount.get(accountId) ?? null, documents: every,
      accountStatus: preview?.accountStatus ?? null, hasConsumption }, routing);
    // Só taxa de rolha (serviço, nunca item da nota): sem mercadoria não há nota de consumo; não fica pendente (igual aos selos).
    const serviceOnly = computed.state === "pending" && !!preview && preview.items.length === 0 && (preview.serviceChargeCents ?? 0) > 0;
    const real = serviceOnly ? { ...computed, state: null, message: SERVICE_CHARGE_ONLY_MESSAGE, resolve: null } : computed;
    // real.state null = a conta não conta para o estado da reserva (igual aos selos). O cartão mostra o MESMO estado
    // que a reserva tem por causa dela ("não se aplica"), com a frase que explica quando é conta paga com consumo
    // ainda não lançada na reserva. Conta que não deu para ler fica "indisponível" e deixa o estado da reserva
    // indisponível também.
    const unread = real.state === null && !preview;
    const uncharged = real.state === null && !!preview && preview.accountStatus === "paid" && preview.items.length > 0 && preview.excluded !== true;
    const state: NoteState = real.state === null ? (preview ? "not_applicable" : "unavailable")
      : lodgingUnknown && real.route !== null ? "unavailable" : real.state;
    // Motivo da pendência, em frase curta, com o caminho para resolver. Emitida e aguardando resposta não têm motivo.
    const settled = state === "issued" || state === "processing";
    const routeMessage = uncharged ? UNCHARGED_PAID_ACCOUNT_MESSAGE : settled ? null : real.message;
    const routeHref = uncharged || settled || !real.resolve ? null : resolveHref[real.resolve];
    // g) conta antiga: aviso que não bloqueia.
    const routeWarning = settled ? null : real.warning;
    const downloadable = !!document && (document.status === "issued" || document.status === "cancelled");
    // Consultar e cancelar falam com a SEFAZ: só com a chave ligada; cancelar, só no mesmo ambiente da nota.
    const sameEnvironment = !!document && configuredEnvironment === document.environment;
    const card: ConsumptionAccountCard = {
      accountId, source: isManual(accountId) ? "manual" : "account", title: manualTitles.get(accountId) ?? null,
      suiteLabel: preview?.suiteLabel ?? null, state, stateLabel: NOTE_STATE_LABELS[state],
      // Em produção a marca de nota de teste não chega ao painel da reserva (regra única: testNoteSignal).
      route: real.route, routeReason: real.reason, routeMessage, routeHref, routeWarning,
      paymentChoiceRequired: !!preview?.paymentChoice, hasTestNote: testNoteSignal(real.hasTestNote, nfceProduction),
      preview, previewError, document, consumer: null, history,
      serviceFeeNote: preview ? serviceFeeNote(preview) : null,
      actions: {
        issue: preview?.canIssue === true,
        // Consultar nunca envia: serve para concluir nota sem resposta, liberar número de nota recusada e conferir
        // cancelamento. Recusa por causa do NÚMERO não tem o que liberar: aí não há consulta a oferecer.
        query: enabled && !!document && (document.status === "submitting" || document.status === "unknown" || document.status === "issued"
          || nfceRejectionCheckPending(document)),
        cancel: enabled && sameEnvironment && document?.status === "issued", download: downloadable,
      },
      pdfHref: downloadable ? gestaoPath(`/api/fiscal/nfce/${document!.id}/pdf`) : null,
      xmlHref: downloadable ? gestaoPath(`/api/fiscal/nfce/${document!.id}/xml`) : null,
      cancellationXmlHref: document?.status === "cancelled" ? gestaoPath(`/api/fiscal/nfce/${document.id}/xml?tipo=cancelamento`) : null,
    };
    return { card, counted: real.state !== null, unread };
  });
  const accounts = evaluated.map(item => item.card);
  // Cliente (documento mascarado e nome) das notas que têm cliente. Melhor esforço: sem a leitura, o cartão só não mostra.
  const identified = accounts.flatMap(account => account.document?.consumerIdentified === true ? [account.document.id] : []);
  if (identified.length) {
    try {
      const consumers = await listNfceConsumers(identified);
      for (const account of accounts) if (account.document) account.consumer = consumers.get(account.document.id.toLowerCase()) ?? null;
    } catch { /* o painel não depende disto */ }
  }
  const available = bills.state === "ready" && charges.state === "connected" && documentsAvailable;
  // O estado da reserva só olha as contas que contam, como os selos: é o que a lista, o mapa e o topo mostram.
  const counted = evaluated.filter(item => item.counted).map(item => item.card.state);
  const decided: NoteState = (!available && !counted.length) || counted.includes("unavailable") ? "unavailable" : consumptionNoteState(counted);
  // Conta que não deu para ler agora: sem nenhuma outra conta que conte, não se afirma "não se aplica".
  const state: NoteState = decided === "not_applicable" && evaluated.some(item => item.unread) ? "unavailable" : decided;
  return {
    reference, reservationExternalId: externalId, guest: (guestForm ? guestFormNoteGuest(guestForm) : null) ?? lodgingRead.guest ?? null, lodging,
    consumption: { available, environment, testMode: configuredEnvironment === "homologation", nfceProduction,
      issuanceReady: nfceIssuanceReadiness().ready, state, stateLabel: NOTE_STATE_LABELS[state],
      hasTestNote: accounts.some(account => account.hasTestNote), accounts, truncated: accountIds.length > shown.length },
  };
}

/** Quem o hóspede indicou na ficha para receber as notas (ele mesmo, outra pessoa ou empresa). */
export function guestFormNoteGuest(data: GuestFormData): ReservationGuestForNote | null {
  const recipient = guestFormInvoiceRecipient(data);
  const name = recipient.name.replace(/\s+/g, " ").trim();
  if (!name) return null;
  return { name: name.slice(0, 150), email: data.email || null, cpf: recipient.document, foreignDocument: !recipient.document && !!data.passport,
    ...(data.phone ? { phone: data.phone } : {}), fromGuestForm: true };
}

/** O titular da reserva para a nota; null sem cadastro lido. */
export function guestForNote(client: { name: string; email: string | null; cpf?: string | null; foreignDocument?: boolean; phone?: string | null } | null | undefined): ReservationGuestForNote | null {
  const name = client?.name?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!client || !name) return null;
  return { name: name.slice(0, 150), email: client.email?.trim() || null, cpf: client.cpf ?? null, foreignDocument: client.foreignDocument === true,
    ...(client.phone ? { phone: client.phone } : {}) };
}

/** Bloqueios de uma conta numa lista só (os da conta primeiro, depois os de cada produto), para a tela. */
export function accountBlocks(preview: NfceIssuePreview): NfceBlock[] {
  return [...preview.blocks, ...preview.items.flatMap(item => item.blocks)];
}

/**
 * Notas canceladas da reserva que não são a nota de agora (a de agora já tem os próprios botões): uma por número,
 * a mais recente primeiro. O histórico vem de reservation_invoice_events (getInvoiceEditor).
 */
export function earlierCancelledNotes(history: readonly { number: string | null; status: string; created_at: string }[] | null | undefined,
  invoice: { status: string; number: string | null } | null | undefined): { number: string; cancelledAt: string | null }[] {
  const current = invoice && (invoice.status === "issued" || invoice.status === "cancelled") ? invoice.number : null;
  const seen = new Set<string>();
  const notes: { number: string; cancelledAt: string | null }[] = [];
  for (const event of history ?? []) {
    if (event.status !== "cancelled" || !event.number || !/^\d{1,20}$/.test(event.number) || event.number === current || seen.has(event.number)) continue;
    seen.add(event.number);
    notes.push({ number: event.number, cancelledAt: typeof event.created_at === "string" ? event.created_at : null });
  }
  return notes.slice(0, 10);
}
