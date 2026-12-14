/**
 * Contrato compartilhado das notas fiscais da área: hospedagem (NFS-e), consumo (NFC-e) e documentos recebidos
 * da SEFAZ (NF-e e CT-e). Só tipos, constantes e funções puras: sem I/O e sem "server-only", então serve tanto
 * para tela quanto para servidor. Os nomes em snake_case espelham, letra por letra, as colunas e os parâmetros
 * criados em supabase/gestao/04-gestao-notas-fiscais.sql.
 */
import { invoiceCheckoutPassed, type InvoiceState } from "./invoice";
import type { LodgingWaiverView } from "./lodging-waiver";

// ---------------------------------------------------------------------------------------------------------------
// Selos: os dois tipos de nota de uma reserva e o estado que a tela mostra
// ---------------------------------------------------------------------------------------------------------------

export type NoteKind = "lodging" | "consumption";
/**
 * included_in_lodging: só HISTÓRICO. O consumo já saiu dentro de uma nota de hospedagem ANTIGA (ver
 *   consumption-note-routing.ts). Consumo novo nunca fica neste estado: ele fica pendente até ter nota de consumo.
 * awaiting_payment: há consumo, mas a conta ainda não foi paga (a nota de consumo só sai depois do pagamento).
 * test: nota emitida no ambiente de teste (homologação). Nunca conta como emitida.
 */
export type NoteState = "issued" | "pending" | "not_applicable" | "processing" | "rejected" | "cancelled" | "unavailable"
  | "included_in_lodging" | "awaiting_payment" | "test";
export type NoteTone = "neutral" | "pending" | "success" | "danger";

export const NOTE_KINDS: readonly NoteKind[] = ["lodging", "consumption"];
export const NOTE_KIND_LABELS: Record<NoteKind, string> = { lodging: "Hospedagem", consumption: "Consumo" };
/** Nome completo, para título de cartão e de documento. */
export const NOTE_KIND_DOCUMENT_LABELS: Record<NoteKind, string> = {
  lodging: "Nota de hospedagem (NFS-e)",
  consumption: "Nota de consumo (NFC-e)",
};
export const NOTE_STATE_LABELS: Record<NoteState, string> = {
  issued: "Emitida",
  pending: "Pendente",
  not_applicable: "Não se aplica",
  processing: "Aguardando resposta",
  rejected: "Recusada",
  cancelled: "Cancelada",
  unavailable: "Indisponível",
  included_in_lodging: "Incluído na hospedagem (nota antiga)",
  awaiting_payment: "Aguardando pagamento da conta",
  test: "Teste",
};
export const NOTE_STATE_TONES: Record<NoteState, NoteTone> = {
  issued: "success",
  pending: "pending",
  not_applicable: "neutral",
  processing: "pending",
  rejected: "danger",
  cancelled: "danger",
  unavailable: "neutral",
  included_in_lodging: "neutral",
  awaiting_payment: "neutral",
  // Nota de teste nunca aparece em verde: não tem valor fiscal.
  test: "neutral",
};
/** Frase por extenso, para tooltip do mapa e leitor de tela. */
export const NOTE_STATE_DESCRIPTIONS: Record<NoteKind, Record<NoteState, string>> = {
  lodging: {
    issued: "Nota de hospedagem emitida",
    pending: "Nota de hospedagem ainda não emitida",
    not_applicable: "Esta reserva não tem nota de hospedagem a emitir",
    processing: "Nota de hospedagem enviada, aguardando resposta",
    rejected: "Nota de hospedagem recusada; precisa de correção",
    cancelled: "Nota de hospedagem cancelada",
    unavailable: "Não foi possível consultar a nota de hospedagem agora",
    included_in_lodging: "Incluído na nota de hospedagem",
    awaiting_payment: "A reserva ainda tem conta sem pagamento",
    test: "Nota de teste, sem valor fiscal",
  },
  consumption: {
    issued: "Nota de consumo emitida",
    pending: "Há consumo sem nota emitida",
    not_applicable: "Sem consumo para emitir nota",
    processing: "Nota de consumo enviada, aguardando resposta",
    rejected: "Nota de consumo recusada; precisa de correção",
    cancelled: "Nota de consumo cancelada",
    unavailable: "Não foi possível consultar a nota de consumo agora",
    included_in_lodging: "O consumo já saiu em uma nota de hospedagem antiga",
    awaiting_payment: "A conta de consumo ainda não foi paga; a nota sai depois do pagamento",
    test: "Nota de consumo de teste, sem valor fiscal",
  },
};
/** Texto curto do selo, por exemplo "Hospedagem: Emitida". */
export function noteIndicatorLabel(kind: NoteKind, state: NoteState): string {
  return `${NOTE_KIND_LABELS[kind]}: ${NOTE_STATE_LABELS[state]}`;
}

