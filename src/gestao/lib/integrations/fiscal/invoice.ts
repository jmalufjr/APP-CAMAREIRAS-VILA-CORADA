import { isImportedConsumption, lodgingNoteAmount, type RoutingCharge } from "./consumption-note-routing";
import { cleanEmail, phoneDigits } from "./contact";
import { isValidTaxId } from "./tax-id";

export type InvoiceState = "draft" | "submitting" | "unknown" | "rejected" | "issued" | "cancelled";
export type InvoiceSummary = { id: string; reservation_external_id: string; status: InvoiceState; revision: number;
  amount_cents: number; number: string | null; scope: "total" | "lodging_only"; updated_at: string;
  /**
   * Lidos do conteúdo guardado da nota, só para reconhecer nota antiga com consumo dentro: o texto do serviço fala em
   * consumo? (lodgingTextMentionsConsumption) e o instante do envio (invoiceSentAt). null = não deu para ler.
   */
  textMentionsConsumption?: boolean | null; sentAt?: string | null };
/**
 * Instante em que a nota de hospedagem foi enviada: a emissão gravada no XML da nota autorizada (dhProc) ou, antes da
 * confirmação, a emissão da DPS assinada (dhEmi). null quando nenhum dos dois dá para ler.
 */
export function invoiceSentAt(payload: { note?: { xml?: unknown } | null; signedXml?: unknown } | null | undefined): string | null {
  const read = (xml: unknown, tag: "dhProc" | "dhEmi") => {
    const value = typeof xml === "string" ? new RegExp(`<${tag}>\\s*([^<\\s]{16,40})\\s*</${tag}>`).exec(xml)?.[1] : undefined;
    return value && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
  };
  return read(payload?.note?.xml, "dhProc") ?? read(payload?.signedXml, "dhEmi");
}
/** phone: só números, opcional (as notas gravadas antes de 03/12/2026 não têm). */
export type Recipient = { document: string; name: string; email: string; phone?: string };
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
/** Consumo importado do app (conta de frigobar e bar). */
export function isImportedConsumptionCharge(charge: Pick<InvoiceCharge, "kind" | "source">) {
  return isImportedConsumption(charge);
}
/**
 * Valor de uma nota de hospedagem (NFS-e) NOVA, pela regra única de consumption-note-routing.ts: diárias + extras.
 * Nenhum consumo entra (do aplicativo, lançado à mão ou ajustado à mão): todo consumo sai em nota de consumo, mesmo
 * com a nota de consumo desligada ou em teste (aí ele fica pendente). A nota é sempre "lodging_only".
 * stayTotalCents é o total da estadia já com todo o consumo ativo somado. importedConsumptionCents é o consumo que
 * fica FORA desta nota (todo o consumo ativo).
 */
export function lodgingInvoiceAmount(stayTotalCents: number, charges: readonly InvoiceCharge[]) {
  const { scope, importedConsumptionCents, amountCents } = lodgingNoteAmount(stayTotalCents, charges);
  return { scope, importedConsumptionCents, amountCents };
}
/**
 * O que compõe o valor de uma nota de hospedagem (NFS-e), em partes que SOMAM o valor da nota:
 * diárias + extras lançados na reserva. O consumo não aparece aqui: ele fica fora desta nota, em nota de consumo
 * (NFC-e). Só nota ANTIGA, emitida com consumo dentro, tem consumptionCents maior que zero.
 */
export type LodgingNoteBreakdown = {
  /** Diárias. Com combined = true, diárias e extras juntos (a origem não separou os dois). */
  lodgingCents: number;
  /** Extras lançados na reserva (taxas, serviços e descontos; pode ser negativo quando há desconto). */
  extrasCents: number;
  /** Consumo DENTRO da nota: só existe em nota ANTIGA (emitida antes de o consumo sair de vez da hospedagem). Nota nova: 0. */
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
 * Texto do serviço de uma nota de hospedagem NOVA: nunca cita consumo (a nota é só de diárias e extras).
 * O texto "incluindo extras e consumo da estadia" só existe para reconhecer nota ANTIGA, emitida com o consumo
 * dentro (scope "total", ou includesConsumption = true): nenhuma nota nova é preparada com esses valores.
 */
export function invoiceServiceDescription(stay: InvoiceStay, scope: InvoiceScope = "lodging_only", includesConsumption: boolean = scope === "total") {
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
/** Dia de hoje no fuso da pousada (UTC-3, sem horário de verão), como "AAAA-MM-DD". */
export function fiscalToday(now = new Date()) {
  return new Date(now.getTime() - 3 * 3600000).toISOString().slice(0, 10);
}
const isoDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
/** Até quantos anos para trás a competência pode ir (o prazo do fisco para cobrar o ISS é de 5 anos). */
export const COMPETENCE_MAX_YEARS_BACK = 5;
/**
 * Data de competência (dCompet) da NFS-e: o dia do serviço, que decide o mês do ISS. Por padrão é o check-out; nunca
 * depois de hoje, porque o portal nacional recusa competência posterior à emissão (E0015). Para trás a pessoa pode
 * escolher (nota de um mês anterior), até COMPETENCE_MAX_YEARS_BACK anos.
 */
export function defaultInvoiceCompetence(checkOutDate: string, now = new Date()) {
  const today = fiscalToday(now);
  return isoDate(checkOutDate) && checkOutDate < today ? checkOutDate : today;
}
export function competenceProblem(value: unknown, now = new Date()): "invalid" | "future" | "too_old" | null {
  if (!isoDate(value)) return "invalid";
  const today = fiscalToday(now);
  if (value > today) return "future";
  if (value < `${Number(today.slice(0, 4)) - COMPETENCE_MAX_YEARS_BACK}${today.slice(4)}`) return "too_old";
  return null;
}
/** A competência cai num mês anterior ao de hoje (o ISS vai para aquele mês). */
export function competenceInEarlierMonth(value: string, now = new Date()) {
  return isoDate(value) && value.slice(0, 7) < fiscalToday(now).slice(0, 7);
}
export function parseRecipient(input: unknown): Recipient | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (![row.document, row.name, row.email].every(v => typeof v === "string")) return null;
  if (row.phone !== undefined && row.phone !== null && typeof row.phone !== "string") return null;
  const document = (row.document as string).replace(/[.\-\/\s]/g, "");
  const name = (row.name as string).trim(); const email = cleanEmail(row.email); const phone = phoneDigits(row.phone);
  if (email === null || phone === null) return null;
  if (!document && !name && !email && !phone) return { document: "", name: "", email: "" };
  if (!validTaxDocument(document) || name.length < 2 || name.length > 150 || /[\x00-\x1f]/.test(name)) return null;
  return phone ? { document, name, email, phone } : { document, name, email };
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
