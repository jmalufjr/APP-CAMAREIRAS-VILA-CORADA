import "server-only";
import { gestaoPath } from "@/gestao/lib/base-path";
import { listExistingStayChargesByReference, listStayCharges } from "@/gestao/lib/finance/receipt-distributions.server";
import { listConsumptionBillIdsForReservation } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { invoiceCheckoutPassed, isImportedConsumptionCharge, type InvoiceScope, type InvoiceState } from "./invoice";
import { getInvoiceEditor, issuanceConfigured, listInvoices } from "./invoice.server";
import { formatBrl } from "./nfce-items";
import { nfceErrorMessage } from "./nfce-errors";
import { nfceIssuanceReadiness, previewNfce } from "./nfce-issuance.server";
import {
  NOTE_STATE_LABELS, consumptionAccountNoteState, consumptionNoteState, lodgingNoteState,
  type NfceBlock, type NfceDocumentSummary, type NfceEnvironment, type NfceIssuePreview, type NoteState,
} from "./notes-contract";
import { listNfceDocuments, nfceReadEnvironment } from "./notes-read.server";

/**
 * Resumo completo das notas de UMA reserva, para o painel "Notas fiscais" do detalhe da reserva:
 * a nota de hospedagem (NFS-e) e cada conta de consumo com a prévia e a situação da sua nota (NFC-e).
 * Só leitura: nada aqui emite, consulta a SEFAZ ou grava.
 */

const REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
const ACCOUNT_SOURCE_KEY = /^consumption-account:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const MAX_ACCOUNTS = 10;

