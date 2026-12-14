import "server-only";
import { createClient } from "@supabase/supabase-js";
import { gestaoPath } from "@/gestao/lib/base-path";
import { getManualConsumptionCharge, listImportedConsumptionCharges } from "@/gestao/lib/integrations/consumos/consumption-charge.server";
import { readConsumptionBillVersion, readRawConsumptionBill } from "@/gestao/lib/integrations/consumos/consumption-raw-lines.server";
import { listConsumptionExclusions, listConsumptionReviews } from "@/gestao/lib/integrations/consumos/consumption-review.server";
import { clearReservationMapResponseCache } from "@/gestao/lib/reservations/reservation-map-response-cache.server";
import {
  CONSUMPTION_ROUTE_MESSAGES, INCLUDED_IN_OLD_LODGING_NOTE, RECEIPT_GATE_MESSAGES, consumptionNoteBaseCents, consumptionReceiptGate, OLD_ACCOUNT_WARNING, OLD_LODGING_NOTE_CHECK_MESSAGE, PAYMENT_CHOICE_MESSAGE, itemizedConsumptionLines,
  lodgingNoteCoversConsumption, lodgingNoteMayCarryConsumption, nfceStartDate, pousadaDay, routeConsumptionCharge, routingBillFacts,
  type OldLodgingNoteCoverage, type ReceiptGateCharge, type RoutingCharge, type RoutingLodgingInvoice,
} from "./consumption-note-routing";
import { readManualChargeReceipt } from "./consumption-receipts.server";
import { getInvoiceEditor, listInvoices } from "./invoice.server";
import { NFCE_PAYMENT_CHOICES } from "./nfce-issue-options";
import { loadNfceCertificate, nfceIssuanceEnabled, nfceIssuanceEnvironment, nfceIssuanceProblems, readNfceConfiguration } from "./nfce-config.server";
import { parseNfceConsumer, sealedNfceConsumer } from "./nfce-consumer";
import { loadNfceCore } from "./nfce-core.server";
import { NFCE_ERROR_MESSAGES, NfceError } from "./nfce-errors";
import {
  NFCE_MAX_ITEMS, classifyNfceItem, formatBrl, groupNfceLines, nfceItemInputs, nfceItemsHash, nfcePayment, nfcePaymentInputs, sealedNfceItems,
  SERVICE_CHARGE_ONLY_MESSAGE, splitCourtesyItems, splitServiceChargeItems, type RawNfceLine,
} from "./nfce-items";
import { sealNfcePayload, unsealNfcePayload, type NfceSealIdentity } from "./nfce/sealed-payload.server";
import type {
  NfceAuthorizationResult, NfceCertificate, NfceCore, NfceProtocolQueryResult, NfceQrConfig, NfceSealedPayload, NfceServiceStatusResult,
} from "./nfce/types";
import {
  FISCAL_ENV, NFCE_DEFAULTS, NFCE_DOCUMENT_COLUMNS, NFCE_NUMBER_TAKEN_CODES, fiscalDbErrorCode, nfceDocumentFromRow, productMapKey,
  type NfceBlock, type NfceDocumentRow, type NfceDocumentRowWithPayload, type NfceDocumentStatus, type NfceDocumentSummary,
  type NfceEnvironment, type NfceIssuePreview, type NfcePaymentOption, type NfceReserveSnapshot, type NfceServiceFeeMode, type NfceTransitionChanges,
  type ProductMapEntry, type ReserveNfceDocumentArgs, type TransitionNfceDocumentArgs,
} from "./notes-contract";
import { getNfceDocumentPayload, listAcceptedTestQrVersions, listNfceDocuments, listProductMap, nfceReadEnvironment } from "./notes-read.server";

/**
 * Nota de consumo (NFC-e): prévia, emissão, consulta, cancelamento, PDF e XML. Uma nota por CONTA de consumo.
 *
 * Camadas de segurança da emissão (as mesmas da nota de hospedagem):
 *  1. chave de ambiente ligada + configuração completa + certificado (quem chama já conferiu a sessão de admin);
 *  2. a conta é relida AO VIVO do banco do sistema principal: paga, associada a reserva, com todos os produtos
 *     vinculados; a versão da conta é reconferida no instante de enviar;
 *  3. requestId idempotente: o mesmo pedido repetido devolve a mesma nota; outro pedido para a mesma conta é recusado;
 *  4. o número é reservado e a linha nasce "submitting" antes de qualquer envio; o XML assinado é gravado ANTES do POST,
 *     numa troca de revisão que só um chamador vence (só ele envia);
 *  5. resposta incerta vira "unknown" e NUNCA é reenviada: só sai pela consulta de protocolo;
 *  6. rejeição guarda código e motivo; o número só volta a ficar livre quando a consulta confirma que a nota não consta.
 *
 * Nunca registrar em log XML, CPF, CNPJ, nomes ou itens: este arquivo não escreve log nenhum.
 */

export { NfceError, nfceErrorMessage, type NfceErrorCode } from "./nfce-errors";

const PROPERTY_NAME = "Vila Corada";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOFTWARE_VERSION = "VilaCoradaGestao-1";
/** Reserva de número que nunca chegou a transmitir: depois disto é considerada abandonada. */
const ORPHAN_MS = 2 * 60 * 1000;
/** Depois de um envio sem resposta, "não consta" só é aceito como definitivo passado este tempo. */
const ABSENT_GRACE_MS = 5 * 60 * 1000;
const STATUS_CACHE_MS = 2 * 60 * 1000;
/** Recusas ligadas ao NÚMERO (lista única do contrato): o número nunca é liberado aqui. */
const NUMBER_TAKEN_CODES = new Set(NFCE_NUMBER_TAKEN_CODES);
/** Antes de reservar número novo, quantas notas recusadas com número ainda preso são reconferidas na SEFAZ. */
const STUCK_NUMBER_CHECKS = 2;
/** Quantas recusadas com número preso são lidas para escolher as que serão reconferidas (rodízio, para nenhuma ficar para trás). */
const STUCK_NUMBER_CANDIDATES = 20;
/** Recusa gravada quando há CERTEZA de que nada saiu para a SEFAZ. O banco não conta esta recusa no limite do número. */
const NOT_SENT_CODE = "NOT_SENT";
const NOT_SENT_MESSAGE = "O servidor não conseguiu falar com a SEFAZ, então nada foi enviado. Veja em Fiscal > Situação se a conexão com a SEFAZ está funcionando e emita de novo.";
/** Recusas transmitidas que fazem a série parar para uma pessoa decidir (igual ao banco). */
const NUMBER_REVIEW_LIMIT = 3;
/** Nota de consumo com CNPJ que não é enviada porque o próximo número já carrega recusa (ver a trava em issueNfce). */
export const NFCE_CNPJ_HOLD_MESSAGE = "Nada foi enviado. A SEFAZ recusou a última nota de consumo, e outra recusa pode parar todas as notas de consumo. "
  + "Emita esta nota sem CNPJ.";
const STUCK_NUMBER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const NUMBER_TAKEN_MESSAGE = "A SEFAZ informou que já existe outra nota com este número. Nada foi emitido; a próxima tentativa usa outro número.";

async function context() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new NfceError("FISCAL_UNAVAILABLE");
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).single();
  const id = (data as { id?: unknown } | null)?.id;
  if (error || typeof id !== "string") throw new NfceError("FISCAL_UNAVAILABLE");
  return { db, property: id };
}
type Db = Awaited<ReturnType<typeof context>>["db"];

class DbCodeError extends Error {}
async function rpcDocument(db: Db, name: "reserve_nfce_document" | "transition_nfce_document",
  args: ReserveNfceDocumentArgs | TransitionNfceDocumentArgs): Promise<NfceDocumentRowWithPayload> {
  const { data, error } = await db.rpc(name, args);
  // Só o código conhecido do banco segue adiante; texto cru de erro nunca chega à tela.
  if (error) {
    const code = fiscalDbErrorCode(error) ?? "FISCAL_UNAVAILABLE";
    // A revisão do número vem com o número junto ("NFCE_NUMBER_REVIEW:12"): só os dígitos seguem adiante.
    const reviewed = code === "NFCE_NUMBER_REVIEW" ? /^NFCE_NUMBER_REVIEW:(\d{1,9})$/.exec(error.message ?? "")?.[1] : null;
    throw new DbCodeError(reviewed ? `${code}:${reviewed}` : code);
  }
  const row = (Array.isArray(data) ? data[0] : data) as NfceDocumentRowWithPayload | null;
  if (!row || typeof row.id !== "string" || typeof row.status !== "string") throw new DbCodeError("FISCAL_UNAVAILABLE");
  return row;
}
const dbCode = (error: unknown) => error instanceof DbCodeError ? error.message : "FISCAL_UNAVAILABLE";

function transition(db: Db, property: string, document: Pick<NfceDocumentSummary, "id" | "revision">, status: NfceDocumentStatus,
  changes: NfceTransitionChanges, actor: string) {
  return rpcDocument(db, "transition_nfce_document", { target_property: property, target_document: document.id,
    expected_revision: document.revision, next_status: status, changes, actor_name: actor });
}

const isoInstant = (value: string | null | undefined) =>
  value && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)) ? value : new Date().toISOString();
