import {
  isImportedConsumption, lodgingNoteAmount, nfceProductionActive, type ConsumptionRoutingContext, type RoutingCharge,
} from "./consumption-note-routing";
import { isValidTaxId } from "./tax-id";

export type InvoiceState = "draft" | "submitting" | "unknown" | "rejected" | "issued" | "cancelled";
export type InvoiceSummary = { id: string; reservation_external_id: string; status: InvoiceState; revision: number;
  amount_cents: number; number: string | null; scope: "total" | "lodging_only"; updated_at: string };
export type Recipient = { document: string; name: string; email: string };
type InvoiceStay = {
  reference: string; primaryGuestName: string | null; originName: string | null;
  checkInDate: string; checkOutDate: string;
};
export type InvoiceScope = InvoiceSummary["scope"];
type InvoiceCharge = RoutingCharge;
/**
 * Data e hora em que a nota de hospedagem (NFS-e) foi emitida, para a tela mostrar "Emitida em": a "emissão da
 * NFS-e" que está no XML guardado da própria nota (dhProc, a mesma do PDF). Sem o XML, vale o instante em que a
 * emissão do número da nota foi registrada no histórico. null quando nenhum dos dois dá para ler.
 */
export function invoiceIssuedAt(noteXml: string | null | undefined, history: readonly { number?: unknown; status?: unknown; created_at?: unknown }[] | null | undefined,
  number: string | null | undefined): string | null {
  const readable = (value: unknown) => typeof value === "string" && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
  const fromNote = typeof noteXml === "string" ? readable(/<dhProc>\s*([^<\s]{16,40})\s*<\/dhProc>/.exec(noteXml)?.[1]) : null;
  if (fromNote) return fromNote;
  // O histórico vem da emissão mais recente para a mais antiga: vale a emissão do número que a nota tem hoje.
  const event = number ? (history ?? []).find(entry => entry.status === "issued" && entry.number === number) : null;
  return readable(event?.created_at);
}
/** Consumo importado do app (conta de frigobar e bar). Em qual nota ele sai é decidido por consumption-note-routing.ts. */
export function isImportedConsumptionCharge(charge: Pick<InvoiceCharge, "kind" | "source">) {
  return isImportedConsumption(charge);
}
/**
 * Valor de uma nota de hospedagem (NFS-e) NOVA, pela regra única de consumption-note-routing.ts:
 *  - nota de consumo ligada em produção: hospedagem + extras + consumo lançado à mão + consumo importado com valor
 *    corrigido à mão; o restante do consumo importado sai em nota de consumo (scope "lodging_only");
 *  - nota de consumo desligada ou em teste: tudo, como sempre foi (scope "total").
 * stayTotalCents é o total da estadia já com todo o consumo ativo somado. importedConsumptionCents é o consumo que
 * fica FORA desta nota. Sem routing, vale o que está configurado no servidor.
 */
export function lodgingInvoiceAmount(stayTotalCents: number, charges: readonly InvoiceCharge[],
  routing: Pick<ConsumptionRoutingContext, "nfceProduction" | "liveNfceAccountIds"> = { nfceProduction: nfceProductionActive() }) {
  const { scope, importedConsumptionCents, amountCents } = lodgingNoteAmount(stayTotalCents, charges, routing);
  return { scope, importedConsumptionCents, amountCents };
}
/**
 * O que compõe o valor de uma nota de hospedagem (NFS-e), em partes que SOMAM o valor da nota:
 * diárias + extras lançados na reserva + o consumo que sai dentro dela. O consumo do aplicativo que sai em nota de
 * consumo (NFC-e) não aparece aqui: ele fica fora desta nota.
 */
export type LodgingNoteBreakdown = {
  /** Diárias. Com combined = true, diárias e extras juntos (a origem não separou os dois). */
  lodgingCents: number;
  /** Extras lançados na reserva (taxas, serviços e descontos; pode ser negativo quando há desconto). */
  extrasCents: number;
  /** Consumo que sai DENTRO desta nota: lançado ou ajustado à mão, conta sem nota de consumo, ou todo o consumo na nota antiga. */
  consumptionCents: number;
  /** A origem não separou diárias de extras: lodgingCents traz os dois e extrasCents é 0. */
  combined: boolean;
};
/**
 * Monta a composição a partir do que a nota de hospedagem já usa para calcular o valor: o total de diárias e extras
 * da reserva (bookTotalCents), quanto dele é extra (extrasCents) e o valor da nota (noteCents). O que passar do
 * total de diárias e extras é consumo dentro da nota. null quando os números não fecham: a tela mostra só o valor.
 */