export type ReservationLodgingNote = {
  state: NoteState;
  /** Situação gravada da nota (rascunho, enviada, emitida...), quando existe. */
  status?: InvoiceState;
  /**
   * true quando a nota emitida ficou diferente do valor atual da reserva ("conferir diferença"). Só é preenchido
   * quando quem chama informa o valor esperado (options.expectedLodgingCents de listReservationNotes).
   */
  amountMismatch?: boolean;
  /** Valor que a nota deveria ter hoje, quando informado. */
  expectedAmountCents?: number;
  /**
   * Só nota "lodging_only": ela pode ser ANTIGA, com consumo dentro, pelo que está gravado nela (texto do serviço e
   * data do envio). false = nota nova, que vale só diárias + extras; os valores da regra antiga não servem para ela.
   */
  oldRule?: boolean;
  /** Frase curta que explica o estado, quando há (ex.: antes do check-out). */
  detail?: string;
  /** Número da NFS-e, quando emitida ou cancelada. */
  number?: string;
  amountCents?: number;
  /** id de gestao.reservation_invoices, para abrir PDF e ações. */
  invoiceId?: string;
  scope?: "total" | "lodging_only";
  /**
   * Marcação "Cortesia 100% (sem nota)" ativa (ver lodging-waiver.ts). Sem nota viva, o estado vem "not_applicable"
   * com detail = "Cortesia 100% (sem nota)"; com nota viva, a nota vence e a marcação só vem junto.
   */
  waiver?: LodgingWaiverView;
};
export type ReservationConsumptionNote = {
  state: NoteState;
  /** Contas de consumo da reserva que contam para a nota (com cobrança ativa ou com nota viva). */
  count: number;
  /** Contas com NFC-e emitida. */
  issuedCount: number;
  /** Contas que ainda pedem ação (pendente, rejeitada ou cancelada). */
  pendingCount: number;
  /** Soma das NFC-e emitidas; ausente quando não há nenhuma. */
  amountCents?: number;
  /**
   * Há nota de TESTE (homologação) emitida para alguma conta. Não muda o estado: teste nunca conta como emitida.
   * Com a nota de consumo ligada em produção vem sempre false (ver testNoteSignal).
   */
  hasTestNote: boolean;
  /** Contas cujo consumo já saiu dentro de uma nota de hospedagem ANTIGA (histórico). */
  includedInLodgingCount?: number;
  /** Contas com consumo ainda sem pagamento. */
  awaitingPaymentCount?: number;
  /** Frase curta que explica o estado, quando há (ex.: "Consumo lançado sem os produtos. Para emitir a nota de consumo, lance os produtos pelo aplicativo..."). */
  detail?: string;
};
export type ReservationNotesSummary = { lodging: ReservationLodgingNote; consumption: ReservationConsumptionNote };
/**
 * A marca "há nota de teste" que as telas de RESERVA recebem (lista, mapa, selos do topo e painel da reserva).
 * Com a nota de consumo ligada em produção ela nunca acende: nota de teste antiga não pode aparecer ao lado de uma
 * nota de verdade, como se a nota de verdade fosse de teste. As notas de teste continuam guardadas e aparecem só em
 * Fiscal > Notas emitidas > "Notas de teste", que lê as notas direto (listNfceDocuments) e não passa por aqui.
 * Fora de produção (nota de consumo em teste ou desligada) nada muda.
 */
export function testNoteSignal(hasTestNote: boolean, nfceProduction: boolean): boolean {
  return hasTestNote && !nfceProduction;
}
export type ReservationNotesResult = {
  /** true só quando as duas leituras (hospedagem e consumo) deram certo. */
  available: boolean;
  lodgingAvailable: boolean;
  consumptionAvailable: boolean;
  /** Ambiente das NFC-e consideradas nos selos: sempre produção (nota de teste só acende hasTestNote). */
  environment: NfceEnvironment;
  /** A nota de consumo está ligada em produção (regra de consumption-note-routing.ts). */
  nfceProduction: boolean;
  /** O servidor está configurado no ambiente de teste: o que for emitido agora é nota de teste. */
  testMode: boolean;
  /** Uma entrada para cada id pedido, sempre. */
  notes: Map<string, ReservationNotesSummary>;
};

/** Estado do selo de hospedagem a partir da linha de gestao.reservation_invoices (ausente = nunca preparada). */
export function lodgingNoteState(status: InvoiceState | null | undefined): NoteState {
  if (!status || status === "draft") return "pending";
  if (status === "submitting" || status === "unknown") return "processing";
  return status;
}

/** O que as telas sabem da estadia para não mostrar "Pendente" onde ainda não há nada a fazer. */
export type LodgingStayFacts = {
  checkOutDate: string;
  checkOutTime?: string | null;
  /** Reserva cancelada, bloqueio ou manutenção: não há nota de hospedagem a emitir. */
  cancelled?: boolean;
};
export const LODGING_BEFORE_CHECKOUT_DESCRIPTION = "A nota de hospedagem só pode ser emitida depois do check-out";
export const LODGING_CANCELLED_DESCRIPTION = "Reserva cancelada: não há nota de hospedagem a emitir";
/**
 * Estado de hospedagem que a tela mostra. "Pendente" só vale para reserva já encerrada: antes do check-out e em
 * reserva cancelada não há nada a emitir, então o selo fica neutro ("Não se aplica"), com a frase que explica.
 * Nota que já existe (enviada, emitida, recusada, cancelada) nunca é escondida.
 */
export function lodgingNoteStateForStay(state: NoteState, stay: LodgingStayFacts | null | undefined, now: Date = new Date()): { state: NoteState; detail?: string } {
  if (state !== "pending" || !stay) return { state };
  if (stay.cancelled) return { state: "not_applicable", detail: LODGING_CANCELLED_DESCRIPTION };
  if (!invoiceCheckoutPassed(stay.checkOutDate, stay.checkOutTime ?? null, now)) return { state: "not_applicable", detail: LODGING_BEFORE_CHECKOUT_DESCRIPTION };
  return { state };
}

// ---------------------------------------------------------------------------------------------------------------
// NFC-e (nota de consumo, uma por conta de consumo)
// ---------------------------------------------------------------------------------------------------------------

export type NfceEnvironment = "homologation" | "production";
export type NfceDocumentStatus = "submitting" | "unknown" | "rejected" | "issued" | "cancelled";
export type NfceServiceFeeMode = "excluded" | "voutro";
export type ConsumptionCategory = "minibar" | "pool_bar";