export type LodgingNoteCard = {
  /** false quando não foi possível conferir a nota de hospedagem agora. */
  available: boolean;
  state: NoteState;
  stateLabel: string;
  invoice: { id: string; status: InvoiceState; revision: number; number: string | null; amountCents: number; scope: InvoiceScope } | null;
  /** Valor da nota: o da nota já enviada, ou o que seria emitido agora. */
  amountCents: number | null;
  /** Consumo do aplicativo que fica FORA desta nota (sai em nota de consumo). */
  consumptionOutsideCents: number | null;
  /**
   * Tomador informado na preparação; null = sem tomador identificado. O e-mail vai junto porque o painel da
   * reserva prepara a nota de novo antes de autorizar: sem ele, o e-mail já salvo seria regravado em branco.
   */
  recipient: { name: string; document: string; email: string } | null;
  /** Avisos em frase curta, com link para resolver. */
  blocks: { code: string; message: string; href?: string }[];
  /** Onde preparar, autorizar e consultar a nota de hospedagem. */
  manageHref: string;
  pdfHref: string | null;
};
export type ConsumptionAccountCard = {
  accountId: string;
  suiteLabel: string | null;
  state: NoteState;
  stateLabel: string;
  /** Prévia ao vivo; null quando não foi possível ler a conta agora (ver previewError). */
  preview: NfceIssuePreview | null;
  previewError: { code: string; message: string } | null;
  /** Nota em vigor (ou a última tentativa) desta conta. */
  document: NfceDocumentSummary | null;
  /** Todas as tentativas desta conta, da mais recente para a mais antiga. */
  history: NfceDocumentSummary[];
  /** "Taxa de serviço (fora da nota): R$ x", para o valor da nota não parecer erro. */
  serviceFeeNote: string | null;
  actions: { issue: boolean; query: boolean; cancel: boolean; download: boolean };
  pdfHref: string | null;
  xmlHref: string | null;
};
export type ReservationNotesPanel = {
  reference: string;
  reservationExternalId: string;
  lodging: LodgingNoteCard;
  consumption: {
    available: boolean;
    environment: NfceEnvironment;
    /** Chaves do servidor prontas para emitir nota de consumo. */
    issuanceReady: boolean;
    state: NoteState;
    stateLabel: string;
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

async function lodgingCard(reference: string, externalId: string): Promise<LodgingNoteCard> {
  const manageHref = gestaoPath(`/fiscal/emissao?reserva=${encodeURIComponent(reference)}`);
  const pdfHref = (id: string) => gestaoPath(`/api/reservations/invoices/${id}/pdf`);
  const editor = await getInvoiceEditor(reference).catch(() => null);
  if (editor && editor.current.reservation.externalId === externalId) {
    const { current, invoice } = editor;
    const state = lodgingNoteState(invoice?.status);
    const sent = !!invoice && ["submitting", "unknown", "issued", "cancelled"].includes(invoice.status);
    const blocks: LodgingNoteCard["blocks"] = [];
    if (state === "pending" || state === "rejected" || state === "cancelled") {
      if (!issuanceConfigured()) blocks.push({ code: "ISSUANCE_DISABLED", message: "A emissão de notas de hospedagem ainda não foi ligada no servidor.", href: gestaoPath("/fiscal/situacao") });
      if (!invoiceCheckoutPassed(current.reservation.checkOutDate, current.reservation.checkOutTime))
        blocks.push({ code: "CHECKOUT_REQUIRED", message: "A nota de hospedagem só pode ser emitida depois do check-out." });
      if (editor.changed) blocks.push({ code: "TOTAL_CHANGED", message: "Os dados da reserva mudaram depois da preparação. Salve a preparação de novo.", href: manageHref });
      if (state === "rejected") blocks.push({ code: "INVOICE_REJECTED", message: "A nota de hospedagem foi recusada. Revise os dados e prepare de novo.", href: manageHref });
    }
    if (state === "processing") blocks.push({ code: "IN_PROGRESS", message: "A nota de hospedagem foi enviada e aguarda confirmação. Consulte o resultado; não será feito outro envio.", href: manageHref });
    const named = editor.recipient.name.trim() && editor.recipient.document.trim();
    return {
      available: true, state, stateLabel: NOTE_STATE_LABELS[state],
      invoice: invoice ? { id: invoice.id, status: invoice.status, revision: invoice.revision, number: invoice.number,
        amountCents: Number(invoice.amount_cents), scope: invoice.scope } : null,
      amountCents: sent ? Number(invoice!.amount_cents) : current.amountCents,
      // Nota antiga (scope "total") já levou o consumo junto: para ela não há consumo "de fora".
      consumptionOutsideCents: sent && invoice!.scope === "total" ? 0 : current.importedConsumptionCents,
      recipient: named ? { name: editor.recipient.name, document: editor.recipient.document, email: editor.recipient.email ?? "" } : null,
      blocks, manageHref, pdfHref: invoice && (invoice.status === "issued" || invoice.status === "cancelled") ? pdfHref(invoice.id) : null,
    };
  }
  // Sem os valores de hoje (Stays fora do ar, reserva cancelada...), a nota que já existe continua visível.
  const store = await listInvoices([externalId]);
  const invoice = store.invoices.get(externalId);
  const state: NoteState = !store.available ? "unavailable" : lodgingNoteState(invoice?.status);
  return {
    available: store.available, state, stateLabel: NOTE_STATE_LABELS[state],
    invoice: invoice ? { id: invoice.id, status: invoice.status, revision: invoice.revision, number: invoice.number,
      amountCents: Number(invoice.amount_cents), scope: invoice.scope } : null,
    amountCents: invoice ? Number(invoice.amount_cents) : null, consumptionOutsideCents: null, recipient: null,
    blocks: [{ code: "SOURCE_UNAVAILABLE", message: "Não foi possível conferir os valores desta reserva agora. Nenhuma emissão foi iniciada." }],
    manageHref, pdfHref: invoice && (invoice.status === "issued" || invoice.status === "cancelled") ? pdfHref(invoice.id) : null,
  };
}

function serviceFeeNote(preview: NfceIssuePreview): string | null {
  if (preview.serviceFeeCents <= 0) return null;
  return preview.serviceFeeMode === "excluded" ? `Taxa de serviço (fora da nota): ${formatBrl(preview.serviceFeeCents)}`
    : `Taxa de serviço (incluída na nota): ${formatBrl(preview.serviceFeeCents)}`;
}

export async function getReservationNotesPanel(reference: string): Promise<ReservationNotesPanel> {
  if (typeof reference !== "string" || !REFERENCE.test(reference)) throw new ReservationNotesError("INVALID_INPUT");
  const externalId = await resolveExternalId(reference);
  const environment = nfceReadEnvironment();
  const [lodging, bills, charges, documents] = await Promise.all([
    lodgingCard(reference, externalId),
    listConsumptionBillIdsForReservation(externalId),
    listStayCharges(externalId),
    listNfceDocuments({ environment, reservationExternalId: externalId, pageSize: 200 }),
  ]);
  const chargedAccounts = new Set<string>();
  if (charges.state === "connected") {
    for (const charge of charges.charges) {
      const match = ACCOUNT_SOURCE_KEY.exec(charge.sourceKey ?? "");
      if (match && charge.status === "active" && isImportedConsumptionCharge(charge)) chargedAccounts.add(match[1].toLowerCase());
    }
  }
  const byAccount = new Map<string, NfceDocumentSummary[]>();
  for (const document of documents.documents) byAccount.set(document.accountId, [...(byAccount.get(document.accountId) ?? []), document]);
  // Ordem: as contas do aplicativo (por abertura), depois as que só a gestão conhece.
  const accountIds = [...new Set([...(bills.state === "ready" ? bills.accountIds : []), ...chargedAccounts, ...byAccount.keys()])];
  const shown = accountIds.slice(0, MAX_ACCOUNTS);
  const accounts = await Promise.all(shown.map(async (accountId): Promise<ConsumptionAccountCard> => {
    const history = byAccount.get(accountId) ?? [];
    let preview: NfceIssuePreview | null = null;
    let previewError: ConsumptionAccountCard["previewError"] = null;
    try { preview = await previewNfce(accountId); } catch (error) { previewError = nfceErrorMessage(error); }
    const document = preview?.existing ?? history[0] ?? null;
    const state: NoteState = consumptionAccountNoteState(chargedAccounts.has(accountId), history)
      ?? (preview ? (preview.items.length ? "pending" : "not_applicable") : "unavailable");
    const downloadable = !!document && (document.status === "issued" || document.status === "cancelled");
    return {
      accountId, suiteLabel: preview?.suiteLabel ?? null, state, stateLabel: NOTE_STATE_LABELS[state], preview, previewError, document, history,
      serviceFeeNote: preview ? serviceFeeNote(preview) : null,
      actions: {
        issue: preview?.canIssue === true,
        // Consultar nunca envia: serve para concluir nota sem resposta, liberar número de nota recusada e conferir cancelamento.
        query: !!document && (document.status === "submitting" || document.status === "unknown" || document.status === "issued"
          || (document.status === "rejected" && !document.numberReleased && !!document.transmissionStartedAt)),
        cancel: document?.status === "issued", download: downloadable,
      },
      pdfHref: downloadable ? gestaoPath(`/api/fiscal/nfce/${document!.id}/pdf`) : null,
      xmlHref: downloadable ? gestaoPath(`/api/fiscal/nfce/${document!.id}/xml`) : null,
    };
  }));
  const available = bills.state === "ready" && charges.state === "connected" && documents.available;
  const state: NoteState = !available && !accounts.length ? "unavailable"
    : consumptionNoteState(accounts.map(account => account.state).filter(item => item !== "not_applicable" && item !== "unavailable"));
  return {
    reference, reservationExternalId: externalId, lodging,
    consumption: { available, environment, issuanceReady: nfceIssuanceReadiness().ready, state, stateLabel: NOTE_STATE_LABELS[state],
      accounts, truncated: accountIds.length > shown.length },
  };
}

/** Bloqueios de uma conta numa lista só (os da conta primeiro, depois os de cada produto), para a tela. */
export function accountBlocks(preview: NfceIssuePreview): NfceBlock[] {
  return [...preview.blocks, ...preview.items.flatMap(item => item.blocks)];
}