export function lodgingNoteBreakdown(input: { noteCents: number; bookTotalCents: number; extrasCents: number; undifferentiated?: boolean }): LodgingNoteBreakdown | null {
  const { noteCents, bookTotalCents, extrasCents } = input;
  if (![noteCents, bookTotalCents, extrasCents].every(value => Number.isSafeInteger(value))) return null;
  const lodgingCents = bookTotalCents - extrasCents;
  const consumptionCents = noteCents - bookTotalCents;
  if (noteCents < 1 || lodgingCents < 0 || consumptionCents < 0) return null;
  return { lodgingCents, extrasCents, consumptionCents, combined: input.undifferentiated === true };
}
/**
 * A nota emitida ficou diferente do que a reserva cobra hoje? expectedCents é o valor que a nota deveria ter
 * conforme o scope dela (lodgingNoteExpectedCents). Só nota emitida é comparada.
 */
export function lodgingInvoiceDiffers(invoice: Pick<InvoiceSummary, "status" | "amount_cents"> | null | undefined, expectedCents: number | null | undefined): boolean {
  return !!invoice && invoice.status === "issued" && typeof expectedCents === "number" && Number(invoice.amount_cents) !== expectedCents;
}
/**
 * Uses the guest of the stay, never the optional invoice recipient.
 * O texto segue o CONTEÚDO da nota: fala em consumo sempre que a nota leva consumo dentro. scope "total" é o texto
 * das notas antigas (com o consumo dentro); nota só de hospedagem ("lodging_only") só fala em consumo quando leva
 * algum (lançado à mão, ajustado à mão, conta sem nota de consumo): includesConsumption = true.
 */
export function invoiceServiceDescription(stay: InvoiceStay, scope: InvoiceScope = "total", includesConsumption: boolean = scope === "total") {
  const text = (value: string | null) => value?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() || "Não informado na origem";
  const date = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : "Não informado na origem";
  const included = scope === "lodging_only" && !includesConsumption ? "incluindo extras da estadia" : "incluindo extras e consumo da estadia";
  return `Serviços de hospedagem da reserva ${text(stay.reference)}, ${included}. Hóspede: ${text(stay.primaryGuestName)}; Check-in: ${date(stay.checkInDate)}; Check-out: ${date(stay.checkOutDate)}; Canal da reserva: ${text(stay.originName)}.`;
}
/** Missing checkout time is conservative: eligibility starts the next day. */
export function invoiceCheckoutPassed(date: string, time: string | null, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date) return false;
  const checkoutTime = time && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)
    ? (time.length === 5 ? `${time}:00` : time) : "23:59:59";
  return now.getTime() > Date.parse(`${date}T${checkoutTime}-03:00`);
}
export function parseRecipient(input: unknown): Recipient | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (![row.document, row.name, row.email].every(v => typeof v === "string")) return null;
  const document = (row.document as string).replace(/[.\-\/\s]/g, "");
  const name = (row.name as string).trim(); const email = (row.email as string).trim();
  if (!document && !name && !email) return { document: "", name: "", email: "" };
  if (!validTaxDocument(document) || name.length < 2 || name.length > 150 || /[\x00-\x1f]/.test(name)
    || email.length > 80 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return null;
  return { document, name, email };
}
/** CPF (11 números) ou CNPJ (14 números), sem máscara, com os dígitos verificadores certos. A conta fica em ./tax-id. */
export function validTaxDocument(value: string) {
  return typeof value === "string" && /^(\d{11}|\d{14})$/.test(value) && isValidTaxId(value);
}
/**
 * totalCents: total da estadia com todo o consumo (confere as notas antigas, de scope "total").
 * lodgingOnlyCents: total sem o consumo importado do app (confere as notas de scope "lodging_only").
 * Uma nota só de hospedagem não é diferença: o consumo dela sai em nota de consumo (NFC-e).
 */
export function invoiceLabel(invoice: InvoiceSummary | undefined, available = true, totalCents?: number, lodgingOnlyCents?: number) {
  if (!available) return "Fiscal indisponível";
  if (!invoice) return "Sem nota vinculada";
  if (invoice.status === "cancelled") return `NFS-e ${invoice.number} cancelada`;
  if (invoice.status === "issued") {
    const expected = invoice.scope === "lodging_only" ? lodgingOnlyCents : totalCents;
    return expected !== undefined && Number(invoice.amount_cents) !== expected
      ? `NFS-e ${invoice.number} · conferir diferença` : `NFS-e ${invoice.number} emitida`;
  }
  return { draft: "Nota preparada", submitting: "Emissão em consulta", unknown: "Emissão em consulta", rejected: "Nota recusada" }[invoice.status];
}