export const NFCE_ENVIRONMENT_LABELS: Record<NfceEnvironment, string> = {
  homologation: "Ambiente de teste (sem valor fiscal)",
  production: "Produção",
};
export const NFCE_STATUS_LABELS: Record<NfceDocumentStatus, string> = {
  submitting: "Enviando para a SEFAZ",
  unknown: "Aguardando confirmação da SEFAZ",
  rejected: "Recusada pela SEFAZ",
  issued: "Emitida",
  cancelled: "Cancelada",
};
/** Uma NFC-e nestes estados ocupa a conta: não se emite outra enquanto ela existir. */
export const NFCE_LIVE_STATUSES: readonly NfceDocumentStatus[] = ["submitting", "unknown", "issued"];

/**
 * Recusas ligadas ao NÚMERO, e não ao conteúdo: o número está ocupado ou inutilizado na SEFAZ e nunca é liberado
 * aqui (senão a próxima nota, de qualquer conta, pegaria o mesmo número e seria recusada de novo, para sempre).
 * 204 e 539 = já existe nota com este número; 205 = nota denegada; 206 = número inutilizado; 218 = nota já cancelada.
 */
export const NFCE_NUMBER_TAKEN_CODES: readonly string[] = ["204", "205", "206", "218", "539"];
/**
 * Nota recusada depois de enviada, com o número ainda preso, em que vale "conferir a recusa na SEFAZ" para o número
 * voltar a ficar livre. Recusa por causa do próprio número não tem o que liberar: a consulta nunca mudaria nada.
 */
export function nfceRejectionCheckPending(document: Pick<NfceDocumentSummary, "status" | "transmissionStartedAt" | "numberReleased" | "rejectionCode">): boolean {
  return document.status === "rejected" && !!document.transmissionStartedAt && !document.numberReleased
    && !NFCE_NUMBER_TAKEN_CODES.includes(document.rejectionCode ?? "");
}

/** Nota emitida em homologação é "test", nunca "issued". Sem o ambiente informado, vale como produção. */
export function nfceDocumentState(status: NfceDocumentStatus, environment?: NfceEnvironment | null): NoteState {
  if (status === "submitting" || status === "unknown") return "processing";
  if (status === "issued" && environment === "homologation") return "test";
  return status;
}

/**
 * Estado de UMA conta de consumo olhando só cobrança e notas. documents em qualquer ordem; devolve null quando a
 * conta não conta para a nota (sem cobrança ativa e sem nota viva). Nota de teste (homologação) é ignorada.
 * A regra completa (em qual nota o consumo sai, conta ainda sem pagamento) é consumptionAccountState, de
 * consumption-note-routing.ts: é ela que as leituras usam.
 */
export function consumptionAccountNoteState(
  hasActiveCharge: boolean,
  allDocuments: readonly (Pick<NfceDocumentSummary, "status" | "createdAt"> & { environment?: NfceEnvironment })[],
): NoteState | null {
  const documents = allDocuments.filter(document => document.environment !== "homologation");
  if (documents.some(document => document.status === "issued")) return "issued";
  if (documents.some(document => document.status === "submitting" || document.status === "unknown")) return "processing";
  if (!hasActiveCharge) return null;
  const latest = [...documents].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  if (!latest) return "pending";
  return latest.status === "rejected" ? "rejected" : "cancelled";
}

/** Estado do selo de consumo da reserva: o que mais pede atenção vence. Sem contas = "não se aplica". */
export function consumptionNoteState(accountStates: readonly NoteState[]): NoteState {
  for (const state of ["processing", "rejected", "pending", "cancelled", "awaiting_payment", "issued", "included_in_lodging"] as const) {
    if (accountStates.includes(state)) return state;
  }
  return "not_applicable";
}

/** Linha de gestao.nfce_documents sem o conteúdo cifrado. */
export type NfceDocumentRow = {
  id: string;
  property_id: string;
  environment: NfceEnvironment;
  series: number;
  number: number | string;
  access_key: string | null;
  account_id: string;
  reservation_external_id: string;
  reservation_reference: string;
  status: NfceDocumentStatus;
  revision: number;
  amount_cents: number | string;
  service_fee_cents: number | string;
  service_fee_mode: NfceServiceFeeMode;
  item_count: number;
  items_hash: string;
  account_version: number | string;
  consumer_identified: boolean;
  transmission_started_at: string | null;
  rejection_code: string | null;
  rejection_message: string | null;
  protocol: string | null;
  issued_at: string | null;
  cancelled_at: string | null;
  cancellation_protocol: string | null;
  cancellation_reason: string | null;
  number_released_at: string | null;
  actor: string;
  request_id: string;
  created_at: string;
  updated_at: string;
};
/** O que as funções reserve_nfce_document e transition_nfce_document devolvem. */
export type NfceDocumentRowWithPayload = NfceDocumentRow & { sealed_payload: string };
/** Colunas para select sem o conteúdo cifrado. */
export const NFCE_DOCUMENT_COLUMNS = "id,property_id,environment,series,number,access_key,account_id,reservation_external_id,"
  + "reservation_reference,status,revision,amount_cents,service_fee_cents,service_fee_mode,item_count,items_hash,"
  + "account_version,consumer_identified,transmission_started_at,rejection_code,rejection_message,protocol,issued_at,"
  + "cancelled_at,cancellation_protocol,cancellation_reason,number_released_at,actor,request_id,created_at,updated_at";