const shortCode = (value: string | null | undefined, fallback: string) => (value ?? "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40) || fallback;
const shortMessage = (value: string | null | undefined, fallback: string) =>
  (value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500) || fallback;
const identityOf = (property: string, document: Pick<NfceDocumentSummary, "environment" | "accountId" | "requestId">): NfceSealIdentity =>
  ({ property_id: property, environment: document.environment, account_id: document.accountId, request_id: document.requestId });

function requireSealingKey() {
  if (Buffer.from(process.env[FISCAL_ENV.issuanceKey] ?? "", "base64").length !== 32) throw new NfceError("FISCAL_KEY_MISSING");
}
function certificateOrThrow(): NfceCertificate {
  try { return loadNfceCertificate(); } catch { throw new NfceError("CERTIFICATE_MISSING"); }
}

// ---------------------------------------------------------------------------------------------------------------
// Prévia
// ---------------------------------------------------------------------------------------------------------------

/** Situação das chaves do servidor para a emissão de nota de consumo (sem valores, só frases). */
export function nfceIssuanceReadiness(): { enabled: boolean; environment: NfceEnvironment | null; ready: boolean; problems: string[] } {
  const problems = nfceIssuanceProblems();
  return { enabled: nfceIssuanceEnabled(), environment: nfceIssuanceEnvironment(), ready: problems.length === 0, problems };
}

/** O que a prévia aceita além da conta. Nada disto muda o que está gravado na conta ou na reserva. */
export type NfcePreviewOptions = {
  /** "manual" = accountId é a cobrança de um consumo lançado à mão na reserva. Padrão: conta do aplicativo. */
  source?: "account" | "manual";
  /** d) Forma de pagamento escolhida na confirmação. Só vale quando a conta não tem forma registrada; vai gravada só na nota. */
  paymentMethod?: string | null;
  /**
   * O que a nota só de hospedagem antiga da reserva levou (oldLodgingNoteCoverage), quando quem chama já leu. Só o
   * servidor informa (o painel da reserva); as rotas nunca aceitam este valor do navegador.
   */
  oldLodgingNote?: OldLodgingNoteCoverage;
};
/** recheck: a conta (ou o consumo lançado à mão) continua igual à da conferência? É chamado no instante de enviar. */
type PreviewContext = { preview: NfceIssuePreview; recheck: () => Promise<"same" | "changed" | "unavailable"> };

/** Formas de pagamento que a confirmação oferece (as mesmas do mapa único da nota de consumo). */
const PAYMENT_OPTIONS: NfcePaymentOption[] = [...NFCE_PAYMENT_CHOICES];

/** d) A forma de pagamento da nota: a registrada na conta; sem ela, a escolhida na confirmação. */
function resolvePayment(recordedMethod: string | null, paid: boolean, chosenMethod: string | null | undefined) {
  const recorded = nfcePayment(recordedMethod);
  if (!paid || recorded.tPag) return { recorded, payment: recorded, choice: undefined };
  if (chosenMethod !== undefined && chosenMethod !== null && typeof chosenMethod !== "string") throw new NfceError("INVALID_INPUT");
  const chosen = chosenMethod ? nfcePayment(chosenMethod) : null;
  if (chosen && !chosen.tPag) throw new NfceError("INVALID_INPUT");
  return { recorded, payment: chosen ?? recorded, choice: { required: true as const, options: PAYMENT_OPTIONS, chosen: chosen ? chosen.method : null } };
}

/**
 * O que a nota só de hospedagem antiga da reserva levou. Só é lido quando a nota PODE ser antiga pelo que está gravado
 * nela (lodgingNoteMayCarryConsumption: texto do serviço e data do envio); a conferência usa todas as cobranças da
 * reserva e o valor de hoje. Sem conseguir ler, nada é liberado.
 */
async function oldLodgingNote(reference: string, lodging: RoutingLodgingInvoice, known: OldLodgingNoteCoverage | undefined): Promise<OldLodgingNoteCoverage> {
  if (!lodgingNoteMayCarryConsumption(lodging)) return { kind: "none" };
  if (known) return known;
  try { return (await getInvoiceEditor(reference)).oldLodgingNote; }
  catch { throw new NfceError("FISCAL_UNAVAILABLE"); }
}
/** R1 histórico: a nota antiga pode ter levado este consumo, mas os valores não fecham. Na dúvida, bloqueia. */
function oldLodgingNoteCheckBlock(lodging: NonNullable<RoutingLodgingInvoice>, href: string): NfceBlock {
  return { code: "LODGING_NOTE_CHECK", href, message: `${OLD_LODGING_NOTE_CHECK_MESSAGE} `
    + `A nota de hospedagem${lodging.number ? ` nº ${lodging.number}` : ""} saiu pela regra antiga e os valores da reserva mudaram depois dela.` };
}
/** R1 histórico: frase do bloqueio quando a nota de hospedagem antiga já levou este consumo. */
function oldLodgingNoteBlock(lodging: NonNullable<RoutingLodgingInvoice>, href: string): NfceBlock {
  return { code: "INCLUDED_IN_LODGING", href, message: lodging.status === "issued"
    ? `${INCLUDED_IN_OLD_LODGING_NOTE}: este consumo já saiu na nota de hospedagem${lodging.number ? ` nº ${lodging.number}` : ""}. `
      + "A nota de consumo fica bloqueada para o imposto não ser cobrado duas vezes. Se essa nota de hospedagem for cancelada, o consumo volta a ficar pendente."
    : "A nota de hospedagem desta reserva foi enviada com o consumo incluído e ainda aguarda confirmação. A nota de consumo fica bloqueada até essa situação ser resolvida." };
}
/** R4 e configuração: o servidor está pronto para emitir? Desligada, o consumo fica pendente (nunca vai para a hospedagem). */
function serverBlocks(): NfceBlock[] {
  const situationHref = gestaoPath("/fiscal/situacao");
  const serverProblems = nfceIssuanceProblems();
  const blocks: NfceBlock[] = [];
  if (!nfceIssuanceEnabled()) {
    serverProblems.shift();
    blocks.push({ code: "ISSUANCE_DISABLED", href: situationHref,
      message: `${CONSUMPTION_ROUTE_MESSAGES.nfce_off}. O consumo fica pendente até ela ser ligada no servidor.` });
  }
  for (const problem of serverProblems) blocks.push({ code: "CONFIGURATION_MISSING", message: problem, href: situationHref });
  return blocks;
}

/**
 * R5: a nota de consumo só sai de valor recebido na reserva (consumption-note-routing.ts). baseCents é o valor da conta
 * por trás da nota (consumptionNoteBaseCents). Conta que já tem nota viva não ganha este aviso: vale a nota dela.
 */
function receiptBlock(charge: ReceiptGateCharge | null, baseCents: number, reservationExternalId: string | null, href: string): NfceBlock | null {
  const reason = consumptionReceiptGate(charge, { baseCents, reservationExternalId });
  if (!reason) return null;
  const detail = reason === "receipt_pending" && charge ? ` Recebido na reserva: ${formatBrl(Math.max(0, charge.distributedCents))} de ${formatBrl(charge.amountCents)}.`
    : reason === "receipt_amount_mismatch" && charge ? ` Na reserva: ${formatBrl(charge.amountCents)}; na conta: ${formatBrl(baseCents)}.` : "";
  return { code: "RECEIPT_MISSING", href, message: `${RECEIPT_GATE_MESSAGES[reason]}${detail}` };
}
/** A trava do recebimento continua igual no instante de enviar? */
const sameReceipt = (before: ReceiptGateCharge | null, after: ReceiptGateCharge | null | undefined, baseCents: number, reservationExternalId: string | null) =>
  !!before && !!after && consumptionReceiptGate(after, { baseCents, reservationExternalId }) === null && after.amountCents === before.amountCents;

/** Aviso (não bloqueia) de que a taxa de rolha entrou junto com a taxa de serviço, e não como item. */
function serviceChargeWarning(cents: number, mode: NfceServiceFeeMode): string {
  return `Inclui taxa de rolha de ${formatBrl(cents)}: é serviço, não entra como item da nota e segue a regra da taxa de serviço `
    + (mode === "voutro" ? "(incluída no valor da nota, em outras despesas)." : "(fica fora da nota).");
}

async function computePreview(accountInput: string, options: NfcePreviewOptions = {}): Promise<PreviewContext> {
  if (options.source === "manual") return computeManualPreview(accountInput, options);
  if (typeof accountInput !== "string" || !UUID.test(accountInput)) throw new NfceError("INVALID_INPUT");
  const accountId = accountInput.toLowerCase();
  const configuration = readNfceConfiguration();
  const environment = nfceIssuanceEnvironment() ?? nfceReadEnvironment();
  const feeModeText = process.env[FISCAL_ENV.nfceServiceFeeMode]?.trim();
  const serviceFeeMode: NfceServiceFeeMode = configuration.ok ? configuration.configuration.serviceFeeMode
    : feeModeText === "voutro" ? "voutro" : NFCE_DEFAULTS.serviceFeeMode;

  const [read, links, charges, reviews, exclusions, documents] = await Promise.all([
    readRawConsumptionBill(accountId), listProductMap(), listImportedConsumptionCharges([accountId]),
    listConsumptionReviews([accountId]), listConsumptionExclusions([accountId]),
    listNfceDocuments({ environment, accountId, pageSize: 50 }),
  ]);
  if (read.state === "not_found") throw new NfceError("ACCOUNT_NOT_FOUND");
  if (read.state !== "ready") throw new NfceError("SOURCE_UNAVAILABLE");
  if (!links.available || !documents.available || charges.state !== "connected" || reviews.state !== "connected" || exclusions.state !== "connected")
    throw new NfceError("FISCAL_UNAVAILABLE");
  const bill = read.bill;
  const consumoHref = gestaoPath("/consumo");
  const blocks: NfceBlock[] = [];

  // 2. Situação da conta
  if (bill.status !== "paid")
    blocks.push({ code: "ACCOUNT_NOT_PAID", message: bill.status === "open" ? "A conta ainda está aberta. A nota só sai depois do pagamento."
      : "A conta está fechada, mas ainda não foi paga. A nota só sai depois do pagamento.", href: consumoHref });
  // d) Conta paga sem forma de pagamento registrada NÃO bloqueia: a confirmação pede a forma e a nota sai com a
  //    escolhida (gravada só na nota; a conta do aplicativo não é alterada).
  const { recorded: recordedPayment, payment, choice: paymentChoice } = resolvePayment(bill.paymentMethod, bill.status === "paid", options.paymentMethod);
  const warnings: string[] = [];
  if (paymentChoice) warnings.push(PAYMENT_CHOICE_MESSAGE);

  // 3. Associação à reserva (o que vale é o registro da gestão, conferido contra o sistema principal)
  const charge = charges.charges.find(item => item.accountId.toLowerCase() === accountId && item.status === "active");
  const review = reviews.reviews.find(item => item.accountId.toLowerCase() === accountId);
  const excluded = exclusions.exclusions.some(item => item.accountId.toLowerCase() === accountId && item.excluded);
  const reservation = charge ? { externalId: charge.reservationExternalId, reference: charge.reservationReference }
    : review && review.state !== "unlinked" && review.reservationExternalId && review.reservationReference
      ? { externalId: review.reservationExternalId, reference: review.reservationReference } : null;
  if (excluded)
    blocks.push({ code: "ACCOUNT_NOT_LINKED", message: "Esta conta foi retirada do controle de consumo. Restaure a conta antes de emitir a nota.", href: consumoHref });
  else if (!reservation)
    blocks.push({ code: "ACCOUNT_NOT_LINKED", message: "Esta conta ainda não está associada a uma reserva. Associe a conta antes de emitir a nota.", href: consumoHref });
  else if (bill.staysReservationId !== reservation.externalId)
    blocks.push({ code: "ACCOUNT_NOT_LINKED", message: "No aplicativo, esta conta aponta para outra reserva. Confira a associação antes de emitir a nota.", href: consumoHref });

  // e) Consumo com valor (ou itens) ajustado à mão na reserva: a nota sai com os itens AJUSTADOS quando eles são
  //    produtos de verdade e a soma fecha com o valor da cobrança. Senão o consumo fica pendente, com a frase e o
  //    caminho para corrigir. Nunca vai para a nota de hospedagem.
  const adjustedLines = charge?.locallyAdjusted ? itemizedConsumptionLines(charge.localItems, charge.amountCents, charge.sourceItems) : null;

  // 3b. Regra única (consumption-note-routing.ts): R1 histórico (nota de hospedagem antiga que já levou o consumo) e
  //     a pendência do ajuste à mão. Só vale para nota de verdade: no ambiente de teste a nota de consumo pode ser
  //     emitida sem mexer em nada.
  if (environment === "production" && reservation) {
    const invoices = await listInvoices([reservation.externalId]);
    // Sem saber se a nota de hospedagem já levou este consumo, nada é liberado.
    if (!invoices.available) throw new NfceError("FISCAL_UNAVAILABLE");
    const lodging = invoices.invoices.get(reservation.externalId);
    const reservationHref = gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`);
    const routingCharge: RoutingCharge = { kind: "consumption", source: "consumption_api", status: "active",
      amountCents: charge?.amountCents ?? 0, sourceAmountCents: charge?.sourceAmountCents ?? null,
      localItems: charge?.locallyAdjusted ? charge.localItems ?? [] : null, sourceItems: charge?.sourceItems ?? null,
      sourceKey: `consumption-account:${accountId}` };
    const startDate = nfceStartDate();
    const billFacts = new Map([[accountId, routingBillFacts({ paid: bill.status === "paid", paidAt: bill.paidAt, paymentMethod: bill.paymentMethod })]]);
    // Nota só de hospedagem que pode ser antiga (pelo texto e pela data gravados nela): o que ela levou, conferido
    // com todas as cobranças da reserva.
    const old = await oldLodgingNote(reservation.reference, lodging, options.oldLodgingNote);
    // A pergunta aqui é "esta conta pode ter nota de consumo de verdade?": decide-se como se a nota de consumo
    // estivesse ligada em produção (se não estiver, o bloqueio de servidor desligado aparece mais abaixo).
    const route = routeConsumptionCharge(routingCharge, { nfceProduction: true, lodgingInvoice: lodging, nfceStartDate: startDate, billFacts, oldLodgingNote: old });
    if (route.route === "lodging_note") blocks.push(oldLodgingNoteBlock(lodging!, reservationHref));
    else if (route.reason === "lodging_note_check") blocks.push(oldLodgingNoteCheckBlock(lodging!, reservationHref));
    else if (route.reason === "adjusted_by_hand" && charge)
      blocks.push({ code: "LOCAL_ADJUSTMENT", href: reservationHref, message: `${route.message} `
        + (charge.amountCents !== charge.sourceAmountCents
          ? `Na reserva este consumo vale ${formatBrl(charge.amountCents)}; no aplicativo, ${formatBrl(charge.sourceAmountCents)}.`
          : "Os itens desta conta foram corrigidos na reserva.") });
    // g) Conta paga antes da data de início: não bloqueia, só avisa.
    if (route.warning === OLD_ACCOUNT_WARNING) {
      const brDay = (day: string | null) => day ? day.split("-").reverse().join("/") : "data não informada";
      warnings.push(`${OLD_ACCOUNT_WARNING}. Ela foi paga em ${brDay(pousadaDay(bill.paidAt))}, antes de ${brDay(startDate)}, o dia em que a nota de consumo começou a valer.`);
    }
  }

  // 4. Valores: as linhas têm de fechar com o que o hóspede pagou e com o que a reserva registra
  if (!bill.totals.consistent)
    blocks.push({ code: "TOTAL_MISMATCH", message: "Os itens desta conta não fecham com o total cobrado. A emissão fica bloqueada até a conta ser conferida." });
  if (charge && charge.sourceAmountCents !== bill.totals.totalCents)
    blocks.push({ code: "TOTAL_MISMATCH", message: `O valor desta conta no aplicativo (${formatBrl(bill.totals.totalCents)}) é diferente do valor lançado na reserva (${formatBrl(charge.sourceAmountCents)}). `
      + "Atualize o consumo da reserva antes de emitir a nota.", href: consumoHref });

  // 5. Itens e classificação fiscal (vínculo aprovado por pessoa)
  const linkMap = new Map<string, ProductMapEntry>(links.entries.filter(entry => entry.status === "approved")
    .map(entry => [productMapKey(entry.category, entry.productId), entry]));
  let grouped: ReturnType<typeof groupNfceLines>;
  // e) Com itens ajustados que fecham, a nota sai com eles; senão, com as linhas da conta no aplicativo.
  try { grouped = groupNfceLines(adjustedLines ?? bill.lines); } catch { throw new NfceError("SOURCE_UNAVAILABLE"); }
  // Cortesia (linha de valor zero) fica fora da nota: a nota não aceita item sem valor e sai com os demais.
  const { charged, courtesy } = splitCourtesyItems(grouped);
  // Taxa de rolha (linha "service_charge" da tabela) é serviço: nunca vira item da nota. Soma na taxa de serviço e segue a
  // mesma regra da taxa de 10% (fora da nota ou em outras despesas), para a base da nota continuar igual à cobrança.
  const { goods, serviceChargeCents } = splitServiceChargeItems(charged, linkMap);
  const items = goods.map(item => classifyNfceItem(item, linkMap));
  const productsCents = items.reduce((sum, item) => sum + item.totalCents, 0);
  // Itens ajustados só são aceitos sem taxa de serviço embutida (itemizedConsumptionLines): a nota não leva a taxa de 10%.
  const serviceFeeCents = (adjustedLines ? 0 : Math.max(0, bill.totals.serviceFeeCents)) + serviceChargeCents;
  const amountCents = productsCents + (serviceFeeMode === "voutro" ? serviceFeeCents : 0);
  if (serviceChargeCents > 0 && !items.length) blocks.push({ code: "ACCOUNT_EMPTY", message: SERVICE_CHARGE_ONLY_MESSAGE });
  else if (!items.length || productsCents < 1) blocks.push({ code: "ACCOUNT_EMPTY", message: "Esta conta não tem consumo para emitir nota." });
  if (serviceChargeCents > 0) warnings.push(serviceChargeWarning(serviceChargeCents, serviceFeeMode));
  if (items.length > NFCE_MAX_ITEMS) blocks.push({ code: "ACCOUNT_EMPTY", message: "Esta conta tem itens demais para uma única nota. Fale com o suporte." });
  // A conta soma mercadorias + serviço (taxa de rolha): os dois juntos têm de fechar com os produtos da conta.
  if (productsCents + serviceChargeCents !== (adjustedLines ? charge!.amountCents : bill.totals.productsCents))
    blocks.push({ code: "TOTAL_MISMATCH", message: "A soma dos itens não fechou com a conta. A emissão fica bloqueada até conferir." });

  // 5b. R5: só sai nota de valor recebido na reserva (produção e teste). Conta com nota viva vale pela nota dela.
  //     Com outro bloqueio da conta (sem pagamento, sem reserva, valor que não fecha...) a nota já não sai e vale a
  //     frase dele; a trava é conferida de novo quando ele for resolvido.
  const receiptCharge: ReceiptGateCharge | null = charge ? { status: charge.status, amountCents: charge.amountCents,
    distributedCents: charge.distributedCents, reservationExternalId: charge.reservationExternalId } : null;
  const noteBaseCents = consumptionNoteBaseCents({ amountCents, serviceFeeCents, serviceFeeMode });
  const hasLiveDocument = documents.documents.some(document => document.status === "issued" || document.status === "submitting" || document.status === "unknown");
  const receipt = hasLiveDocument ? null : receiptBlock(receiptCharge, noteBaseCents, bill.staysReservationId,
    reservation ? gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`) : consumoHref);
  if (receipt && !blocks.length) blocks.push(receipt);

  // 6. Servidor pronto para emitir (R4: desligada, o consumo fica pendente)
  blocks.push(...serverBlocks());

  // A forma escolhida na confirmação não entra na impressão digital: ela é um dado do próprio pedido de emissão.
  const itemsHash = nfceItemsHash({ accountId, items, serviceFeeMode, serviceFeeCents, amountCents, tPag: recordedPayment.tPag });

  // 1. Nota que já existe para esta conta (neste ambiente): vem na frente de qualquer outro aviso.
  const live = documents.documents.find(document => document.status === "issued")
    ?? documents.documents.find(document => document.status === "submitting" || document.status === "unknown");
  const existing = live ?? documents.documents[0] ?? null;
  if (live?.status === "issued") {
    const first: NfceBlock[] = [{ code: "ALREADY_ISSUED", message: `Esta conta já tem a nota de consumo nº ${live.number} emitida.` }];
    // Versão diferente sozinha não basta (pagar e reenviar recibo também mexem na conta): o conteúdo tem de ter mudado.
    if (live.accountVersion !== bill.version && live.itemsHash !== itemsHash)
      first.push({ code: "ACCOUNT_CHANGED", message: "A conta mudou depois que a nota foi emitida. Confira se a nota precisa ser cancelada e emitida de novo." });
    blocks.unshift(...first);
  } else if (live) {
    blocks.unshift({ code: "IN_PROGRESS", message: "Já existe uma nota desta conta aguardando resposta da SEFAZ. Consulte o resultado antes de qualquer novo envio." });
  }
  const preview: NfceIssuePreview = {
    accountId, reservationExternalId: reservation?.externalId ?? null, reservationReference: reservation?.reference ?? null,
    environment, suiteLabel: bill.suiteLabel, accountStatus: bill.status, accountVersion: bill.version, itemsHash, items,
    productsCents, serviceFeeCents, serviceFeeMode, amountCents, paidCents: adjustedLines ? charge!.amountCents : bill.totals.totalCents,
    ...(serviceChargeCents > 0 ? { serviceChargeCents } : {}),
    payment: { method: payment.method, label: payment.label, tPag: payment.tPag }, paidAt: bill.paidAt,
    ...(courtesy.length ? { courtesyItems: courtesy } : {}),
    ...(excluded ? { excluded: true } : {}),
    ...(paymentChoice ? { paymentChoice } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(adjustedLines ? { adjustedItems: true } : {}),
    blocks, canIssue: blocks.length === 0 && items.every(item => item.blocks.length === 0), existing,
  };
  const recheck = async () => {
    const [current, charged] = await Promise.all([readConsumptionBillVersion(accountId), listImportedConsumptionCharges([accountId])]);
    if (current.state === "unavailable" || charged.state !== "connected") return "unavailable" as const;
    // R5 de novo no instante de enviar: o recebimento não pode ter sido desfeito depois da conferência.
    const now = charged.charges.find(item => item.accountId.toLowerCase() === accountId && item.status === "active");
    return current.state === "ready" && current.version === bill.version && current.status === "paid"
      && sameReceipt(receiptCharge, now, noteBaseCents, bill.staysReservationId) ? "same" as const : "changed" as const;
  };
  return { preview, recheck };
}

/**
 * f) Prévia da nota de consumo de um CONSUMO LANÇADO À MÃO na reserva (não há conta no aplicativo). A chave da nota é
 * a própria cobrança. Os produtos só valem quando estão GRAVADOS na cobrança (local_items), com a soma fechando com o
 * valor lançado. Hoje o banco não grava produtos num lançamento à mão: a prévia fica pendente com a frase da regra
 * (lançar os produtos pelo aplicativo de consumo, na conta da suíte). Produto digitado na hora de emitir NÃO é
 * aceito: a nota tem de bater com o que está registrado. A forma de pagamento é sempre pedida na confirmação.
 * Nada aqui altera a reserva.
 */
async function computeManualPreview(chargeInput: string, options: NfcePreviewOptions): Promise<PreviewContext> {
  if (typeof chargeInput !== "string" || !UUID.test(chargeInput)) throw new NfceError("INVALID_INPUT");
  const chargeId = chargeInput.toLowerCase();
  const configuration = readNfceConfiguration();
  const environment = nfceIssuanceEnvironment() ?? nfceReadEnvironment();
  const [read, links, documents, received] = await Promise.all([
    getManualConsumptionCharge(chargeId), listProductMap(), listNfceDocuments({ environment, accountId: chargeId, pageSize: 50 }),
    readManualChargeReceipt(chargeId),
  ]);
  if (read.state !== "connected" || received.state !== "connected") throw new NfceError("SOURCE_UNAVAILABLE");
  if (!read.charge) throw new NfceError("ACCOUNT_NOT_FOUND");
  if (!links.available || !documents.available) throw new NfceError("FISCAL_UNAVAILABLE");
  const charge = read.charge;
  const reservationHref = gestaoPath(`/reservas/${encodeURIComponent(charge.reservationReference)}`);
  const blocks: NfceBlock[] = [];
  if (charge.status !== "active")
    blocks.push({ code: "ACCOUNT_NOT_LINKED", message: "Este consumo foi cancelado na reserva. Não há nota a emitir.", href: reservationHref });

  // Produtos: só os gravados na cobrança.
  const lines: RawNfceLine[] | null = itemizedConsumptionLines(charge.localItems, charge.amountCents);
  const manualItemsRequired = !lines;
  if (!lines) blocks.push({ code: "MANUAL_ITEMS_REQUIRED", message: CONSUMPTION_ROUTE_MESSAGES.manual_without_items!, href: reservationHref });

  // R1 histórico: a nota de hospedagem antiga já levou este consumo. Só vale para nota de verdade.
  if (environment === "production") {
    const invoices = await listInvoices([charge.reservationExternalId]);
    if (!invoices.available) throw new NfceError("FISCAL_UNAVAILABLE");
    const lodging = invoices.invoices.get(charge.reservationExternalId);
    const old = lodgingNoteCoversConsumption(lodging) ? null : await oldLodgingNote(charge.reservationReference, lodging, options.oldLodgingNote);
    if (!old || (old.kind === "covers" && old.keys.includes(chargeId))) blocks.push(oldLodgingNoteBlock(lodging!, reservationHref));
    else if (old.kind === "check") blocks.push(oldLodgingNoteCheckBlock(lodging!, reservationHref));
  }

  const linkMap = new Map<string, ProductMapEntry>(links.entries.filter(entry => entry.status === "approved")
    .map(entry => [productMapKey(entry.category, entry.productId), entry]));
  let grouped: ReturnType<typeof groupNfceLines>;
  try { grouped = groupNfceLines(lines ?? []); } catch { throw new NfceError("INVALID_INPUT"); }
  const feeModeText = process.env[FISCAL_ENV.nfceServiceFeeMode]?.trim();
  const serviceFeeMode: NfceServiceFeeMode = configuration.ok ? configuration.configuration.serviceFeeMode
    : feeModeText === "voutro" ? "voutro" : NFCE_DEFAULTS.serviceFeeMode;
  // Taxa de rolha (serviço) nunca vira item: é a única "taxa de serviço" de um lançamento à mão e segue a mesma regra
  // da taxa de 10% (fora da nota ou em outras despesas).
  const { goods, serviceChargeCents } = splitServiceChargeItems(grouped, linkMap);
  const items = goods.map(item => classifyNfceItem(item, linkMap));
  const productsCents = items.reduce((sum, item) => sum + item.totalCents, 0);
  const serviceFeeCents = serviceChargeCents;
  const amountCents = productsCents + (serviceFeeMode === "voutro" ? serviceFeeCents : 0);
  const warnings: string[] = [];
  if (lines && productsCents + serviceChargeCents !== charge.amountCents)
    blocks.push({ code: "TOTAL_MISMATCH", href: reservationHref, message: `A soma dos produtos (${formatBrl(productsCents + serviceChargeCents)}) é diferente do valor do consumo lançado (${formatBrl(charge.amountCents)}). `
      + "Ajuste os produtos ou corrija o valor do lançamento na reserva." });
  if (lines && serviceChargeCents > 0 && !items.length) blocks.push({ code: "ACCOUNT_EMPTY", message: SERVICE_CHARGE_ONLY_MESSAGE, href: reservationHref });
  if (serviceChargeCents > 0) warnings.push(serviceChargeWarning(serviceChargeCents, serviceFeeMode));
  if (items.length > NFCE_MAX_ITEMS) blocks.push({ code: "ACCOUNT_EMPTY", message: "Este consumo tem itens demais para uma única nota. Fale com o suporte." });
  // R5: só sai nota de valor recebido na reserva. A base é o valor do lançamento: produtos + taxa de rolha.
  const noteBaseCents = consumptionNoteBaseCents({ amountCents, serviceFeeCents, serviceFeeMode });
  const hasLiveDocument = documents.documents.some(document => document.status === "issued" || document.status === "submitting" || document.status === "unknown");
  const receipt = hasLiveDocument || !lines ? null : receiptBlock(received.charge, noteBaseCents, charge.reservationExternalId, reservationHref);
  if (receipt && !blocks.length) blocks.push(receipt);
  blocks.push(...serverBlocks());

  // Consumo lançado à mão não tem forma de pagamento registrada: a confirmação sempre pede.
  const { payment, choice: paymentChoice } = resolvePayment(null, true, options.paymentMethod);
  const itemsHash = nfceItemsHash({ accountId: chargeId, items, serviceFeeMode, serviceFeeCents, amountCents, tPag: null });

  const live = documents.documents.find(document => document.status === "issued")
    ?? documents.documents.find(document => document.status === "submitting" || document.status === "unknown");
  const existing = live ?? documents.documents[0] ?? null;
  if (live?.status === "issued") blocks.unshift({ code: "ALREADY_ISSUED", message: `Este consumo já tem a nota de consumo nº ${live.number} emitida.` });
  else if (live) blocks.unshift({ code: "IN_PROGRESS", message: "Já existe uma nota deste consumo aguardando resposta da SEFAZ. Consulte o resultado antes de qualquer novo envio." });
  const preview: NfceIssuePreview = {
    accountId: chargeId, source: "manual", reservationExternalId: charge.reservationExternalId, reservationReference: charge.reservationReference,
    environment, suiteLabel: charge.listingName, accountStatus: "paid", accountVersion: charge.revision, itemsHash, items,
    productsCents, serviceFeeCents, serviceFeeMode, amountCents, paidCents: charge.amountCents,
    payment: { method: payment.method, label: payment.label, tPag: payment.tPag }, paidAt: null,
    ...(serviceChargeCents > 0 ? { serviceChargeCents } : {}),
    ...(paymentChoice ? { paymentChoice } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(manualItemsRequired ? { manualItemsRequired: true } : {}),
    blocks, canIssue: blocks.length === 0 && items.length > 0 && items.every(item => item.blocks.length === 0), existing,
  };
  const recheck = async () => {
    const [current, receivedNow] = await Promise.all([getManualConsumptionCharge(chargeId), readManualChargeReceipt(chargeId)]);
    if (current.state !== "connected" || receivedNow.state !== "connected") return "unavailable" as const;
    return current.charge && current.charge.status === "active" && current.charge.revision === charge.revision
      && current.charge.amountCents === charge.amountCents
      // R5 de novo no instante de enviar: o recebimento não pode ter sido desfeito depois da conferência.
      && sameReceipt(received.charge, receivedNow.charge, noteBaseCents, charge.reservationExternalId) ? "same" as const : "changed" as const;
  };
  return { preview, recheck };
}

/**
 * Prévia da nota de consumo de uma conta, lida AO VIVO. Bloqueios vêm em frases prontas (preview.blocks e
 * preview.items[].blocks). Lança NfceError só quando nem dá para montar a prévia (conta não encontrada, leitura
 * indisponível). options.source "manual" = consumo lançado à mão (accountId é a cobrança da reserva).
 */
export async function previewNfce(accountId: string, options: NfcePreviewOptions = {}): Promise<NfceIssuePreview> {
  return (await computePreview(accountId, options)).preview;
}

// ---------------------------------------------------------------------------------------------------------------
// Emissão
// ---------------------------------------------------------------------------------------------------------------

/** Versões de QR Code que já tiveram nota de teste aceita pela SEFAZ neste sistema (só o "sim" fica em memória). */
const acceptedTestQrVersions = new Set<string>();
/** Só para teste. */
export function clearAcceptedTestNotes() { acceptedTestQrVersions.clear(); }
/**
 * Antes de qualquer nota de VERDADE: tem de existir, guardada neste sistema, uma nota de teste que a SEFAZ aceitou
 * com a MESMA versão de QR Code configurada agora. A primeira nota de produção nunca é o primeiro teste de um
 * formato de QR Code que a SEFAZ ainda não aceitou daqui. Falha fechada: sem a prova (ou sem conseguir ler), nada
 * é reservado nem enviado.
 */
async function requireAcceptedTestNote(qrVersion: string) {
  if (acceptedTestQrVersions.has(qrVersion)) return;
  const proof = await listAcceptedTestQrVersions();
  if (!proof.available) throw new NfceError("FISCAL_UNAVAILABLE");
  if (proof.versions.includes(qrVersion)) { acceptedTestQrVersions.add(qrVersion); return; }
  throw new NfceError("TEST_NOTE_REQUIRED", { text: `Antes da primeira nota de verdade, emita uma nota de teste com esta mesma configuração (QR Code versão ${qrVersion}) `
    + "e confirme que a SEFAZ aceitou. Nada foi enviado. Para isso, quem cuida do sistema coloca a nota de consumo no ambiente de teste, emite uma nota e volta para produção." });
}

export type NfceActionResult = {
  outcome: "issued" | "rejected" | "unknown" | "processing" | "cancelled";
  document: NfceDocumentSummary;
  /** Frase pronta para a tela. */
  message: string;
};

function outcomeOf(document: NfceDocumentSummary): NfceActionResult {
  // Nota do ambiente de teste nunca é anunciada como "emitida": ela não tem valor fiscal.
  const test = document.environment === "homologation";
  switch (document.status) {
    case "issued": return { outcome: "issued", document, message: test
      ? `Nota de teste nº ${document.number} registrada no ambiente de teste. Sem valor fiscal.` : `Nota de consumo nº ${document.number} emitida.` };
    case "cancelled": return { outcome: "cancelled", document, message: test
      ? `Nota de teste nº ${document.number} cancelada no ambiente de teste.` : `Nota de consumo nº ${document.number} cancelada.` };
    case "rejected": return { outcome: "rejected", document, message: rejectionText(document) };
    case "unknown": return { outcome: "unknown", document, message: NFCE_ERROR_MESSAGES.NFCE_UNCERTAIN };
    default: return { outcome: document.transmissionStartedAt ? "unknown" : "processing", document,
      message: document.transmissionStartedAt ? NFCE_ERROR_MESSAGES.NFCE_UNCERTAIN : "Esta nota já está sendo enviada. Aguarde um instante e consulte o resultado." };
  }
}
function rejectionText(document: Pick<NfceDocumentSummary, "rejectionCode" | "rejectionMessage" | "transmissionStartedAt">): string {
  // Recusas escritas por este serviço (nada enviado, conta mudou, SEFAZ confirmou que a nota não consta) já são frases prontas.
  const own = !document.transmissionStartedAt || document.rejectionCode === "217" || !/^\d+$/.test(document.rejectionCode ?? "")
    || document.rejectionMessage === NUMBER_TAKEN_MESSAGE;
  if (own) return document.rejectionMessage ?? "A nota não foi enviada.";
  return `A SEFAZ recusou a nota. Motivo: ${document.rejectionMessage ?? "não informado"} (código ${document.rejectionCode}). Corrija e emita de novo.`;
}

/** Texto das informações complementares (infCpl) quando a taxa de serviço do bar vai dentro da nota (vOutro). */
export function serviceFeeNote(preview: { serviceFeeMode: string; serviceFeeCents: number; serviceChargeCents?: number }): string | null {
  if (preview.serviceFeeMode !== "voutro" || !(preview.serviceFeeCents > 0)) return null;
  const brl = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  const corkage = preview.serviceChargeCents && preview.serviceChargeCents > 0 ? Math.min(preview.serviceChargeCents, preview.serviceFeeCents) : 0;
  if (!corkage) return `Taxa de serviço de 10% sobre o consumo do bar: R$ ${brl(preview.serviceFeeCents)}, incluída no valor da nota (outras despesas).`;
  const tenPercent = preview.serviceFeeCents - corkage;
  return (tenPercent > 0 ? `Taxa de serviço de 10% sobre o consumo do bar: R$ ${brl(tenPercent)} e taxa de rolha (serviço): R$ ${brl(corkage)}`
    : `Taxa de rolha (serviço): R$ ${brl(corkage)}`) + ", incluídas no valor da nota (outras despesas).";
}

function supplemented(core: NfceCore, signedXml: string, accessKey: string, environment: NfceEnvironment,
  configuration: { qr: NfceQrConfig; urlChave: string }): string {
  // O núcleo pode já devolver a nota com o bloco do QR Code; quando não devolve, ele é acrescentado aqui.
  if (/<infNFeSupl[\s>]/.test(signedXml)) return signedXml;
  const digestValue = /<DigestValue>([^<]+)<\/DigestValue>/.exec(signedXml)?.[1];
  const qrCode = core.buildQrCodeUrl({ accessKey, environment, qr: configuration.qr, ...(digestValue ? { digestValue } : {}) });
  return core.appendSupplement(signedXml, { qrCode, urlChave: configuration.urlChave });
}

/**
 * Tira uma nota de "submitting"/"unknown"/"rejected sem número liberado" usando SÓ a consulta de protocolo.
 * Nunca envia nada. afterDefinitiveAnswer = a SEFAZ já respondeu a esta nota (rejeição ou duplicidade), então
 * "não consta" pode ser aceito na hora; depois de um envio sem resposta, só passado o tempo de segurança.
 * numberTaken = a SEFAZ respondeu que o NÚMERO já pertence a outra nota: esta é encerrada sem liberar o número.
 */
async function resolveByQuery(db: Db, property: string, core: NfceCore, certificate: NfceCertificate, document: NfceDocumentSummary,
  payload: NfceSealedPayload, actor: string, afterDefinitiveAnswer: boolean, numberTaken: string | null = null): Promise<NfceDocumentSummary> {
  if (!document.accessKey || !payload.signedXml) throw new NfceError("NFCE_INCONSISTENT", { document });
  let result: NfceProtocolQueryResult;
  try { result = await core.queryNfceProtocol(document.accessKey, certificate, document.environment); }
  catch { throw new NfceError("QUERY_UNAVAILABLE", { document }); }
  if (result.outcome === "unknown") throw new NfceError(document.status === "issued" || document.status === "rejected" || document.status === "cancelled" ? "QUERY_UNAVAILABLE" : "QUERY_PENDING", { document });
  const next: NfceSealedPayload = { ...payload, queryResponseXml: result.responseXml };
  const seal = (value: NfceSealedPayload) => sealNfcePayload(value, identityOf(property, document));
  const apply = async (current: NfceDocumentSummary, status: NfceDocumentStatus, changes: NfceTransitionChanges) => {
    try { return nfceDocumentFromRow(await transition(db, property, current, status, changes, actor)); }
    catch (error) { throw new NfceError(dbCode(error) === "NFCE_CHANGED" ? "NFCE_CHANGED" : "FISCAL_UNAVAILABLE", { document: current }); }
  };
  const sameKey = (key: string) => key === document.accessKey;
  // O núcleo recusa montar o documento de guarda quando o protocolo não confere com a nota gravada (chave, ambiente
  // ou resumo da assinatura): nesse caso nada muda e a pessoa vê que é preciso conferir, em vez de um erro genérico.
  const proc = (signedXml: string, protNFeXml: string) => {
    try { return core.buildNfeProc(signedXml, protNFeXml); } catch { throw new NfceError("NFCE_INCONSISTENT", { document }); }
  };

  if (document.status === "cancelled") {
    // Cancelamento já registrado aqui, mas sem o documento de guarda do evento: completa só o conteúdo guardado.
    if (result.outcome !== "cancelled" || !sameKey(result.accessKey)) throw new NfceError("NFCE_INCONSISTENT", { document });
    if (!result.cancellation.procEventoXml) return document;
    next.cancellation = { ...(payload.cancellation ?? { reason: document.cancellationReason }), reason: payload.cancellation?.reason ?? document.cancellationReason,
      procEventoXml: result.cancellation.procEventoXml, protocol: payload.cancellation?.protocol ?? result.cancellation.protocol,
      registeredAt: payload.cancellation?.registeredAt ?? result.cancellation.registeredAt };
    return apply(document, "cancelled", { sealed_payload: seal(next) });
  }
  if (document.status === "rejected") {
    if (result.outcome === "absent") return document.numberReleased || NUMBER_TAKEN_CODES.has(document.rejectionCode ?? "") ? document
      : apply(document, "rejected", { release_number: true });
    if (result.outcome === "denied") return document;
    throw new NfceError("NFCE_INCONSISTENT", { document });
  }
  if (document.status === "issued") {
    if (result.outcome === "authorized" && sameKey(result.accessKey)) return document;
    if (result.outcome === "cancelled" && sameKey(result.accessKey)) {
      next.cancellation = { ...(payload.cancellation ?? { reason: null }), reason: payload.cancellation?.reason ?? "Cancelamento registrado fora do sistema",
        procEventoXml: result.cancellation.procEventoXml ?? payload.cancellation?.procEventoXml ?? null,
        protocol: result.cancellation.protocol, registeredAt: result.cancellation.registeredAt };
      return apply(document, "cancelled", { cancelled_at: isoInstant(result.cancellation.registeredAt),
        cancellation_reason: shortMessage(next.cancellation.reason, "Cancelamento registrado fora do sistema").slice(0, 255),
        ...(result.cancellation.protocol && /^\d{15}$/.test(result.cancellation.protocol) ? { cancellation_protocol: result.cancellation.protocol } : {}),
        sealed_payload: seal(next) });
    }
    throw new NfceError("NFCE_INCONSISTENT", { document });
  }
  // submitting (já transmitida) ou unknown
  if (result.outcome === "authorized" && sameKey(result.accessKey) && /^\d{15}$/.test(result.protocol)) {
    next.nfeProcXml = proc(payload.signedXml, result.protNFeXml);
    return apply(document, "issued", { protocol: result.protocol, issued_at: isoInstant(result.receivedAt), sealed_payload: seal(next) });
  }
  if (result.outcome === "cancelled" && sameKey(result.accessKey) && result.protocol && /^\d{15}$/.test(result.protocol) && result.protNFeXml) {
    // Autorizada e depois cancelada fora do sistema: registra as duas etapas, na ordem.
    next.nfeProcXml = proc(payload.signedXml, result.protNFeXml);
    const issued = await apply(document, "issued", { protocol: result.protocol, issued_at: isoInstant(result.receivedAt), sealed_payload: seal(next) });
    next.cancellation = { reason: "Cancelamento registrado fora do sistema", procEventoXml: result.cancellation.procEventoXml,
      protocol: result.cancellation.protocol, registeredAt: result.cancellation.registeredAt };
    return apply(issued, "cancelled", { cancelled_at: isoInstant(result.cancellation.registeredAt), cancellation_reason: "Cancelamento registrado fora do sistema",
      ...(result.cancellation.protocol && /^\d{15}$/.test(result.cancellation.protocol) ? { cancellation_protocol: result.cancellation.protocol } : {}),
      sealed_payload: seal(next) });
  }
  if (result.outcome === "absent") {
    const sentAt = document.transmissionStartedAt ? Date.parse(document.transmissionStartedAt) : Date.now();
    if (!afterDefinitiveAnswer && Date.now() - sentAt < ABSENT_GRACE_MS) throw new NfceError("QUERY_PENDING", { document });
    if (numberTaken) return apply(document, "rejected", { rejection_code: numberTaken, rejection_message: NUMBER_TAKEN_MESSAGE, sealed_payload: seal(next) });
    return apply(document, "rejected", { rejection_code: "217", release_number: true, sealed_payload: seal(next),
      rejection_message: "A SEFAZ confirmou que esta nota não foi registrada. Nada foi emitido; a conta pode ter a nota emitida de novo." });
  }
  if (result.outcome === "denied")
    return apply(document, "rejected", { rejection_code: shortCode(result.statusCode, "DENIED"), sealed_payload: seal(next),
      rejection_message: shortMessage(result.message, "A SEFAZ negou a autorização desta nota.") });
  throw new NfceError("NFCE_INCONSISTENT", { document });
}

/**
 * Nota recusada cuja consulta logo depois da recusa falhou fica com o número preso, e a série ganha um buraco.
 * Antes de pegar número novo, as recusadas recentes nessa situação são reconferidas na SEFAZ (só consulta, nunca
 * envio): se ela confirmar que a nota não consta, o número volta para a fila e é o próximo a ser usado.
 * Melhor esforço: qualquer falha aqui é ignorada e a emissão segue com número novo.
 */
async function releaseStuckNumbers(db: Db, property: string, environment: NfceEnvironment, series: number, certificate: NfceCertificate, actor: string) {
  try {
    const since = new Date(Date.now() - STUCK_NUMBER_WINDOW_MS).toISOString();
    const { data, error } = await db.from("nfce_documents").select("*").eq("property_id", property).eq("environment", environment).eq("series", series)
      .eq("status", "rejected").is("number_released_at", null).not("transmission_started_at", "is", null)
      .not("rejection_code", "in", `(${[...NUMBER_TAKEN_CODES].join(",")})`).gte("created_at", since)
      .order("created_at", { ascending: true }).limit(STUCK_NUMBER_CANDIDATES);
    if (error || !Array.isArray(data) || !data.length) return;
    // Rodízio: uma recusada que a SEFAZ não deixa liberar não pode ficar na frente das outras para sempre.
    const rows = data as NfceDocumentRowWithPayload[];
    const start = rows.length > STUCK_NUMBER_CHECKS ? Math.floor(Date.now() / 60_000) % rows.length : 0;
    const chosen = Array.from({ length: Math.min(STUCK_NUMBER_CHECKS, rows.length) }, (_, index) => rows[(start + index) % rows.length]);
    const core = await loadNfceCore();
    for (const row of chosen) {
      if (row.property_id !== property || row.status !== "rejected" || row.number_released_at !== null || NUMBER_TAKEN_CODES.has(row.rejection_code ?? "")) continue;
      await resolveByQuery(db, property, core, certificate, nfceDocumentFromRow(row), unsealNfcePayload(row), actor, true).catch(() => null);
    }
  } catch { /* a emissão não depende disto */ }
}

export type NfceIssueInput = {
  accountId: string;
  /** CPF do consumidor, quando ele pediu CPF na nota. Campo antigo, ainda aceito; o novo é consumerDocument. */
  consumerCpf?: string | null;
  /** CPF (11 números) ou CNPJ (14 números) do cliente, com ou sem máscara. Opcional. */
  consumerDocument?: string | null;
  /** Nome do cliente para sair na nota (cabem 60 letras; o que passar é cortado). Opcional, e só vale junto com o documento. */
  consumerName?: string | null;
  /** E-mail (sai no <dest>) e telefone (só guardado) do cliente. Opcionais, e só valem junto com o documento. */
  consumerEmail?: string | null;
  consumerPhone?: string | null;
  /** Identificador do clique (uuid gerado na tela): o mesmo pedido repetido nunca gera duas notas. */
  requestId: string;
  actor: string;
  /**
   * true (é o que a rota usa) = sem CPF/CNPJ do consumidor a nota não sai, salvo com foreignGuest (decisão de
   * 02/12/2026: a nota sai com os dados do beneficiário).
   */
  requireConsumer?: boolean;
  /** Switch "Só passaporte" da confirmação: só com ele a nota pode sair sem identificação. */
  foreignGuest?: boolean;
  /** O que a pessoa viu na conferência; se a conta mudou desde então, nada é enviado. */
  expectedAccountVersion?: number;
  expectedItemsHash?: string;
  /** Valor da nota que a pessoa viu na confirmação (prévia). Se o valor de agora for outro, nada é enviado. */
  expectedAmountCents?: number;
  /**
   * true (é o que a rota usa) = sem expectedAmountCents E expectedItemsHash não há emissão: a resposta é
   * AMOUNT_CHANGED com o valor de agora, para a tela mostrar e pedir a confirmação.
   */
  requireConfirmation?: boolean;
  /** "manual" = accountId é a cobrança de um consumo lançado à mão na reserva. Padrão: conta do aplicativo. */
  source?: "account" | "manual";
  /**
   * d) Forma de pagamento escolhida na confirmação, quando a conta não tem forma registrada (e sempre no consumo
   * lançado à mão). Fica gravada só na nota; a conta do aplicativo não é alterada. Com forma registrada, é ignorada.
   */
  paymentMethod?: string | null;
};

/** Frase de quando a nota de consumo ia sair sem identificação e sem o switch "Só passaporte". */
export const GUEST_CONSUMER_NAME_REQUIRED = "Informe o nome de quem recebe a nota. Nada foi emitido.";
export const GUEST_CONSUMER_REQUIRED = "A nota sai com os dados do hóspede: informe o CPF dele ou o CPF/CNPJ de quem paga. Hóspede estrangeiro só com passaporte: ligue \"Só passaporte\". Nada foi emitido.";

/**
 * Emite a nota de consumo de uma conta. Devolve a situação final da nota (emitida, recusada ou aguardando
 * confirmação); lança NfceError quando nada chega a ser enviado.
 */
export async function issueNfce(input: NfceIssueInput): Promise<NfceActionResult> {
  if (typeof input.accountId !== "string" || !UUID.test(input.accountId) || typeof input.requestId !== "string" || !UUID.test(input.requestId)
    || typeof input.actor !== "string" || !input.actor.trim() || input.actor.length > 120
    || (input.expectedAccountVersion !== undefined && !Number.isSafeInteger(input.expectedAccountVersion))
    || (input.expectedAmountCents !== undefined && (!Number.isSafeInteger(input.expectedAmountCents) || input.expectedAmountCents < 1))
    || (input.expectedItemsHash !== undefined && !/^[0-9a-f]{64}$/.test(input.expectedItemsHash))
    || (input.source !== undefined && input.source !== "account" && input.source !== "manual")
    || (input.paymentMethod !== undefined && input.paymentMethod !== null && typeof input.paymentMethod !== "string")
    // Produto digitado na hora de emitir não é aceito: a nota sai só com o que está registrado.
    || (input as { manualItems?: unknown }).manualItems !== undefined) throw new NfceError("INVALID_INPUT");
  const accountId = input.accountId.toLowerCase();
  const requestId = input.requestId.toLowerCase();
  // CPF ou CNPJ e nome do cliente: tudo opcional. Documento com dígito errado ou nome fora do tamanho param aqui.
  const consumer = parseNfceConsumer({ consumerDocument: input.consumerDocument, consumerCpf: input.consumerCpf, consumerName: input.consumerName,
    consumerEmail: input.consumerEmail, consumerPhone: input.consumerPhone });

  // Camada 1: chave ligada, configuração completa, cifra e certificado. Sem qualquer um deles, nada é transmitido.
  if (!nfceIssuanceEnabled()) throw new NfceError("ISSUANCE_DISABLED");
  const configurationRead = readNfceConfiguration();
  if (!configurationRead.ok) throw new NfceError("CONFIGURATION_MISSING", { text: configurationRead.problems[0] });
  const configuration = configurationRead.configuration;
  requireSealingKey();
  const { db, property } = await context();

  // Camada 3: o mesmo pedido de novo devolve a nota que ele já criou, sem reler a conta e sem enviar.
  const { data: priorData, error: priorError } = await db.from("nfce_documents").select(NFCE_DOCUMENT_COLUMNS)
    .eq("property_id", property).eq("request_id", requestId).maybeSingle();
  if (priorError) throw new NfceError("FISCAL_UNAVAILABLE");
  if (priorData) {
    const prior = nfceDocumentFromRow(priorData as unknown as NfceDocumentRow);
    if (prior.accountId !== accountId || prior.environment !== configuration.environment) throw new NfceError("REQUEST_REUSED");
    return outcomeOf(prior);
  }

  // Camada 2: conta relida ao vivo, com todos os bloqueios.
  const { preview, recheck } = await computePreview(accountId, { source: input.source ?? "account",
    paymentMethod: input.paymentMethod ?? null });
  if (!preview.canIssue) {
    const blocks = [...preview.blocks, ...preview.items.flatMap(item => item.blocks)];
    const code = blocks[0]?.code === "ALREADY_ISSUED" ? "ALREADY_ISSUED" : blocks[0]?.code === "IN_PROGRESS" ? "IN_PROGRESS"
      : blocks[0]?.code === "MANUAL_ITEMS_REQUIRED" ? "MANUAL_ITEMS_REQUIRED" : "ISSUE_BLOCKED";
    throw new NfceError(code, { text: blocks[0]?.message, blocks, ...(preview.existing ? { document: preview.existing } : {}) });
  }
  // d) Conta sem forma de pagamento registrada: sem a forma escolhida na confirmação, nada é enviado.
  if (preview.paymentChoice && !preview.paymentChoice.chosen) throw new NfceError("PAYMENT_METHOD_REQUIRED");
  // O valor que a pessoa confirmou tem de ser o valor de agora. Diferente (ou não informado, quando exigido): nada é
  // enviado e a resposta leva o valor novo e o que identifica a prévia nova, para a tela confirmar de novo.
  const confirmation = { amountCents: preview.amountCents, itemsHash: preview.itemsHash, accountVersion: preview.accountVersion };
  if (input.requireConfirmation && (input.expectedAmountCents === undefined || input.expectedItemsHash === undefined))
    throw new NfceError("AMOUNT_CHANGED", { confirmation, text: `Confirme o valor da nota (${formatBrl(preview.amountCents)}) antes de emitir.` });
  if (input.expectedAmountCents !== undefined && input.expectedAmountCents !== preview.amountCents)
    throw new NfceError("AMOUNT_CHANGED", { confirmation, text: `O valor da nota mudou para ${formatBrl(preview.amountCents)}. Confira e confirme de novo.` });
  if ((input.expectedAccountVersion !== undefined && input.expectedAccountVersion !== preview.accountVersion)
    || (input.expectedItemsHash !== undefined && input.expectedItemsHash !== preview.itemsHash)) throw new NfceError("ACCOUNT_CHANGED", { confirmation });
  if (preview.environment !== configuration.environment || !preview.reservationExternalId || !preview.reservationReference) throw new NfceError("ISSUE_BLOCKED");
  // Decisão de 02/12/2026: a nota sai com os dados do beneficiário (o titular). Nota sem identificação só quando a
  // Stays não tem o CPF dele; sem conseguir ler a Stays agora, a emissão segue (a tela já abriu com o titular).
  // Decisão de 02/12/2026: a nota sai com os dados do beneficiário e não sai sem identificação, salvo hóspede
  // estrangeiro só com passaporte (switch da confirmação, até a contabilidade decidir; 03/12/2026).
  if (!consumer && input.requireConsumer && !input.foreignGuest) throw new NfceError("CONSUMER_INVALID", { text: GUEST_CONSUMER_REQUIRED });
  // Pedido de 03/12/2026: nome e CPF/CNPJ obrigatórios na confirmação (telefone e e-mail, opcionais).
  if (consumer && !consumer.name && input.requireConsumer) throw new NfceError("CONSUMER_INVALID", { text: GUEST_CONSUMER_NAME_REQUIRED });
  if (configuration.environment === "production") await requireAcceptedTestNote(configuration.qr.version);

  const items = sealedNfceItems(preview.items, preview.serviceFeeMode, preview.serviceFeeCents);
  const payment = nfcePayment(preview.payment.method);
  const payments = nfcePaymentInputs(payment, preview.amountCents);
  const identity: NfceSealIdentity = { property_id: property, environment: configuration.environment, account_id: accountId, request_id: requestId };
  const payload: NfceSealedPayload = {
    version: 1, consumer: sealedNfceConsumer(consumer),
    account: { id: accountId, version: preview.accountVersion, paidAt: preview.paidAt, paymentMethod: preview.payment.method,
      paidCents: preview.paidCents, suiteLabel: preview.suiteLabel },
    items, payments,
  };
  const certificate = certificateOrThrow();
  try {
    // Número preso de nota recusada: tenta devolver à fila antes de gastar um número novo.
    await releaseStuckNumbers(db, property, configuration.environment, configuration.series, certificate, input.actor.trim());
    // Trava do CNPJ. A SEFAZ pode não aceitar nota de consumo em nome de empresa, e cada recusa transmitida conta
    // para o limite do número (3 recusas param TODAS as notas de consumo até alguém decidir). Enquanto o número que
    // esta nota usaria já carrega alguma recusa, nota com CNPJ não é enviada: assim o CNPJ soma no máximo uma
    // recusa por número e, sozinho, nunca para a série. Nota sem CNPJ segue exatamente como sempre.
    if (consumer?.kind === "cnpj") {
      const queued = await readQueuedNumber(db, property, configuration.environment, configuration.series).catch(() => { throw new NfceError("FISCAL_UNAVAILABLE"); });
      if (queued && queued.counted.length > 0 && queued.counted.length < queued.limit) throw new NfceError("ISSUE_BLOCKED", { text: NFCE_CNPJ_HOLD_MESSAGE });
    }
    // Camada 4a: reserva do número. A linha nasce "submitting", ainda sem nada transmitido.
    const snapshot: NfceReserveSnapshot = {
      account_id: accountId, reservation_external_id: preview.reservationExternalId, reservation_reference: preview.reservationReference,
      amount_cents: preview.amountCents, service_fee_cents: preview.serviceFeeCents, service_fee_mode: preview.serviceFeeMode,
      item_count: preview.items.length, items_hash: preview.itemsHash, account_version: preview.accountVersion,
      consumer_identified: consumer !== null, sealed_payload: sealNfcePayload(payload, identity),
    };
    let reserved: NfceDocumentSummary;
    try {
      reserved = nfceDocumentFromRow(await rpcDocument(db, "reserve_nfce_document", { target_property: property,
        target_environment: configuration.environment, target_series: configuration.series, request_key: requestId, snapshot, actor_name: input.actor.trim() }));
    } catch (error) {
      const code = dbCode(error);
      if (code === "NFCE_ACCOUNT_BUSY") {
        // Outro pedido chegou primeiro para a mesma conta: esta chamada não envia nada.
        const current = await listNfceDocuments({ environment: configuration.environment, accountId, statuses: ["issued", "submitting", "unknown"], pageSize: 5 });
        const live = current.documents[0];
        throw new NfceError(live?.status === "issued" ? "ALREADY_ISSUED" : "IN_PROGRESS", live ? { document: live } : {});
      }
      if (code.startsWith("NFCE_NUMBER_REVIEW")) {
        const reviewed = code.split(":")[1];
        throw new NfceError("NUMBER_REVIEW", { text: `${reviewed ? `O número ${reviewed}` : "Um número"} desta série foi recusado ${NUMBER_REVIEW_LIMIT} vezes pela SEFAZ. `
          + "Nada foi enviado. Confira o motivo das recusas antes de continuar e, em Fiscal > Situação, escolha tentar de novo com o mesmo número ou pular o número." });
      }
      throw new NfceError(code === "NFCE_REQUEST_REUSED" ? "REQUEST_REUSED" : "FISCAL_UNAVAILABLE");
    }
    // A mesma chave de pedido pode ter devolvido uma nota que outro clique já levou adiante.
    if (reserved.status !== "submitting" || reserved.revision !== 1 || reserved.transmissionStartedAt) return outcomeOf(reserved);

    const rejectUnsent = (code: string, message: string) =>
      transition(db, property, reserved, "rejected", { rejection_code: code, rejection_message: message }, input.actor).then(nfceDocumentFromRow).catch(() => null);

    // Montagem e assinatura, com o número reservado. Falha aqui devolve o número e não envia nada.
    let core: NfceCore; let signedXml: string; let accessKey: string;
    const issuedAt = new Date();
    try {
      core = await loadNfceCore();
      const built = core.buildNfceXml({ environment: configuration.environment, emitter: configuration.emitter, series: reserved.series,
        number: reserved.number, issuedAt, items: nfceItemInputs(items), payments, consumerCpf: consumer?.kind === "cpf" ? consumer.document : null,
        // Só quando existem: nota sem documento, ou só com CPF, é montada exatamente como sempre foi.
        ...(consumer?.kind === "cnpj" ? { consumerDocument: consumer.document } : {}), ...(consumer?.name ? { consumerName: consumer.name } : {}),
        ...(consumer?.email && consumer.email.length <= 60 ? { consumerEmail: consumer.email } : {}),
        qr: configuration.qr, urlChave: configuration.urlChave, softwareVersion: SOFTWARE_VERSION,
        ...(serviceFeeNote(preview) ? { additionalInfo: serviceFeeNote(preview)! } : {}) });
      accessKey = built.accessKey;
      signedXml = supplemented(core, core.signNfceXml(built.xml, certificate), accessKey, configuration.environment, configuration);
      if (!/^\d{44}$/.test(accessKey) || !signedXml.includes(`NFe${accessKey}`) || !/<Signature[\s>]/.test(signedXml)) throw new Error("NFCE_XML_INVALID");
    } catch {
      await rejectUnsent("NOT_SENT", "A nota não pôde ser preparada. Nada foi enviado.");
      throw new NfceError("PREPARATION_FAILED");
    }

    // Camada 2 de novo, no instante de enviar: a conta tem de estar igual à que foi conferida.
    const rechecked = await recheck();
    if (rechecked !== "same") {
      await rejectUnsent("ACCOUNT_CHANGED", "A conta mudou enquanto a nota era preparada. Nada foi enviado.");
      throw new NfceError(rechecked === "unavailable" ? "SOURCE_UNAVAILABLE" : "ACCOUNT_CHANGED");
    }

    // Camada 4b: XML assinado gravado ANTES do envio. Só quem vence esta troca de revisão transmite.
    payload.issuedAt = issuedAt.toISOString();
    payload.signedXml = signedXml;
    let claimed: NfceDocumentSummary;
    try {
      claimed = nfceDocumentFromRow(await transition(db, property, reserved, "submitting",
        { access_key: accessKey, sealed_payload: sealNfcePayload(payload, identity), transmission_started: true }, input.actor));
    } catch (error) {
      if (dbCode(error) === "NFCE_CHANGED") {
        const { data } = await db.from("nfce_documents").select(NFCE_DOCUMENT_COLUMNS).eq("property_id", property).eq("id", reserved.id).maybeSingle();
        if (data) return outcomeOf(nfceDocumentFromRow(data as unknown as NfceDocumentRow));
      }
      throw new NfceError("FISCAL_UNAVAILABLE");
    }

    // Envio único. Qualquer falha a partir daqui é tratada como "pode ter chegado": nunca reenviar.
    let result: NfceAuthorizationResult;
    try { result = await core.authorizeNfce(signedXml, certificate, configuration.environment, { lotId: String(Date.now()) }); }
    catch (error) {
      // O núcleo só lança ANTES de qualquer byte sair (conferência local do XML, da chave ou do certificado).
      result = { outcome: "unknown", reason: "network", statusCode: null, message: null, responseXml: null,
        ...(error instanceof Error && error.name === "NfceNotTransmittedError" ? { notSent: true } : {}) };
    }

    try {
      // Certeza de que nada saiu (conexão que nem abriu, certificado da SEFAZ não reconhecido, conferência local):
      // a nota é encerrada como "não enviada" e o número volta para a fila. Na dúvida, segue como "sem resposta".
      if (result.outcome === "unknown" && result.notSent === true) {
        const closed = await transition(db, property, claimed, "rejected",
          { rejection_code: NOT_SENT_CODE, rejection_message: NOT_SENT_MESSAGE, release_number: true }, input.actor).then(nfceDocumentFromRow).catch(() => null);
        if (closed) return outcomeOf(closed);
      }
      if (result.outcome === "authorized" && result.accessKey === accessKey && /^\d{15}$/.test(result.protocol) && result.nfeProcXml.includes(accessKey)) {
        payload.authorizationResponseXml = result.responseXml;
        payload.nfeProcXml = result.nfeProcXml;
        let issued: NfceDocumentSummary;
        try {
          issued = nfceDocumentFromRow(await transition(db, property, claimed, "issued",
            { protocol: result.protocol, issued_at: isoInstant(result.receivedAt), sealed_payload: sealNfcePayload(payload, identity) }, input.actor));
        } catch {
          // Autorizada na SEFAZ, mas a gravação falhou: a linha continua "enviando" e a consulta de protocolo conclui.
          throw new NfceError("NFCE_UNCERTAIN", { document: claimed });
        }
        return outcomeOf(issued);
      }
      if (result.outcome === "rejected") {
        payload.authorizationResponseXml = result.responseXml;
        let rejected: NfceDocumentSummary;
        try {
          rejected = nfceDocumentFromRow(await transition(db, property, claimed, "rejected", { rejection_code: shortCode(result.statusCode, "REJECTED"),
            rejection_message: shortMessage(result.message, "A SEFAZ recusou a nota sem informar o motivo."), sealed_payload: sealNfcePayload(payload, identity) }, input.actor));
        } catch {
          throw new NfceError("NFCE_UNCERTAIN", { document: claimed });
        }
        // A SEFAZ já respondeu: se a consulta confirmar que a nota não consta, o número volta a ficar livre
        // (menos quando a recusa foi "número já usado": aí o número está ocupado na SEFAZ e fica preso aqui).
        rejected = await resolveByQuery(db, property, core, certificate, rejected, payload, input.actor, true).catch(() => rejected);
        return outcomeOf(rejected);
      }
      // Sem resposta conclusiva (ou resposta que não bate com a nota enviada).
      const uncertain: Extract<NfceAuthorizationResult, { outcome: "unknown" }> = result.outcome === "unknown" ? result
        : { outcome: "unknown", reason: "invalid_response", statusCode: null, message: null, responseXml: null };
      payload.authorizationResponseXml = uncertain.responseXml;
      let unknown = await transition(db, property, claimed, "unknown", { sealed_payload: sealNfcePayload(payload, identity) }, input.actor)
        .then(nfceDocumentFromRow).catch(() => claimed);
      // "Já existe" é resposta da própria SEFAZ: a consulta pode concluir na hora. Sem resposta, só a consulta manual.
      if (uncertain.reason === "duplicate" && unknown.status === "unknown")
        unknown = await resolveByQuery(db, property, core, certificate, unknown, payload, input.actor, true, shortCode(uncertain.statusCode, "204")).catch(() => unknown);
      return outcomeOf(unknown);
    } finally {
      clearReservationMapResponseCache();
    }
  } finally {
    certificate.pfx.fill(0);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Consulta e cancelamento
// ---------------------------------------------------------------------------------------------------------------

async function loadDocument(id: string) {
  if (typeof id !== "string" || !UUID.test(id)) throw new NfceError("NFCE_NOT_FOUND");
  let loaded: Awaited<ReturnType<typeof getNfceDocumentPayload>>;
  try { loaded = await getNfceDocumentPayload(id); }
  catch (error) { throw new NfceError(error instanceof Error && error.message === "FISCAL_KEY_MISSING" ? "FISCAL_KEY_MISSING" : "FISCAL_UNAVAILABLE"); }
  if (!loaded) throw new NfceError("NFCE_NOT_FOUND");
  return loaded;
}

/**
 * "Consultar resultado": pergunta à SEFAZ pela chave e atualiza a nota. Nunca envia nem reenvia nada.
 * Também encerra uma reserva de número que nunca chegou a ser transmitida.
 */
export async function queryNfce(id: string, actor: string): Promise<NfceActionResult> {
  const { document, payload } = await loadDocument(id);
  // Cancelada com o documento de guarda do cancelamento em mãos: nada a conferir. Sem ele, a consulta tenta completar.
  if (document.status === "cancelled" && (payload.cancellation?.procEventoXml || !document.accessKey)) return outcomeOf(document);
  if (document.status === "rejected" && (document.numberReleased || !document.transmissionStartedAt)) return outcomeOf(document);
  // Recusa por causa do próprio número: o número nunca é liberado, então não há o que conferir na SEFAZ.
  if (document.status === "rejected" && NUMBER_TAKEN_CODES.has(document.rejectionCode ?? "")) return outcomeOf(document);
  // Com a chave desligada nada fala com a SEFAZ nem muda a nota, nem mesmo uma consulta.
  if (!nfceIssuanceEnabled()) throw new NfceError("ISSUANCE_DISABLED", { document,
    text: "A emissão de notas de consumo está desligada no servidor. Nenhuma consulta foi feita e a nota não foi alterada." });
  // A consulta usa SEMPRE o ambiente gravado na nota (document.environment), mesmo que o servidor esteja em outro.
  const { db, property } = await context();
  if (!document.transmissionStartedAt) {
    // Reservou o número e parou antes de enviar (queda no meio). Nada chegou à SEFAZ.
    if (Date.now() - Date.parse(document.createdAt) < ORPHAN_MS) throw new NfceError("NFCE_PREPARING", { document });
    try {
      const closed = nfceDocumentFromRow(await transition(db, property, document, "rejected",
        { rejection_code: "NOT_SENT", rejection_message: "A nota não chegou a ser enviada para a SEFAZ. A conta pode ter a nota emitida de novo." }, actor));
      clearReservationMapResponseCache();
      return outcomeOf(closed);
    } catch (error) { throw new NfceError(dbCode(error) === "NFCE_CHANGED" ? "NFCE_CHANGED" : "FISCAL_UNAVAILABLE", { document }); }
  }
  requireSealingKey();
  const certificate = certificateOrThrow();
  try {
    const core = await loadNfceCore();
    const resolved = await resolveByQuery(db, property, core, certificate, document, payload, actor, document.status === "rejected");
    if (document.status === "cancelled") {
      const completed = resolved.revision !== document.revision;
      return { ...outcomeOf(resolved), message: completed ? `Nota nº ${resolved.number} cancelada. O arquivo do cancelamento foi guardado.`
        : `Nota nº ${resolved.number} cancelada. A SEFAZ ainda não devolveu o arquivo do cancelamento; consulte de novo mais tarde.` };
    }
    return outcomeOf(resolved);
  } finally {
    certificate.pfx.fill(0);
    clearReservationMapResponseCache();
  }
}

/** Cancela uma nota emitida (evento de cancelamento na SEFAZ). O motivo tem de 15 a 255 caracteres. */
export async function cancelNfce(id: string, reasonInput: string, actor: string): Promise<NfceActionResult> {
  const reason = typeof reasonInput === "string" ? reasonInput.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
  if (reason.length < 15 || reason.length > 255) throw new NfceError("CANCEL_REASON_INVALID");
  // As mesmas camadas da emissão: chave ligada, configuração completa e o MESMO ambiente da nota. O cancelamento
  // vai para o ambiente gravado na nota; com o servidor em outro ambiente (ou sem ambiente), nada é enviado.
  if (!nfceIssuanceEnabled()) throw new NfceError("ISSUANCE_DISABLED");
  const configurationRead = readNfceConfiguration();
  const { document, payload } = await loadDocument(id);
  if (document.status === "cancelled") return outcomeOf(document);
  if (!configurationRead.ok) throw new NfceError("CONFIGURATION_MISSING", { document, text: configurationRead.problems[0] });
  if (configurationRead.configuration.environment !== document.environment) {
    const name = (environment: NfceEnvironment) => environment === "production" ? "produção" : "teste";
    throw new NfceError("ENVIRONMENT_MISMATCH", { document, text: `Esta nota foi emitida no ambiente de ${name(document.environment)}, mas o servidor está configurado para o ambiente de ${name(configurationRead.configuration.environment)}. `
      + "O cancelamento só é feito com o servidor no mesmo ambiente da nota. Nada foi enviado." });
  }
  if (document.status !== "issued" || !document.accessKey || !document.protocol) throw new NfceError("NOT_ISSUED", { document });
  requireSealingKey();
  const { db, property } = await context();
  const identity = identityOf(property, document);
  const certificate = certificateOrThrow();
  try {
    const core = await loadNfceCore();
    let signedEvent: string;
    try {
      const event = core.buildCancelEvent({ environment: document.environment, cnpj: certificate.cnpj, accessKey: document.accessKey,
        protocol: document.protocol, reason, occurredAt: new Date() });
      // Assinado aqui para o que fica gravado ser exatamente o que vai para a SEFAZ.
      signedEvent = core.signCancelEvent(event.xml, certificate);
      if (!/<Signature[\s>]/.test(signedEvent) || !signedEvent.includes(document.accessKey)) throw new Error("NFCE_EVENT_INVALID");
    } catch { throw new NfceError("PREPARATION_FAILED", { document }); }
    // O pedido de cancelamento (evento assinado) é gravado ANTES do envio; só quem vence a troca de revisão envia.
    payload.cancellation = { reason, eventXml: signedEvent };
    let claimed: NfceDocumentSummary;
    try { claimed = nfceDocumentFromRow(await transition(db, property, document, "issued", { sealed_payload: sealNfcePayload(payload, identity) }, actor)); }
    catch (error) { throw new NfceError(dbCode(error) === "NFCE_CHANGED" ? "NFCE_CHANGED" : "FISCAL_UNAVAILABLE", { document }); }

    let result: Awaited<ReturnType<NfceCore["sendCancelEvent"]>>;
    try { result = await core.sendCancelEvent(signedEvent, certificate, document.environment); }
    catch { result = { outcome: "unknown", reason: "network", statusCode: null, message: null, responseXml: null }; }
    payload.cancellation = { ...payload.cancellation, responseXml: result.responseXml };
    // Só grava "cancelada" com o protocolo e o documento de guarda do evento em mãos. Sem eles (a SEFAZ respondeu
    // que este evento já estava registrado, de um envio anterior que ficou sem resposta), quem conclui é a consulta.
    if (result.outcome === "cancelled" && result.procEventoXml && result.protocol && /^\d{15}$/.test(result.protocol)) {
      payload.cancellation = { ...payload.cancellation, procEventoXml: result.procEventoXml, protocol: result.protocol, registeredAt: result.registeredAt };
      try {
        return outcomeOf(nfceDocumentFromRow(await transition(db, property, claimed, "cancelled", {
          cancelled_at: isoInstant(result.registeredAt), cancellation_reason: reason,
          ...(result.protocol && /^\d{15}$/.test(result.protocol) ? { cancellation_protocol: result.protocol } : {}),
          sealed_payload: sealNfcePayload(payload, identity) }, actor)));
      } catch {
        // Cancelada na SEFAZ, mas a gravação falhou: a consulta de protocolo registra o cancelamento depois.
        throw new NfceError("CANCEL_UNCERTAIN", { document: claimed });
      }
    }
    // Recusado ou sem resposta: a nota continua emitida. A resposta fica guardada para conferência.
    const kept = await transition(db, property, claimed, "issued", { sealed_payload: sealNfcePayload(payload, identity) }, actor)
      .then(nfceDocumentFromRow).catch(() => claimed);
    if (result.outcome === "rejected") {
      const code = /^\d+$/.test(result.statusCode) ? ` (código ${result.statusCode})` : "";
      throw new NfceError("CANCEL_REJECTED", { document: kept,
        text: `A SEFAZ não aceitou o cancelamento. Motivo: ${shortMessage(result.message, "não informado")}${code}. A nota continua emitida.` });
    }
    // Sem resposta (ou "já estava registrado"): pergunta à SEFAZ na hora. Se ela já mostra a nota cancelada, o
    // cancelamento fica gravado com protocolo, data e documento de guarda. Senão, a nota continua emitida aqui e a
    // pessoa confere depois por "Consultar resultado" (nunca por um novo pedido de cancelamento às cegas).
    const resolved = await resolveByQuery(db, property, core, certificate, kept, payload, actor, true).catch(() => null);
    if (resolved?.status === "cancelled") return outcomeOf(resolved);
    throw new NfceError("CANCEL_UNCERTAIN", { document: resolved ?? kept });
  } finally {
    certificate.pfx.fill(0);
    clearReservationMapResponseCache();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Número recusado várias vezes: a série para e uma pessoa decide
// ---------------------------------------------------------------------------------------------------------------

export type NfceNumberReview = {
  environment: NfceEnvironment;
  series: number;
  number: number;
  /** Recusas transmitidas deste número (as que contam para o limite). */
  attempts: number;
  /** As recusas, da mais recente para a mais antiga, para a pessoa conferir o motivo. */
  rejections: { code: string | null; message: string | null; at: string }[];
};

type QueuedNumberRow = { number: number | string; number_released_at: string | null; transmission_started_at: string | null; rejection_code: string | null; rejection_message: string | null; updated_at: string };
/**
 * O próximo número que a reserva vai reaproveitar (o menor já devolvido à fila), com as recusas dele que contam para
 * o limite (transmitidas, da mais recente para a mais antiga) e o limite de agora (3 mais as tentativas já liberadas).
 * É a mesma conta que gestao.reserve_nfce_document faz. null = não há número na fila. Lança quando a leitura falha.
 */
async function readQueuedNumber(db: Db, property: string, environment: NfceEnvironment, series: number): Promise<{ number: number; counted: QueuedNumberRow[]; limit: number } | null> {
  const [numbering, documents] = await Promise.all([
    db.from("nfce_numbering").select("retired_numbers,retry_grants").eq("property_id", property).eq("environment", environment).eq("series", series).maybeSingle(),
    db.from("nfce_documents").select("number,status,number_released_at,transmission_started_at,rejection_code,rejection_message,updated_at", { count: "exact" })
      .eq("property_id", property).eq("environment", environment).eq("series", series).eq("status", "rejected").order("updated_at", { ascending: false }).limit(1000),
  ]);
  if (numbering.error || documents.error || !Array.isArray(documents.data) || documents.count !== documents.data.length) throw new Error("FISCAL_UNAVAILABLE");
  if (!numbering.data) return null;
  const retired = new Set((Array.isArray(numbering.data.retired_numbers) ? numbering.data.retired_numbers : []).map(Number));
  const grants = (numbering.data.retry_grants && typeof numbering.data.retry_grants === "object" ? numbering.data.retry_grants : {}) as Record<string, unknown>;
  const rows = documents.data as unknown as QueuedNumberRow[];
  // Número com alguma recusa ainda presa não está na fila; o menor número livre é o que a reserva vai tentar.
  const held = new Set(rows.filter(row => row.number_released_at === null).map(row => Number(row.number)));
  const free = [...new Set(rows.filter(row => row.number_released_at !== null).map(row => Number(row.number)))]
    .filter(number => !held.has(number) && !retired.has(number)).sort((a, b) => a - b);
  const number = free[0];
  if (number === undefined) return null;
  // O mesmo número pode estar com nota viva (enviando, sem resposta ou emitida): aí não está na fila.
  const live = await db.from("nfce_documents").select("id", { count: "exact", head: true }).eq("property_id", property).eq("environment", environment)
    .eq("series", series).eq("number", number).is("number_released_at", null);
  if (live.error || typeof live.count !== "number") throw new Error("FISCAL_UNAVAILABLE");
  if (live.count > 0) return null;
  const counted = rows.filter(row => Number(row.number) === number && row.number_released_at !== null && row.transmission_started_at !== null && row.rejection_code !== NOT_SENT_CODE);
  const granted = Number(grants[String(number)]);
  return { number, counted, limit: NUMBER_REVIEW_LIMIT + (Number.isSafeInteger(granted) && granted > 0 ? granted : 0) };
}

/**
 * O número que está parando a série configurada (recusado 3 vezes depois de transmitido), se houver. É a mesma
 * conta que gestao.reserve_nfce_document faz; aqui só para a tela de Situação mostrar e pedir a decisão.
 * available=false = não foi possível conferir agora (nunca vira "nenhum número em revisão").
 */
export async function getNfceNumberReview(): Promise<{ available: boolean; review: NfceNumberReview | null }> {
  const environment = nfceIssuanceEnvironment();
  if (!environment) return { available: true, review: null };
  const seriesText = process.env[FISCAL_ENV.nfceSeries]?.trim() || String(NFCE_DEFAULTS.series);
  if (!/^\d{1,3}$/.test(seriesText)) return { available: true, review: null };
  const series = Number(seriesText);
  try {
    const { db, property } = await context();
    const queued = await readQueuedNumber(db, property, environment, series);
    if (!queued || queued.counted.length < queued.limit) return { available: true, review: null };
    return { available: true, review: { environment, series, number: queued.number, attempts: queued.counted.length,
      rejections: queued.counted.slice(0, 6).map(row => ({ code: row.rejection_code, message: row.rejection_message, at: row.updated_at })) } };
  } catch {
    return { available: false, review: null };
  }
}

/**
 * Decisão de pessoa sobre o número que parou a série: "retry" libera mais 3 tentativas com o mesmo número; "retire"
 * pula o número (ele fica sem nota: quebra de sequência a regularizar com a contabilidade). O banco confere de novo
 * se o número está mesmo em revisão; a decisão vale para o ambiente e a série configurados agora.
 */
export async function reviewNfceNumber(input: { number: number; decision: "retry" | "retire"; actor: string }): Promise<{ decision: "retry" | "retire"; number: number; message: string }> {
  if (!Number.isSafeInteger(input.number) || input.number < 1 || input.number > 999999999 || (input.decision !== "retry" && input.decision !== "retire")
    || typeof input.actor !== "string" || !input.actor.trim() || input.actor.length > 120) throw new NfceError("INVALID_INPUT");
  if (!nfceIssuanceEnabled()) throw new NfceError("ISSUANCE_DISABLED");
  const environment = nfceIssuanceEnvironment();
  const seriesText = process.env[FISCAL_ENV.nfceSeries]?.trim() || String(NFCE_DEFAULTS.series);
  if (!environment || !/^\d{1,3}$/.test(seriesText)) throw new NfceError("CONFIGURATION_MISSING");
  const { db, property } = await context();
  const { error } = await db.rpc("review_nfce_number", { target_property: property, target_environment: environment, target_series: Number(seriesText),
    target_number: input.number, decision: input.decision, actor_name: input.actor.trim() });
  if (error) {
    const code = fiscalDbErrorCode(error);
    throw new NfceError(code === "NFCE_TRANSITION_INVALID" || code === "NFCE_NOT_FOUND" ? "NUMBER_REVIEW_CHANGED" : "FISCAL_UNAVAILABLE");
  }
  return { decision: input.decision, number: input.number, message: input.decision === "retry"
    ? `A próxima nota vai tentar de novo o número ${input.number}.`
    : `O número ${input.number} foi pulado e fica sem nota. Avise a contabilidade para regularizar esse número na SEFAZ.` };
}

// ---------------------------------------------------------------------------------------------------------------
// PDF, XML e situação do serviço
// ---------------------------------------------------------------------------------------------------------------

/** DANFE da nota de consumo, gerado na hora a partir do XML guardado cifrado. Nada é gravado em disco. */
export async function getNfcePdf(id: string): Promise<{ pdf: Uint8Array; filename: string; cancelled: boolean }> {
  const { document, payload } = await loadDocument(id);
  if ((document.status !== "issued" && document.status !== "cancelled") || !payload.nfeProcXml) throw new NfceError("NOT_ISSUED", { document });
  const core = await loadNfceCore();
  const cancelled = document.status === "cancelled";
  try {
    return { pdf: await core.renderDanfeNfcePdf(payload.nfeProcXml, { cancelled }), cancelled,
      filename: `nfce-${document.number}-serie-${document.series}${cancelled ? "-cancelada" : ""}.pdf` };
  } catch { throw new NfceError("DOCUMENT_UNAVAILABLE", { document }); }
}

/** XML de guarda da nota (nfeProc) ou, com kind "cancellation", o do evento de cancelamento. */
export async function getNfceXml(id: string, kind: "note" | "cancellation" = "note"): Promise<{ xml: string; filename: string }> {
  const { document, payload } = await loadDocument(id);
  if ((document.status !== "issued" && document.status !== "cancelled") || !payload.nfeProcXml || !document.accessKey) throw new NfceError("NOT_ISSUED", { document });
  if (kind === "cancellation") {
    if (document.status !== "cancelled" || !payload.cancellation?.procEventoXml) throw new NfceError("DOCUMENT_UNAVAILABLE", { document,
      ...(document.status === "cancelled" ? { text: "O arquivo do cancelamento desta nota ainda não está guardado. Use \"Consultar resultado\" na nota para buscá-lo na SEFAZ." } : {}) });
    return { xml: payload.cancellation.procEventoXml, filename: `nfce-${document.accessKey}-cancelamento.xml` };
  }
  return { xml: payload.nfeProcXml, filename: `nfce-${document.accessKey}.xml` };
}

let statusCache: { at: number; environment: NfceEnvironment; result: NfceServiceStatusResult } | null = null;
/** Só para teste. */
export function clearNfceServiceStatusCache() { statusCache = null; }

/**
 * Sonda do serviço da SEFAZ para a nota de consumo. Sem ambiente ou sem certificado responde "unconfigured" sem
 * chamar ninguém. O resultado vale por 2 minutos, para a tela não consultar a SEFAZ a cada abertura.
 */
export async function getNfceServiceStatus(): Promise<NfceServiceStatusResult> {
  const environment = nfceIssuanceEnvironment();
  const unconfigured = (target: NfceEnvironment): NfceServiceStatusResult =>
    ({ environment: target, state: "unconfigured", statusCode: null, message: null, checkedAt: new Date().toISOString() });
  if (!environment) return unconfigured(nfceReadEnvironment());
  if (statusCache && statusCache.environment === environment && Date.now() - statusCache.at < STATUS_CACHE_MS) return statusCache.result;
  let certificate: NfceCertificate;
  try { certificate = loadNfceCertificate(); } catch { return unconfigured(environment); }
  try {
    const core = await loadNfceCore();
    const result = await core.nfceServiceStatus(environment, certificate);
    statusCache = { at: Date.now(), environment, result };
    return result;
  } catch {
    return { environment, state: "unreachable", statusCode: null, message: null, checkedAt: new Date().toISOString() };
  } finally {
    certificate.pfx.fill(0);
  }
}