export type NfceDocumentSummary = {
  id: string;
  environment: NfceEnvironment;
  series: number;
  number: number;
  /** Chave de 44 dígitos; nula só enquanto nada foi transmitido. */
  accessKey: string | null;
  /** public.room_bills.id */
  accountId: string;
  reservationExternalId: string;
  reservationReference: string;
  status: NfceDocumentStatus;
  state: NoteState;
  revision: number;
  /** Valor da nota (vNF). */
  amountCents: number;
  /** Taxa de serviço da conta. Com "excluded" ela fica fora da nota; com "voutro" entra em vOutro. */
  serviceFeeCents: number;
  serviceFeeMode: NfceServiceFeeMode;
  itemCount: number;
  itemsHash: string;
  accountVersion: number;
  consumerIdentified: boolean;
  transmissionStartedAt: string | null;
  rejectionCode: string | null;
  rejectionMessage: string | null;
  protocol: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  cancellationProtocol: string | null;
  cancellationReason: string | null;
  /** true quando o número voltou a ficar livre (nota rejeitada com ausência confirmada na SEFAZ). */
  numberReleased: boolean;
  actor: string;
  requestId: string;
  createdAt: string;
  updatedAt: string;
};

export function nfceDocumentFromRow(row: NfceDocumentRow): NfceDocumentSummary {
  return {
    id: row.id,
    environment: row.environment,
    series: Number(row.series),
    number: Number(row.number),
    accessKey: row.access_key,
    accountId: row.account_id,
    reservationExternalId: row.reservation_external_id,
    reservationReference: row.reservation_reference,
    status: row.status,
    state: nfceDocumentState(row.status, row.environment),
    revision: Number(row.revision),
    amountCents: Number(row.amount_cents),
    serviceFeeCents: Number(row.service_fee_cents),
    serviceFeeMode: row.service_fee_mode,
    itemCount: Number(row.item_count),
    itemsHash: row.items_hash,
    accountVersion: Number(row.account_version),
    consumerIdentified: row.consumer_identified === true,
    transmissionStartedAt: row.transmission_started_at,
    rejectionCode: row.rejection_code,
    rejectionMessage: row.rejection_message,
    protocol: row.protocol,
    issuedAt: row.issued_at,
    cancelledAt: row.cancelled_at,
    cancellationProtocol: row.cancellation_protocol,
    cancellationReason: row.cancellation_reason,
    numberReleased: row.number_released_at !== null,
    actor: row.actor,
    requestId: row.request_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type NfceDocumentEvent = {
  status: NfceDocumentStatus;
  revision: number;
  actor: string;
  rejectionCode: string | null;
  rejectionMessage: string | null;
  protocol: string | null;
  createdAt: string;
};

/** Parâmetros de gestao.reserve_nfce_document (rpc "reserve_nfce_document"). Devolve NfceDocumentRowWithPayload. */
export type NfceReserveSnapshot = {
  account_id: string;
  reservation_external_id: string;
  reservation_reference: string;
  amount_cents: number;
  service_fee_cents: number;
  service_fee_mode: NfceServiceFeeMode;
  item_count: number;
  items_hash: string;
  account_version: number;
  consumer_identified: boolean;
  sealed_payload: string;
};
export type ReserveNfceDocumentArgs = {
  target_property: string;
  target_environment: NfceEnvironment;
  target_series: number;
  /** requestId do pedido de emissão: a mesma chave repetida devolve a mesma linha. */
  request_key: string;
  snapshot: NfceReserveSnapshot;
  actor_name: string;
};
/** Parâmetros de gestao.transition_nfce_document (rpc "transition_nfce_document"). Chave desconhecida é recusada. */
export type NfceTransitionChanges = {
  sealed_payload?: string;
  access_key?: string;
  transmission_started?: true;
  protocol?: string;
  /** Data e hora ISO com fuso. */
  issued_at?: string;
  rejection_code?: string;
  rejection_message?: string;
  /** Só quando a consulta de protocolo confirmou que a nota NÃO consta na SEFAZ (cStat 217). */
  release_number?: true;
  cancelled_at?: string;
  cancellation_protocol?: string;
  cancellation_reason?: string;
};
export type TransitionNfceDocumentArgs = {
  target_property: string;
  target_document: string;
  expected_revision: number;
  next_status: NfceDocumentStatus;
  changes: NfceTransitionChanges;
  actor_name: string;
};
/** Parâmetros de gestao.configure_nfce_numbering (rpc "configure_nfce_numbering"). Só anda para a frente. */
export type ConfigureNfceNumberingArgs = {
  target_property: string;
  target_environment: NfceEnvironment;
  target_series: number;
  next_number: number;
  actor_name: string;
};

// ---- Prévia da emissão (POST /gestao/api/fiscal/nfce/preview) ----

export type NfceBlockCode =
  | "ISSUANCE_DISABLED"
  | "CONFIGURATION_MISSING"
  | "SOURCE_UNAVAILABLE"
  | "ACCOUNT_NOT_FOUND"
  | "ACCOUNT_NOT_PAID"
  | "ACCOUNT_NOT_LINKED"
  | "ACCOUNT_EMPTY"
  | "ACCOUNT_CHANGED"
  | "TOTAL_MISMATCH"
  | "LOCAL_ADJUSTMENT"
  | "INCLUDED_IN_LODGING"
  /** Nota de hospedagem antiga em que os valores não fecham: pode já ter levado este consumo. */
  | "LODGING_NOTE_CHECK"
  | "BEFORE_NFCE_START"
  | "PAYMENT_METHOD_UNSUPPORTED"
  | "MANUAL_ITEMS_REQUIRED"
  /** R5: sem a cobrança de consumo toda recebida na reserva, com o mesmo valor da conta, não há nota. */
  | "RECEIPT_MISSING"
  | "PRODUCT_UNMAPPED"
  | "PRODUCT_PENDING_REVIEW"
  | "PRODUCT_CLASSIFICATION_INVALID"
  | "ALREADY_ISSUED"
  | "IN_PROGRESS"
  | "CONSUMER_INVALID";
export type NfceBlock = {
  code: NfceBlockCode;
  /** Frase curta em português simples, pronta para a tela. */
  message: string;
  productId?: string;
  productName?: string;
  /** Onde resolver, por exemplo "/gestao/fiscal/produtos". */
  href?: string;
};
export type NfceItemClassification = {
  catalogVersion: string;
  catalogSourceRow: number;
  catalogDescription: string;
  unit: string;
  ncm: string;
  cest: string | null;
  cfop: string;
  icmsOrigin: string;
  csosn: string;
  pisCst: string;
  cofinsCst: string;
};
export type NfcePreviewItem = {
  lineNumber: number;
  category: ConsumptionCategory;
  /** id do produto no sistema principal (minibar_items / poolbar_items). */
  productId: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  /** quantity x unitPriceCents. */
  totalCents: number;
  /** null quando o produto não tem vínculo aprovado. */
  classification: NfceItemClassification | null;
  blocks: NfceBlock[];
};
/** Formas de pagamento que a confirmação da emissão oferece quando a conta não tem forma registrada. */
export type NfcePaymentOption = { method: string; label: string };
export type NfceIssuePreview = {
  /** Chave da nota: a conta do aplicativo ou, no consumo lançado à mão, a própria cobrança da reserva. */
  accountId: string;
  /** "manual" = consumo lançado à mão na reserva (sem conta no aplicativo). Ausente = conta do aplicativo. */
  source?: "account" | "manual";
  /**
   * d) A conta não tem forma de pagamento registrada: a confirmação da emissão pede a forma (options) e a nota sai
   * com a escolhida, gravada só na nota. chosen = a forma já escolhida nesta prévia.
   */
  paymentChoice?: { required: true; options: NfcePaymentOption[]; chosen: string | null };
  /** f) Consumo lançado à mão sem os produtos gravados: não há nota até os produtos serem lançados pelo aplicativo de consumo. */
  manualItemsRequired?: boolean;
  /** Avisos que NÃO bloqueiam (ex.: "Conta antiga: confira antes de emitir"). */
  warnings?: string[];
  /** A nota sai com os itens ajustados à mão na reserva (e não com os do aplicativo). */
  adjustedItems?: boolean;
  reservationExternalId: string | null;
  reservationReference: string | null;
  environment: NfceEnvironment;
  /** Rótulo da suíte da conta, para a tela. */
  suiteLabel: string | null;
  accountStatus: "open" | "closed_pending_payment" | "paid";
  accountVersion: number;
  itemsHash: string;
  items: NfcePreviewItem[];
  /** Soma dos itens (vProd). */
  productsCents: number;
  /** Taxa de serviço da nota: a de 10% do bar mais a taxa de rolha (serviceChargeCents), que nunca é item. */
  serviceFeeCents: number;
  serviceFeeMode: NfceServiceFeeMode;
  /** Parte de serviceFeeCents que é taxa de rolha (linha "service_charge" da tabela). Ausente = nenhuma. */
  serviceChargeCents?: number;
  /** Valor da nota (vNF). */
  amountCents: number;
  /** Total que o hóspede pagou na conta (itens + taxa de serviço). */
  paidCents: number;
  payment: { method: string | null; label: string; tPag: string | null };
  paidAt: string | null;
  /** Itens de valor zero (cortesia) que ficam FORA da nota; a nota sai com os demais. */
  courtesyItems?: { description: string; quantity: number }[];
  /** A conta foi retirada do controle de consumo de propósito (não entra na reserva nem em nota). */
  excluded?: boolean;
  /** Bloqueios da conta inteira; os de cada produto ficam em items[].blocks. */
  blocks: NfceBlock[];
  /** true só sem nenhum bloqueio (da conta e dos itens). */
  canIssue: boolean;
  /** Última NFC-e desta conta neste ambiente, se houver. */
  existing: NfceDocumentSummary | null;
};

// ---------------------------------------------------------------------------------------------------------------
// Produtos: vínculo aprovado por pessoa entre o produto real e a linha do catálogo contábil
// ---------------------------------------------------------------------------------------------------------------

export type ProductMapStatus = "approved" | "removed";
/** Linha de gestao.fiscal_product_map. Escrita direta pelo servidor; o gatilho exige revision = anterior + 1. */
export type ProductMapRow = {
  property_id: string;
  category: ConsumptionCategory;
  product_id: string;
  /** Versão do catálogo contábil, por exemplo "2026-11-08". */
  catalog_version: string;
  catalog_source_row: number;
  product_name: string;
  status: ProductMapStatus;
  revision: number;
  actor: string;
  note: string | null;
  created_at: string;
  updated_at: string;
};
export type ProductMapEntry = {
  category: ConsumptionCategory;
  productId: string;
  catalogVersion: string;
  catalogSourceRow: number;
  /** Nome do produto visto na aprovação (só para exibir e auditar; nunca usado para casar). */
  productName: string;
  status: ProductMapStatus;
  revision: number;
  actor: string;
  note: string | null;
  updatedAt: string;
};
export function productMapKey(category: ConsumptionCategory, productId: string): string {
  return `${category}:${productId.toLowerCase()}`;
}
/** Versão do catálogo contábil hoje versionado no código (data do arquivo em fiscal/data). */
export const ACCOUNTANT_CATALOG_VERSION = "2026-11-08";

// ---------------------------------------------------------------------------------------------------------------
// Documentos recebidos da SEFAZ (Distribuição DFe): NF-e e CT-e. A NFS-e continua no acervo do ADN.
// ---------------------------------------------------------------------------------------------------------------

export type DfeSource = "nfe" | "cte";
/** Fontes da coleta. "nfse" usa gestao.fiscal_dfe_cursors só para trava e bloqueio. */
export type FiscalCollectionSource = "nfse" | DfeSource;
export type DfeDocumentKind = "summary" | "full" | "event" | "unreadable";
export type DfeSituation = "authorized" | "cancelled" | "denied";
export type DfeManifestationState = "none" | "acknowledged" | "confirmed" | "failed" | "expired";
export type DfeCompanyRole = "issuer" | "recipient" | "taker" | "sender" | "shipper" | "receiver" | "carrier" | "other";
export type DfeRunStatus = "ok" | "empty" | "partial" | "blocked" | "failed";
export type DfeRunTrigger = "cron" | "manual" | "opportunistic";

export const FISCAL_COLLECTION_SOURCES: readonly FiscalCollectionSource[] = ["nfse", "nfe", "cte"];
export const FISCAL_SOURCE_LABELS: Record<FiscalCollectionSource, string> = {
  nfse: "Notas de serviço (NFS-e)",
  nfe: "Notas de compra (NF-e)",
  cte: "Fretes (CT-e)",
};
export const DFE_SITUATION_LABELS: Record<DfeSituation, string> = {
  authorized: "Válida",
  cancelled: "Cancelada",
  denied: "Negada",
};
export const DFE_KIND_LABELS: Record<DfeDocumentKind, string> = {
  summary: "Só o resumo",
  full: "Completa",
  event: "Evento",
  unreadable: "Não foi possível ler",
};
/** A SEFAZ pede uma hora entre consultas; usamos 65 minutos de folga. */
export const DFE_MIN_INTERVAL_MS = 65 * 60 * 1000;
/** Trava de execução parada há mais que isto é considerada abandonada (igual ao banco). */
export const DFE_RUN_STALE_MS = 10 * 60 * 1000;
/** NSU da Distribuição DFe: sempre 15 dígitos com zeros à esquerda. */
export function dfeNsu(value: string | number | bigint): string {
  const digits = String(value).trim();
  if (!/^\d{1,15}$/.test(digits)) throw new Error("FISCAL_NSU_INVALID");
  return digits.padStart(15, "0");
}

/** Colunas de gestao.fiscal_dfe_documents para listar, sem o original cifrado. */
export const DFE_DOCUMENT_COLUMNS = "id,source,nsu,schema_name,kind,access_key,model,number,series,issuer_document,issuer_name,"
  + "recipient_document,recipient_name,taker_document,taker_name,issued_at,amount_cents,situation,event_type,"
  + "event_description,cancels_document,company_roles,is_current,manifestation_state,manifestation_code,"
  + "manifestation_at,manifestation_attempts,full_fetch_attempts,full_fetch_at,imported_at";
export type DfeDocumentRow = {
  id: string;
  source: DfeSource;
  nsu: string;
  schema_name: string;
  kind: DfeDocumentKind;
  access_key: string | null;
  model: string | null;
  number: number | string | null;
  series: number | null;
  issuer_document: string | null;
  issuer_name: string | null;
  recipient_document: string | null;
  recipient_name: string | null;
  taker_document: string | null;
  taker_name: string | null;
  issued_at: string | null;
  amount_cents: number | string | null;
  situation: DfeSituation | null;
  event_type: string | null;
  event_description: string | null;
  cancels_document: boolean;
  company_roles: DfeCompanyRole[];
  is_current: boolean;
  manifestation_state: DfeManifestationState;
  manifestation_code: string | null;
  manifestation_at: string | null;
  manifestation_attempts: number;
  full_fetch_attempts: number;
  full_fetch_at: string | null;
  imported_at: string;
};
export type DfeDocumentSummary = {
  id: string;
  source: DfeSource;
  nsu: string;
  schemaName: string;
  kind: DfeDocumentKind;
  accessKey: string | null;
  model: string | null;
  number: number | null;
  series: number | null;
  issuerDocument: string | null;
  issuerName: string | null;
  recipientDocument: string | null;
  recipientName: string | null;
  takerDocument: string | null;
  takerName: string | null;
  issuedAt: string | null;
  amountCents: number | null;
  situation: DfeSituation | null;
  eventType: string | null;
  eventDescription: string | null;
  cancelsDocument: boolean;
  companyRoles: DfeCompanyRole[];
  /** Entre as linhas da mesma nota, a que vale (completa vence resumo). */
  current: boolean;
  /** true quando há o XML completo (dá para gerar PDF e ler os itens). */
  hasFullXml: boolean;
  manifestationState: DfeManifestationState;
  manifestationCode: string | null;
  manifestationAt: string | null;
  manifestationAttempts: number;
  fullFetchAttempts: number;
  fullFetchAt: string | null;
  importedAt: string;
};
export function dfeDocumentFromRow(row: DfeDocumentRow): DfeDocumentSummary {
  return {
    id: row.id,
    source: row.source,
    nsu: row.nsu,
    schemaName: row.schema_name,
    kind: row.kind,
    accessKey: row.access_key,
    model: row.model,
    number: row.number === null ? null : Number(row.number),
    series: row.series === null ? null : Number(row.series),
    issuerDocument: row.issuer_document,
    issuerName: row.issuer_name,
    recipientDocument: row.recipient_document,
    recipientName: row.recipient_name,
    takerDocument: row.taker_document,
    takerName: row.taker_name,
    issuedAt: row.issued_at,
    amountCents: row.amount_cents === null ? null : Number(row.amount_cents),
    situation: row.situation,
    eventType: row.event_type,
    eventDescription: row.event_description,
    cancelsDocument: row.cancels_document === true,
    companyRoles: row.company_roles ?? [],
    current: row.is_current === true,
    hasFullXml: row.kind === "full",
    manifestationState: row.manifestation_state,
    manifestationCode: row.manifestation_code,
    manifestationAt: row.manifestation_at,
    manifestationAttempts: Number(row.manifestation_attempts),
    fullFetchAttempts: Number(row.full_fetch_attempts),
    fullFetchAt: row.full_fetch_at,
    importedAt: row.imported_at,
  };
}

/** Lacuna de NSU a preencher por consulta individual (consNSU). */
export type DfeGap = { from: string; to: string };
/** Um documento do lote entregue a gestao.ingest_fiscal_dfe_batch. Texto de 15 dígitos em nsu. */
export type DfeIngestEntry = {
  nsu: string;
  schema_name: string;
  kind: DfeDocumentKind;
  /** Obrigatória, menos em "unreadable". */
  access_key: string | null;
  model?: string | null;
  number?: number | null;
  series?: number | null;
  issuer_document?: string | null;
  issuer_name?: string | null;
  recipient_document?: string | null;
  recipient_name?: string | null;
  taker_document?: string | null;
  taker_name?: string | null;
  /** Data e hora ISO com fuso. */
  issued_at?: string | null;
  amount_cents?: number | null;
  /** Obrigatória em "summary" e "full"; ausente nos demais. */
  situation?: DfeSituation | null;
  /** Obrigatório em "event" (tpEvento); ausente nos demais. */
  event_type?: string | null;
  event_description?: string | null;
  /** true no evento que cancela a nota. */
  cancels_document?: boolean;
  company_roles?: DfeCompanyRole[];
  /** SHA-256 (hex) do XML aberto; o que vai cifrado é o gzip original, como no acervo do ADN. */
  payload_sha256: string;
  payload_ciphertext: string;
  payload_iv: string;
  payload_tag: string;
};
/** Mudanças do cursor no mesmo lote. ult_nsu e max_nsu só sobem; blocked_until só aumenta. */
export type DfeCursorChanges = { ult_nsu?: string; max_nsu?: string; gaps?: DfeGap[]; blocked_until?: string | null };
/** rpc "ingest_fiscal_dfe_batch". Devolve DfeIngestResult. */
export type IngestFiscalDfeBatchArgs = {
  target_property: string;
  target_source: DfeSource;
  run_token: string;
  expected_ult_nsu: string;
  cursor_changes: DfeCursorChanges;
  payload: DfeIngestEntry[];
};
export type DfeIngestResult = { ult_nsu: string; max_nsu: string; inserted: number; duplicates: number };
/** rpc "acquire_fiscal_dfe_run". */
export type AcquireFiscalDfeRunArgs = {
  target_property: string;
  target_source: FiscalCollectionSource;
  trigger_name: DfeRunTrigger;
  actor_name: string;
};
export type AcquireFiscalDfeRunResult =
  | { acquired: true; token: string; ult_nsu: string; max_nsu: string; gaps: DfeGap[]; blocked_until: string | null; last_checked_at: string | null }
  | { acquired: false; reason: "running" | "blocked"; running_since: string | null; blocked_until: string | null; last_checked_at: string | null };
/** rpc "release_fiscal_dfe_run". Devolve boolean (false = a trava já não era deste token). */
export type DfeRunOutcome = {
  status: DfeRunStatus;
  /** Código curto e seguro (cStat ou código interno); nunca texto com dado de nota. */
  status_code?: string | null;
  message?: string | null;
  blocked_until?: string | null;
  documents?: number;
  batches?: number;
};
export type ReleaseFiscalDfeRunArgs = {
  target_property: string;
  target_source: FiscalCollectionSource;
  run_token: string;
  outcome: DfeRunOutcome;
};

export type DfeSourceStatus = {
  source: FiscalCollectionSource;
  label: string;
  /** false quando não foi possível ler a situação desta fonte. */
  available: boolean;
  lastCheckedAt: string | null;
  lastStatus: DfeRunStatus | null;
  lastStatusCode: string | null;
  lastMessage: string | null;
  /** Próxima consulta permitida pela SEFAZ, quando ainda está no futuro. */
  blockedUntil: string | null;
  /** Quando a próxima coleta pode rodar; null = já pode. */
  nextAllowedAt: string | null;
  running: boolean;
  runningSince: string | null;
  ultNsu: string | null;
  maxNsu: string | null;
  pendingGaps: number;
  /** true quando vale disparar a coleta agora (nunca coletou ou passou de 65 minutos, sem bloqueio e sem execução). */
  due: boolean;
};

// ---------------------------------------------------------------------------------------------------------------
// Situação (saúde da área fiscal) e contrato das rotas
// ---------------------------------------------------------------------------------------------------------------

export type FiscalCertificateState = "ok" | "expiring" | "expired" | "missing" | "invalid";
export type FiscalHealth = {
  checkedAt: string;
  certificate: {
    state: FiscalCertificateState;
    /** O certificado pertence ao CNPJ configurado? null quando não deu para conferir. */
    holderMatches: boolean | null;
    validFrom: string | null;
    validTo: string | null;
    daysLeft: number | null;
  };
  /** Chaves de ambiente: só ligada/desligada e presente/ausente, nunca o valor. */
  switches: {
    nfseIssuance: boolean;
    nfceIssuance: boolean;
    nfceEnvironment: NfceEnvironment | null;
    nfseCollection: boolean;
    dfeCollection: boolean;
    nfeAcknowledgement: boolean;
  };
  configured: {
    companyCnpj: boolean;
    issuanceKey: boolean;
    archiveKey: boolean;
    cronSecret: boolean;
    nfceEmitter: boolean;
    nfceCsc: boolean;
  };
  /** Mensagens em português simples para o que falta, na ordem em que aparecem na tela. */
  problems: string[];
  sources: DfeSourceStatus[];
};

/** Nomes das variáveis de ambiente da área fiscal (só os nomes). */
export const FISCAL_ENV = {
  companyCnpj: "FISCAL_CNPJ",
  certificatePfx: "FISCAL_NFSE_PFX_BASE64",
  certificatePassphrase: "FISCAL_NFSE_PFX_PASSPHRASE",
  issuanceKey: "FISCAL_ISSUANCE_KEY_BASE64",
  archiveKey: "FISCAL_ARCHIVE_KEY_BASE64",
  nfseIssuanceEnabled: "FISCAL_NFSE_ISSUANCE_ENABLED",
  nfceIssuanceEnabled: "FISCAL_NFCE_ISSUANCE_ENABLED",
  nfceEnvironment: "FISCAL_NFCE_ENVIRONMENT",
  nfceSeries: "FISCAL_NFCE_SERIES",
  nfceQrVersion: "FISCAL_NFCE_QR_VERSION",
  nfceCsc: "FISCAL_NFCE_CSC",
  nfceCscId: "FISCAL_NFCE_CSC_ID",
  nfceEmitterJson: "FISCAL_NFCE_EMITTER_JSON",
  nfceUrlChave: "FISCAL_NFCE_URL_CHAVE",
  nfceUrlQr: "FISCAL_NFCE_URL_QR",
  nfceServiceFeeMode: "FISCAL_NFCE_SERVICE_FEE_MODE",
  nfceStartDate: "FISCAL_NFCE_START_DATE",
  adnSyncEnabled: "FISCAL_ADN_SYNC_ENABLED",
  dfeSyncEnabled: "FISCAL_DFE_SYNC_ENABLED",
  nfeAcknowledgementEnabled: "FISCAL_NFE_CIENCIA_ENABLED",
  cronSecret: "CRON_SECRET",
} as const;
export const NFCE_DEFAULTS = {
  series: 1,
  qrVersion: "3",
  serviceFeeMode: "excluded",
  urlChave: "www.set.rn.gov.br/nfce/consulta",
  urlQr: "https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx",
} as const;

/** Resposta JSON de todas as rotas fiscais novas. message sempre em português simples. */
export type FiscalApiFailure = { ok: false; code: string; message: string };
export type FiscalApiResult<T extends object = Record<never, never>> = ({ ok: true } & T) | FiscalApiFailure;

/** Códigos que as funções e os gatilhos do banco levantam (chegam em error.message do supabase-js). */
export type FiscalDbErrorCode =
  | "FISCAL_FORBIDDEN"
  | "FISCAL_ROW_IMMUTABLE"
  | "NFCE_INPUT_INVALID"
  | "NFCE_NOT_FOUND"
  | "NFCE_CHANGED"
  | "NFCE_TRANSITION_INVALID"
  | "NFCE_IMMUTABLE"
  | "NFCE_REQUEST_REUSED"
  | "NFCE_ACCOUNT_BUSY"
  | "NFCE_NUMBERING_EXHAUSTED"
  | "NFCE_NUMBERING_BACKWARDS"
  | "NFCE_NUMBER_REVIEW"
  | "FISCAL_PRODUCT_MAP_CHANGED"
  | "FISCAL_PRODUCT_MAP_IMMUTABLE"
  | "FISCAL_DFE_INPUT_INVALID"
  | "FISCAL_DFE_LOCK_LOST"
  | "FISCAL_CURSOR_CONFLICT"
  | "FISCAL_BATCH_INVALID"
  | "FISCAL_BATCH_LIMIT"
  | "FISCAL_GAPS_INVALID"
  | "FISCAL_ENTRY_INVALID";
const FISCAL_DB_ERROR_CODES: readonly FiscalDbErrorCode[] = [
  "FISCAL_FORBIDDEN", "FISCAL_ROW_IMMUTABLE", "NFCE_INPUT_INVALID", "NFCE_NOT_FOUND", "NFCE_CHANGED",
  "NFCE_TRANSITION_INVALID", "NFCE_IMMUTABLE", "NFCE_REQUEST_REUSED", "NFCE_ACCOUNT_BUSY", "NFCE_NUMBERING_EXHAUSTED",
  "NFCE_NUMBERING_BACKWARDS", "NFCE_NUMBER_REVIEW", "FISCAL_PRODUCT_MAP_CHANGED", "FISCAL_PRODUCT_MAP_IMMUTABLE", "FISCAL_DFE_INPUT_INVALID",
  "FISCAL_DFE_LOCK_LOST", "FISCAL_CURSOR_CONFLICT", "FISCAL_BATCH_INVALID", "FISCAL_BATCH_LIMIT", "FISCAL_GAPS_INVALID",
  "FISCAL_ENTRY_INVALID",
];
/** Extrai o código conhecido de um erro do banco; qualquer outro texto vira null (nunca repassar texto cru à tela). */
export function fiscalDbErrorCode(error: { message?: string | null } | null | undefined): FiscalDbErrorCode | null {
  const message = error?.message ?? "";
  return FISCAL_DB_ERROR_CODES.find(code => message === code || message.startsWith(`${code}:`) || message.startsWith(`${code} `)) ?? null;
}
