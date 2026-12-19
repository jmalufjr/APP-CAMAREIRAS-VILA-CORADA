/**
 * Regras puras do painel "Notas fiscais" da reserva: leitura tolerante da resposta de
 * GET /gestao/api/reservations/[reference]/notes, validação do que o usuário digita e os textos de confirmação.
 * Sem I/O e sem React, para servir tanto ao componente quanto aos testes.
 *
 * A rota é de outra frente; aqui só se LÊ o que ela devolve. Campo ausente ou em formato inesperado nunca vira
 * permissão de emitir: sem prévia não há botão, sem estado conhecido a conta fica "indisponível".
 *
 * FORMATO LIDO da resposta (camelCase; o que faltar cai no comportamento seguro descrito em cada campo):
 *   { ok: true,
 *     canIssue?: boolean,                       // false = sessão só consulta (também aceito como canWrite; padrão: true,
 *                                               //   porque as rotas de emissão conferem a permissão de novo)
 *     lodging: {
 *       state: NoteState,                       // obrigatório; sem ele o cartão fica "indisponível". Estado que a tela
 *                                               //   ainda não conhece é mantido e aparece com rótulo neutro, sem ação
 *       invoice?: { id, status, revision, number, amountCents, scope, issuedAt? } | null,   // linha de reservation_invoices
 *                                               //   (os mesmos campos também são aceitos soltos: invoiceId, status, revision...)
 *       amountCents?: number | null,            // valor emitido ou, antes disso, o valor que SERÁ emitido (regra D4)
 *       breakdown?: { lodgingCents, extrasCents, consumptionCents, combined } | null,   // o que compõe amountCents; só é
 *                                               //   mostrado quando as partes somam o valor da nota
 *       consumptionOutsideCents?: number | null,// consumo que fica fora desta nota (sai na nota de consumo)
 *       recipient?: { document, name, email? } | null,   // tomador salvo; null = sem tomador identificado
 *       description?: string,                   // texto do serviço (só na área "Detalhes")
 *       eligible?: boolean, configured?: boolean,        // check-out já passou / emissão ligada (ou via blocks)
 *       manageHref?: string, xmlHref?: string,  // caminhos internos: tela fiscal da reserva e XML da NFS-e (sem xmlHref,
 *                                               //   o painel usa /api/reservations/invoices/[id]/xml da nota emitida)
 *       blocks?: { code, message, href? }[] },
 *     consumption: {
 *       state?: NoteState, environment?: NfceEnvironment, issuanceReady?: boolean, truncated?: boolean, blocks?: [...],
 *       nfceProduction?: boolean,               // a nota de consumo está ligada de verdade; sem isso a tela não afirma a regra das duas notas
 *       accounts: Array<{ accountId: string, suiteLabel?: string (ou label), state?: NoteState,
 *         preview?: NfceIssuePreview | null,    // obrigatória para liberar "Emitir nota" (canIssue e bloqueios vêm dela)
 *         previewError?: { code, message } | null,
 *         document?: NfceDocumentSummary | null,// última NFC-e da conta (também aceito em existing ou preview.existing)
 *         consumer?: { kind: "cpf"|"cnpj", documentMasked, name } | null, // quem recebeu a nota, com o documento MASCARADO
 *         actions?: { issue, query, cancel, download }   // o que o servidor permite; o painel nunca libera além disso
 *       }> } }
 * Erro: { ok: false, code, message } com message em português simples (mostrada como veio).
 *
 * ESTADOS NOVOS (C2, C3 e C4): "test" (nota emitida em teste, nunca "Emitida"), "included_in_lodging" (só histórico:
 * consumo que já saiu numa nota de hospedagem ANTIGA; emissão de consumo bloqueada) e "awaiting_payment" (conta
 * aberta ou sem pagamento). Consumo novo nunca "sai na nota de hospedagem": fica pendente, com o motivo em routeMessage.
 * Nenhum deles libera o botão de emitir. Uma nota de consumo emitida cujo documento é do ambiente de teste é sempre
 * mostrada como "test", mesmo que a rota diga "issued".
 */
import { validTaxDocument, type InvoiceState, type Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import {
  nfceDocumentState,
  type NfceDocumentStatus, type NfceEnvironment, type NfceServiceFeeMode,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
import { gestaoPath } from "@/gestao/lib/base-path";
import { parseLodgingWaiver, type LodgingWaiverView } from "@/gestao/lib/integrations/fiscal/lodging-waiver";
import { isValidCnpj, isValidCpf } from "@/gestao/lib/integrations/fiscal/tax-id";
import {
  AWAITING_PAYMENT_STATE, INCLUDED_IN_LODGING_STATE, TEST_NOTE_STATE, type ShownNoteState,
} from "@/gestao/components/fiscal/note-state-display";

/** Estado como a rota manda: os do contrato ou outro texto curto (mostrado com rótulo neutro). */
type NoteState = ShownNoteState;

// ---------------------------------------------------------------------------------------------------------------
// Formato que o painel usa (subconjunto do contrato: NfceIssuePreview, NfceDocumentSummary, NfceBlock)
// ---------------------------------------------------------------------------------------------------------------

/** Motivo que impede a emissão, em frase curta, com o lugar onde resolver quando existe. */
export type NoteBlock = { code: string; message: string; productId?: string; productName?: string; href?: string };

export type NoteDocument = {
  id: string;
  environment: NfceEnvironment | null;
  status: NfceDocumentStatus;
  state: NoteState;
  series: number | null;
  number: number | null;
  accessKey: string | null;
  amountCents: number | null;
  serviceFeeCents: number;
  serviceFeeMode: NfceServiceFeeMode;
  consumerIdentified: boolean;
  rejectionCode: string | null;
  rejectionMessage: string | null;
  protocol: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
};
export type NotePreviewItem = {
  lineNumber: number;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  blocks: NoteBlock[];
};
export type NotePreview = {
  accountId: string;
  environment: NfceEnvironment | null;
  suiteLabel: string | null;
  items: NotePreviewItem[];
  productsCents: number;
  serviceFeeCents: number;
  serviceFeeMode: NfceServiceFeeMode;
  amountCents: number;
  paidCents: number | null;
  paymentLabel: string | null;
  paidAt: string | null;
  blocks: NoteBlock[];
  canIssue: boolean;
  /** O que a pessoa viu na conferência: vai junto no pedido para o servidor recusar se a conta mudou. */
  accountVersion: number | null;
  itemsHash: string | null;
  /** Itens de cortesia (valor zero) da conta: ficam FORA da nota, que sai com os demais. */
  courtesyItems: { description: string; quantity: number }[];
  /** "manual" = consumo lançado à mão na reserva (a nota é da cobrança, não de uma conta do aplicativo). */
  source?: "account" | "manual";
  /**
   * Formas de pagamento para escolher na confirmação: só vem preenchido quando a conta foi paga sem forma registrada
   * (ou é consumo lançado à mão). Vazio/ausente = a nota usa a forma registrada na conta.
   */
  paymentOptions?: { method: string; label: string }[];
  /** Consumo lançado à mão sem os produtos: fica pendente até os produtos serem lançados pelo aplicativo de consumo. */
  manualItemsRequired?: boolean;
  /** Avisos que não impedem a emissão (ex.: "Conta antiga: confira antes de emitir"). */
  warnings?: string[];
};
/** O que o servidor disse que esta conta permite; ausente = não informado. */
export type ServerAccountActions = { issue?: boolean; query?: boolean; cancel?: boolean; download?: boolean };
/** Cliente identificado numa nota de consumo já enviada. O documento chega MASCARADO da rota, nunca inteiro. */
export type NoteConsumer = {
  kind: "cpf" | "cnpj";
  /** "***.444.777-**" ou "**.444.777/0001-**". */ documentMasked: string;
  name: string | null;
};
export type ConsumptionAccountPanel = {
  accountId: string;
  label: string;
  /** "manual" = consumo lançado à mão na reserva. */
  source?: "account" | "manual";
  /** Onde resolver a pendência explicada em routeMessage (Fiscal > Situação, a correção na reserva). */
  routeHref?: string | null;
  state: NoteState;
  preview: NotePreview | null;
  /** Frase do servidor quando não foi possível montar a prévia. */
  previewError?: string | null;
  document: NoteDocument | null;
  /** Quem recebeu a nota (documento mascarado e nome). null = sem identificação, ou a rota não pôde ler agora. */
  consumer?: NoteConsumer | null;
  serverActions?: ServerAccountActions | null;
  /** Frase do servidor com o motivo da pendência deste consumo (ou por que ele ainda não entra em nota nenhuma). */
  routeMessage?: string | null;
  /** Aviso do servidor que não impede a emissão (ex.: "Conta antiga: confira antes de emitir"). */
  routeWarning?: string | null;
  /** XML do evento de cancelamento da nota de consumo, quando ela está cancelada. */
  cancellationXmlHref?: string | null;
};
/** O que compõe o valor da nota de hospedagem: as três partes somam o valor da nota. */
export type LodgingBreakdown = {
  /** Diárias (com combined = true, diárias e extras juntos: a origem não separou os dois). */
  lodgingCents: number;
  /** Extras lançados na reserva; negativo quando há desconto. */
  extrasCents: number;
  /** Consumo que sai DENTRO desta nota (lançado ou ajustado à mão, conta sem nota de consumo). */
  consumptionCents: number;
  combined: boolean;
};
export type LodgingNotePanel = {
  state: NoteState;
  status: InvoiceState | null;
  invoiceId: string | null;
  /** Revisão atual da linha da nota; 0 quando ainda não existe. É o que a rota de emissão confere. */
  revision: number;
  number: string | null;
  /** Valor da nota emitida ou, antes disso, o valor que será emitido. */
  amountCents: number | null;
  /** Data e hora da emissão, quando a rota informar. */
  issuedAt?: string | null;
  /** O que compõe amountCents (hospedagem, extras e consumo dentro da nota); null quando a rota não informou ou as partes não somam o valor. */
  breakdown?: LodgingBreakdown | null;
  /** Valor gravado na linha da nota (rascunho ou nota enviada); null quando ainda não existe ou a rota não informou. */
  invoiceAmountCents?: number | null;
  scope: "total" | "lodging_only" | null;
  /** Consumo do bar e do frigobar que fica fora desta nota; null quando a rota não informou. */
  consumptionOutsideCents?: number | null;
  /** A nota leva algum consumo DENTRO (lançado à mão, ajustado à mão, conta sem nota de consumo); null quando a rota não informou. */
  includesConsumption?: boolean | null;
  /**
   * Nota só de hospedagem que pode ser ANTIGA, pelo texto e pela data gravados nela. false = nota nova: os valores da
   * regra antiga não servem para conferir diferença. null quando a rota não informou.
   */
  oldRule?: boolean | null;
  /** Tomador salvo (campos vazios = sem tomador identificado); null quando a rota não informou. */
  recipient: Recipient | null;
  /** Texto do serviço que vai na nota (área "Detalhes"). */
  description: string | null;
  /** Data de competência (dia do serviço, AAAA-MM-DD): a salva na preparação ou o padrão (check-out); null quando a rota não informou. */
  competence?: string | null;
  /** Check-out da reserva (AAAA-MM-DD); null quando a rota não informou. */
  checkOutDate?: string | null;
  /** true/false quando a rota informou; null = não informado (o servidor confere de qualquer jeito). */
  eligible: boolean | null;
  configured: boolean | null;
  xmlHref: string | null;
  /** Tela da área fiscal com o histórico desta nota. */
  manageHref?: string | null;
  blocks: NoteBlock[];
  /** Marcação "Cortesia 100% (sem nota)" ativa; null = sem marcação (ou a rota não informou). */
  waiver?: LodgingWaiverView | null;
  /** O servidor aceitaria marcar a cortesia agora (nota de R$ 0,00, sem nota viva). Ausente = false. */
  canWaive?: boolean;
  /** false = nota emitida fora do sistema ainda sem o arquivo (não ligada à nota do portal nacional). */
  filesAvailable?: boolean;
  /** true = a nota de agora foi emitida fora do sistema (no portal nacional): o sistema não a cancela. */
  external?: boolean;
  /** Notas canceladas antes da nota de agora; o PDF delas continua disponível. */
  cancelledNotes?: { number: string; cancelledAt: string | null }[];
};
/** O titular da reserva como a Stays tem cadastrado (ver ReservationNotesPanelData.guest). */
export type ReservationGuest = {
  name: string;
  email: string | null;
  /** Só os 11 números, com os dígitos verificadores conferidos; null = a Stays não tem CPF do titular. */
  cpf: string | null;
  /** Sem CPF, mas com passaporte (hóspede estrangeiro). */
  foreignDocument: boolean;
  /** Telefone do cadastro da Stays, só os números; null = não tem. */
  phone?: string | null;
  /** Veio da ficha que o hóspede enviou pelo link (aí o "cpf" pode ser o CNPJ de quem ele indicou para a nota). */
  fromGuestForm?: boolean;
};
export type ReservationNotesPanelData = {
  /** false = a sessão só consulta. Ausente na resposta = true (a rota de emissão recusa quem não pode). */
  canWrite: boolean;
  /**
   * Titular da reserva cadastrado na Stays: as duas notas saem, por padrão, em nome dele (CPF, nome e e-mail).
   * Ausente ou null = a rota não conseguiu ler o cadastro agora; cpf null = a Stays não tem CPF desse titular.
   */
  guest?: ReservationGuest | null;
  lodging: LodgingNotePanel;
  consumption: {
    state: NoteState;
    environment: NfceEnvironment | null;
    accounts: ConsumptionAccountPanel[];
    blocks: NoteBlock[];
    /** true quando a reserva tem mais contas de consumo do que a rota devolveu. */
    truncated?: boolean;
    /** Existe nota de consumo de teste (sem valor fiscal) para esta reserva, além do estado real mostrado. */
    hasTestNote?: boolean;
    /**
     * A nota de consumo está ligada de verdade (produção): só então o bar e o frigobar do aplicativo saem em nota
     * própria. false = desligada ou em teste (o consumo sai na nota de hospedagem). null = a rota não informou.
     */
    nfceProduction?: boolean | null;
  };
};

// ---------------------------------------------------------------------------------------------------------------
// Leitura tolerante
// ---------------------------------------------------------------------------------------------------------------

/** Estado em formato reconhecível (minúsculas e sublinhado). O que não couber nisso é tratado como ausente. */
const noteState = (value: unknown): NoteState | null => typeof value === "string" && /^[a-z][a-z_]{1,39}$/.test(value) ? value : null;
/** Estados em que ainda se pode emitir (ou emitir de novo). Qualquer outro, conhecido ou não, nunca libera o botão. */
const OPEN_STATES: readonly NoteState[] = ["pending", "rejected", "cancelled"];
export const isOpenNoteState = (state: NoteState) => OPEN_STATES.includes(state);
const NFCE_STATUSES: readonly NfceDocumentStatus[] = ["submitting", "unknown", "rejected", "issued", "cancelled"];
const INVOICE_STATES: readonly InvoiceState[] = ["draft", "submitting", "unknown", "rejected", "issued", "cancelled"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 300): string | null => {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : null;
};
const integer = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  return typeof value === "string" && /^-?\d{1,15}$/.test(value) ? Number(value) : null;
};
const cents = (value: unknown): number | null => { const parsed = integer(value); return parsed !== null && parsed >= 0 ? parsed : null; };
const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | null =>
  typeof value === "string" && (options as readonly string[]).includes(value) ? value as T : null;
const environment = (value: unknown) => oneOf<NfceEnvironment>(value, ["homologation", "production"]);
const feeMode = (value: unknown): NfceServiceFeeMode => value === "voutro" ? "voutro" : "excluded";

/** Só caminho interno da área: nunca um endereço de fora vindo da resposta. Aceita "/gestao/..." e "/fiscal/...". */
export function safeAreaHref(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 300 || !/^\/[A-Za-z0-9\-._~/?&=#%+]*$/.test(value)
    || value.startsWith("//") || value.includes("..")) return null;
  return value === "/gestao" || value.startsWith("/gestao/") ? value : gestaoPath(value);
}

function block(raw: unknown): NoteBlock | null {
  if (!isRecord(raw)) return null;
  const message = text(raw.message, 240);
  if (!message) return null;
  const href = safeAreaHref(raw.href);
  const productId = text(raw.productId, 60); const productName = text(raw.productName, 200);
  return { code: text(raw.code, 60) ?? "BLOCKED", message, ...(productId ? { productId } : {}), ...(productName ? { productName } : {}), ...(href ? { href } : {}) };
}
function blocks(raw: unknown): NoteBlock[] {
  return Array.isArray(raw) ? raw.flatMap(entry => { const parsed = block(entry); return parsed ? [parsed] : []; }) : [];
}

export function normalizeNoteDocument(raw: unknown): NoteDocument | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" && UUID.test(raw.id) ? raw.id.toLowerCase() : null;
  const status = oneOf(raw.status, NFCE_STATUSES);
  if (!id || !status) return null;
  const accessKey = typeof raw.accessKey === "string" && /^\d{44}$/.test(raw.accessKey) ? raw.accessKey : null;
  return {
    // Nota emitida no ambiente de teste é "test", nunca "issued" (a mesma regra do contrato).
    id, status, state: nfceDocumentState(status, environment(raw.environment)), environment: environment(raw.environment),
    series: integer(raw.series), number: integer(raw.number), accessKey, amountCents: cents(raw.amountCents),
    serviceFeeCents: cents(raw.serviceFeeCents) ?? 0, serviceFeeMode: feeMode(raw.serviceFeeMode),
    consumerIdentified: raw.consumerIdentified === true,
    rejectionCode: text(raw.rejectionCode, 40), rejectionMessage: text(raw.rejectionMessage, 500),
    protocol: text(raw.protocol, 20), issuedAt: text(raw.issuedAt, 40), cancelledAt: text(raw.cancelledAt, 40),
    cancellationReason: text(raw.cancellationReason, 255),
  };
}

export function normalizeNotePreview(raw: unknown): NotePreview | null {
  if (!isRecord(raw) || typeof raw.accountId !== "string" || !UUID.test(raw.accountId) || !Array.isArray(raw.items)) return null;
  const amountCents = cents(raw.amountCents);
  if (amountCents === null) return null;
  const items = raw.items.flatMap((entry, index): NotePreviewItem[] => {
    if (!isRecord(entry)) return [];
    const description = text(entry.description, 200); const quantity = typeof entry.quantity === "number" && entry.quantity > 0 ? entry.quantity : null;
    const unitPriceCents = cents(entry.unitPriceCents); const totalCents = cents(entry.totalCents);
    if (!description || quantity === null || unitPriceCents === null || totalCents === null) return [];
    return [{ lineNumber: integer(entry.lineNumber) ?? index + 1, description, quantity, unitPriceCents, totalCents, blocks: blocks(entry.blocks) }];
  });
  const accountBlocks = blocks(raw.blocks);
  // Linha que não deu para ler não pode sumir da prévia em silêncio: a emissão fica travada até a prévia vir inteira.
  const unreadable = items.length !== raw.items.length;
  if (unreadable) accountBlocks.push({ code: "PREVIEW_UNREADABLE", message: "Não foi possível ler todos os itens desta conta. Atualize a página antes de emitir." });
  const payment = isRecord(raw.payment) ? text(raw.payment.label, 60) : null;
  const itemsHash = typeof raw.itemsHash === "string" && /^[0-9a-f]{64}$/i.test(raw.itemsHash) ? raw.itemsHash.toLowerCase() : null;
  // Forma de pagamento a escolher na confirmação (conta paga sem forma registrada, ou consumo lançado à mão).
  const choice = isRecord(raw.paymentChoice) && raw.paymentChoice.required === true && Array.isArray(raw.paymentChoice.options) ? raw.paymentChoice.options : [];
  const paymentOptions = choice.flatMap(entry => {
    const method = isRecord(entry) && typeof entry.method === "string" && /^[a-z_]{2,40}$/.test(entry.method) ? entry.method : null;
    const label = isRecord(entry) ? text(entry.label, 60) : null;
    return method && label ? [{ method, label }] : [];
  });
  const warnings = Array.isArray(raw.warnings) ? raw.warnings.flatMap(entry => { const message = text(entry, 300); return message ? [message] : []; }) : [];
  return {
    ...(raw.source === "manual" ? { source: "manual" as const } : {}),
    ...(paymentOptions.length ? { paymentOptions } : {}), ...(raw.manualItemsRequired === true ? { manualItemsRequired: true } : {}),
    ...(warnings.length ? { warnings } : {}),
    accountId: raw.accountId.toLowerCase(), environment: environment(raw.environment), suiteLabel: text(raw.suiteLabel, 80), items,
    productsCents: cents(raw.productsCents) ?? items.reduce((sum, item) => sum + item.totalCents, 0),
    serviceFeeCents: cents(raw.serviceFeeCents) ?? 0, serviceFeeMode: feeMode(raw.serviceFeeMode), amountCents,
    paidCents: cents(raw.paidCents), paymentLabel: payment, paidAt: text(raw.paidAt, 40), blocks: accountBlocks,
    // Sem a identificação do conteúdo (itemsHash) o servidor não teria como recusar uma conta que mudou: não libera.
    canIssue: raw.canIssue === true && !unreadable && !accountBlocks.length && items.length > 0 && items.every(item => !item.blocks.length) && itemsHash !== null,
    accountVersion: cents(raw.accountVersion), itemsHash,
    courtesyItems: Array.isArray(raw.courtesyItems) ? raw.courtesyItems.flatMap(entry => {
      const description = isRecord(entry) ? text(entry.description, 200) : null;
      const quantity = isRecord(entry) && typeof entry.quantity === "number" && entry.quantity > 0 ? entry.quantity : null;
      return description && quantity !== null ? [{ description, quantity }] : [];
    }) : [],
  };
}

/** "Cortesia (fora da nota): 1 x Água", uma frase por item de cortesia. Lista vazia quando a conta não tem cortesia. */
export function courtesyLines(preview: Pick<NotePreview, "courtesyItems"> | null | undefined): string[] {
  return (preview?.courtesyItems ?? []).map(item => `Cortesia (fora da nota): ${item.quantity} x ${item.description}`);
}

function serverActions(raw: unknown): ServerAccountActions | null {
  if (!isRecord(raw)) return null;
  const flag = (value: unknown) => typeof value === "boolean" ? value : undefined;
  return { issue: flag(raw.issue), query: flag(raw.query), cancel: flag(raw.cancel), download: flag(raw.download) };
}

const MASKED_TAX_ID = { cpf: /^\*{3}\.\d{3}\.\d{3}-\*{2}$/, cnpj: /^\*{2}\.\d{3}\.\d{3}\/\d{4}-\*{2}$/ } as const;
/** Cliente da nota como a rota manda. Só aceita documento mascarado: número inteiro que chegasse aqui é descartado. */
export function normalizeNoteConsumer(raw: unknown): NoteConsumer | null {
  if (!isRecord(raw)) return null;
  const kind = oneOf(raw.kind, ["cpf", "cnpj"] as const);
  if (!kind || typeof raw.documentMasked !== "string" || !MASKED_TAX_ID[kind].test(raw.documentMasked)) return null;
  return { kind, documentMasked: raw.documentMasked, name: text(raw.name, 60) };
}
/** "EMPRESA SINTETICA LTDA (CNPJ **.444.777/0001-**)" ou "CPF ***.444.777-**": quem recebeu a nota de consumo. */
export function noteConsumerLabel(consumer: NoteConsumer): string {
  const labelled = `${consumer.kind === "cnpj" ? "CNPJ" : "CPF"} ${consumer.documentMasked}`;
  return consumer.name ? `${consumer.name} (${labelled})` : labelled;
}

function account(raw: unknown, index: number): ConsumptionAccountPanel | null {
  if (!isRecord(raw)) return null;
  const preview = normalizeNotePreview(raw.preview);
  const existing = isRecord(raw.preview) ? raw.preview.existing : null;
  const document = normalizeNoteDocument(raw.document) ?? normalizeNoteDocument(raw.existing) ?? normalizeNoteDocument(existing);
  const accountId = typeof raw.accountId === "string" && UUID.test(raw.accountId) ? raw.accountId.toLowerCase() : preview?.accountId ?? null;
  if (!accountId) return null;
  const informed = noteState(raw.state) ?? (document ? document.state : preview ? "pending" : "unavailable");
  // Nota emitida no ambiente de teste nunca aparece como "Emitida".
  const state = informed === "issued" && document?.status === "issued" && document.environment === "homologation" ? TEST_NOTE_STATE : informed;
  // Consumo lançado à mão: o cartão leva a descrição do lançamento, para a pessoa saber de qual consumo se trata.
  const manual = raw.source === "manual" || preview?.source === "manual";
  const title = manual ? text(raw.title, 60) : null;
  const suite = text(raw.label, 80) ?? text(raw.suiteLabel, 80) ?? preview?.suiteLabel ?? null;
  const label = manual ? `Consumo lançado à mão${title ? `: ${title}` : suite ? ` · ${suite}` : ""}` : suite ?? `Conta ${index + 1}`;
  const routeHref = safeAreaHref(raw.routeHref);
  return {
    accountId, label, state, preview, document, ...(manual ? { source: "manual" as const } : {}), ...(routeHref ? { routeHref } : {}),
    // O cliente só vale junto de uma nota que diz ter cliente.
    consumer: document?.consumerIdentified ? normalizeNoteConsumer(raw.consumer) : null,
    previewError: isRecord(raw.previewError) ? text(raw.previewError.message, 240) : null, serverActions: serverActions(raw.actions),
    routeMessage: text(raw.routeMessage, 400), routeWarning: text(raw.routeWarning, 400), cancellationXmlHref: safeAreaHref(raw.cancellationXmlHref),
  };
}

/** Duas contas da mesma suíte chegam com o mesmo nome: numera para a pessoa saber de qual está falando. */
function distinctLabels(accounts: ConsumptionAccountPanel[]): ConsumptionAccountPanel[] {
  const total = new Map<string, number>();
  for (const entry of accounts) total.set(entry.label, (total.get(entry.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return accounts.map(entry => {
    if ((total.get(entry.label) ?? 0) < 2) return entry;
    const position = (seen.get(entry.label) ?? 0) + 1;
    seen.set(entry.label, position);
    return { ...entry, label: `${entry.label} · conta ${position}` };
  });
}

const dateText = (value: unknown): string | null => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

function recipient(raw: unknown): Recipient | null {
  if (!isRecord(raw)) return null;
  const document = typeof raw.document === "string" ? raw.document.replace(/\D/g, "").slice(0, 14) : "";
  const phone = typeof raw.phone === "string" && /^\d{10,15}$/.test(raw.phone) ? raw.phone : "";
  return { document, name: text(raw.name, 150) ?? "", email: text(raw.email, 80) ?? "", ...(phone ? { phone } : {}) };
}

/** Composição do valor da nota de hospedagem. Partes que não somam o valor da nota não são mostradas. */
function lodgingBreakdown(raw: unknown, amountCents: number | null): LodgingBreakdown | null {
  if (!isRecord(raw) || amountCents === null) return null;
  const lodgingCents = cents(raw.lodgingCents); const extrasCents = integer(raw.extrasCents); const consumptionCents = cents(raw.consumptionCents);
  if (lodgingCents === null || extrasCents === null || consumptionCents === null || lodgingCents + extrasCents + consumptionCents !== amountCents) return null;
  return { lodgingCents, extrasCents, consumptionCents, combined: raw.combined === true };
}

function lodging(raw: unknown): LodgingNotePanel {
  const source = isRecord(raw) ? raw : {};
  // A linha da nota vem em lodging.invoice; os mesmos campos soltos em lodging também valem.
  const invoice = isRecord(source.invoice) ? source.invoice : null;
  const field = (name: string) => invoice && invoice[name] !== undefined ? invoice[name] : source[name];
  const id = invoice ? invoice.id : source.invoiceId;
  const revision = integer(field("revision"));
  const noteBlocks = blocks(source.blocks);
  // Sem estado legível a nota fica "indisponível": nunca "pendente" por falta de informação.
  const state = noteState(source.state) ?? "unavailable";
  // recipient: null = sem tomador identificado. Só vale como informação quando a rota conseguiu conferir a reserva.
  const conferred = source.available !== false && !noteBlocks.some(entry => entry.code === "SOURCE_UNAVAILABLE");
  const savedRecipient = !("recipient" in source) || !conferred ? null
    : source.recipient === null ? { document: "", name: "", email: "" } : recipient(source.recipient);
  const amountCents = cents(source.amountCents) ?? cents(invoice?.amountCents);
  return {
    state, status: oneOf(field("status"), INVOICE_STATES),
    invoiceId: typeof id === "string" && UUID.test(id) ? id.toLowerCase() : null,
    revision: revision !== null && revision >= 0 ? revision : 0,
    number: text(field("number"), 20), amountCents, issuedAt: text(field("issuedAt"), 40), breakdown: lodgingBreakdown(source.breakdown, amountCents),
    invoiceAmountCents: cents(invoice?.amountCents),
    scope: oneOf(field("scope"), ["total", "lodging_only"] as const), consumptionOutsideCents: cents(source.consumptionOutsideCents),
    includesConsumption: typeof source.includesConsumption === "boolean" ? source.includesConsumption : null,
    oldRule: typeof source.oldRule === "boolean" ? source.oldRule : null,
    recipient: savedRecipient, description: text(source.description, 1000),
    competence: dateText(source.competence), checkOutDate: dateText(source.checkOutDate),
    eligible: typeof source.eligible === "boolean" ? source.eligible : null,
    configured: typeof source.configured === "boolean" ? source.configured : null,
    xmlHref: safeAreaHref(source.xmlHref), manageHref: safeAreaHref(source.manageHref), blocks: noteBlocks,
    waiver: parseLodgingWaiver(source.waiver), canWaive: source.canWaive === true,
    ...(source.filesAvailable === false ? { filesAvailable: false } : {}),
    ...(source.external === true ? { external: true } : {}),
    cancelledNotes: Array.isArray(source.cancelledNotes) ? source.cancelledNotes.filter(isRecord)
      .map(entry => ({ number: text(entry.number, 20), cancelledAt: text(entry.cancelledAt, 40) }))
      .filter((entry): entry is { number: string; cancelledAt: string | null } => !!entry.number && /^\d{1,20}$/.test(entry.number)).slice(0, 10) : [],
  };
}

/** O titular da reserva vindo da rota; null quando ausente ou fora do formato. CPF só vale com os dígitos conferidos. */
export function reservationGuest(raw: unknown): ReservationGuest | null {
  if (!isRecord(raw)) return null;
  const name = text(raw.name, 150);
  if (!name) return null;
  const email = text(raw.email, 80);
  const fromGuestForm = raw.fromGuestForm === true;
  const cpf = typeof raw.cpf === "string" && (isValidCpf(raw.cpf) || (fromGuestForm && isValidCnpj(raw.cpf))) ? raw.cpf : null;
  const phone = typeof raw.phone === "string" && /^\d{10,15}$/.test(raw.phone) ? raw.phone : null;
  return { name, email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null, cpf, foreignDocument: !cpf && raw.foreignDocument === true,
    ...(phone ? { phone } : {}), ...(fromGuestForm ? { fromGuestForm } : {}) };
}

/**
 * Lê a resposta da rota de notas da reserva. Devolve null quando não é um JSON de sucesso reconhecível.
 * Aceita as contas em consumption.accounts ou em accounts, e a última NFC-e em document, existing ou preview.existing.
 */
export function normalizeReservationNotesPanel(raw: unknown): ReservationNotesPanelData | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  const consumption = isRecord(raw.consumption) ? raw.consumption : {};
  const list = Array.isArray(consumption.accounts) ? consumption.accounts : Array.isArray(raw.accounts) ? raw.accounts : null;
  if (!isRecord(raw.lodging) && !list) return null;
  const accounts = distinctLabels((list ?? []).flatMap((entry, index) => { const parsed = account(entry, index); return parsed ? [parsed] : []; }));
  const lost = (list?.length ?? 0) !== accounts.length;
  const consumptionBlocks = blocks(consumption.blocks);
  // Emissão de consumo desligada: um aviso só, no topo do cartão, quando as contas ainda não o trazem.
  const setupAlreadyExplained = [...consumptionBlocks, ...accounts.flatMap(entry => previewBlocks(entry.preview))].some(entry => SETUP_BLOCKS.includes(entry.code));
  if (consumption.issuanceReady === false && !setupAlreadyExplained)
    consumptionBlocks.push({ code: "ISSUANCE_DISABLED", message: "A emissão de notas de consumo ainda não está ligada no sistema." });
  const states = accounts.map(entry => entry.state);
  const derived = panelConsumptionState(states);
  const informed = noteState(consumption.state);
  // "Emitida" no cartão só vale se alguma conta tem nota emitida de verdade (as de teste não contam).
  const state = lost || !list ? "unavailable"
    : informed === "issued" && accounts.length > 0 && !states.includes("issued") ? derived : informed ?? derived;
  return {
    canWrite: raw.canWrite !== false && raw.canIssue !== false,
    guest: reservationGuest(raw.guest),
    lodging: lodging(raw.lodging),
    consumption: {
      state, accounts, blocks: consumptionBlocks, truncated: consumption.truncated === true,
      hasTestNote: consumption.hasTestNote === true || raw.hasTestNote === true,
      nfceProduction: typeof consumption.nfceProduction === "boolean" ? consumption.nfceProduction : null,
      environment: environment(consumption.environment) ?? environment(raw.environment)
        ?? accounts.map(entry => entry.preview?.environment ?? entry.document?.environment ?? null).find(Boolean) ?? null,
    },
  };
}

/** Estado do cartão de consumo a partir das contas: o que mais pede atenção vence; nota de teste nunca vira "emitida". */
export function panelConsumptionState(states: readonly NoteState[]): NoteState {
  for (const state of ["processing", "rejected", "pending", "cancelled", AWAITING_PAYMENT_STATE, "issued", TEST_NOTE_STATE, INCLUDED_IN_LODGING_STATE])
    if (states.includes(state)) return state;
  const other = states.find(entry => entry !== "not_applicable" && entry !== "unavailable");
  return other ?? (states.includes("unavailable") ? "unavailable" : "not_applicable");
}

/** Mensagem que a rota devolveu (message nas rotas novas, error na rota de hospedagem); senão, a frase padrão. */
export function fiscalFailureMessage(body: unknown, fallback: string): string {
  if (!isRecord(body)) return fallback;
  return text(body.message, 300) ?? text(body.error, 300) ?? fallback;
}

// ---------------------------------------------------------------------------------------------------------------
// O que o usuário digita
// ---------------------------------------------------------------------------------------------------------------

export type ConsumerCpfResult = { ok: true; cpf: string | null } | { ok: false; message: string };
/** "CPF na nota" é opcional: vazio = consumidor não identificado. Preenchido, precisa ser um CPF válido. */
export function parseConsumerCpf(input: string): ConsumerCpfResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: true, cpf: null };
  if (!/^[\d.\-\s]+$/.test(trimmed)) return { ok: false, message: "Digite só os números do CPF, ou deixe em branco." };
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length !== 11 || !validTaxDocument(digits)) return { ok: false, message: "CPF inválido. Confira os 11 números ou deixe em branco." };
  return { ok: true, cpf: digits };
}

/** Motivos do cancelamento da NFS-e no leiaute nacional (cMotivo): o código vai para o portal. */
export const LODGING_CANCEL_MOTIVES = [
  { code: "1", label: "Erro na emissão" },
  { code: "2", label: "Serviço não prestado" },
  { code: "9", label: "Outro motivo" },
] as const;
export type LodgingCancelCode = typeof LODGING_CANCEL_MOTIVES[number]["code"];
export const CANCEL_REASON_MIN = 15;
export const CANCEL_REASON_MAX = 255;
/** Motivo do cancelamento sem espaços sobrando; a SEFAZ exige de 15 a 255 caracteres. */
export function cleanCancelReason(input: string): string {
  return input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}
export function cancelReasonError(input: string): string | null {
  const length = cleanCancelReason(input).length;
  if (length < CANCEL_REASON_MIN) return `Explique o motivo com pelo menos ${CANCEL_REASON_MIN} caracteres (faltam ${CANCEL_REASON_MIN - length}).`;
  if (length > CANCEL_REASON_MAX) return `O motivo pode ter no máximo ${CANCEL_REASON_MAX} caracteres.`;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------------------------------------------

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatCents = (value: number | null | undefined, fallback = "A conferir") =>
  typeof value === "number" ? brl.format(value / 100) : fallback;
export function formatTaxDocument(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 11) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  if (digits.length === 14) return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  return value;
}
export const formatQuantity = (value: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(value);
export function formatDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" })
    .format(new Date(timestamp)) : null;
}

/** Para quem vai a nota de consumo, nas palavras da tela. */
export const consumerLabel = (cpf: string | null) => cpf ? `CPF ${formatTaxDocument(cpf)}` : "consumidor sem CPF na nota";
export const UNIDENTIFIED_RECIPIENT = "sem identificação de quem recebe";
/** Para quem vai a nota de hospedagem. Sem CPF/CNPJ e nome, a nota sai sem identificar quem recebe. */
export function recipientLabel(value: Recipient | null | undefined): string {
  return value?.document && value.name ? `${value.name} (${formatTaxDocument(value.document)})` : UNIDENTIFIED_RECIPIENT;
}
export const isTestEnvironment = (value: NfceEnvironment | null | undefined) => value === "homologation";
export const TEST_NOTE_WARNING = "Nota de teste — sem valor fiscal";

/** O que a tela diz de uma nota de verdade já emitida: ela vale. Nunca usado para nota de teste. */
export const OFFICIAL_NOTE_LABEL = "Nota oficial, com validade fiscal";
/** Nota de hospedagem emitida: a NFS-e só é emitida no ambiente de verdade do portal nacional. */
export const isOfficialLodgingNote = (lodging: Pick<LodgingNotePanel, "status">) => lodging.status === "issued";
/** Nota de consumo emitida no ambiente de verdade (produção). Nota de teste ou sem ambiente informado nunca é "oficial". */
export const isOfficialConsumptionNote = (document: Pick<NoteDocument, "status" | "environment"> | null | undefined) =>
  document?.status === "issued" && document.environment === "production";
/** "Protocolo 123 · 20/11/2026, 14:00": a autorização da SEFAZ de uma nota de consumo oficial; null quando a rota não trouxe nenhum dos dois. */
export function sefazAuthorizationText(document: Pick<NoteDocument, "status" | "environment" | "protocol" | "issuedAt"> | null | undefined): string | null {
  if (!document || !isOfficialConsumptionNote(document)) return null;
  const parts = [document.protocol ? `Protocolo ${document.protocol}` : null, formatDateTime(document.issuedAt)].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** O que entra em cada nota, em uma frase (sem ponto final, para a tela completar). */
export const LODGING_NOTE_CONTENTS = "Nota de hospedagem (NFS-e): diárias + extras lançados na reserva";
export const CONSUMPTION_NOTE_CONTENTS = "Nota de consumo (NFC-e): todo o consumo do bar e do frigobar";
/*
 * A regra das duas notas vale SEMPRE: o consumo nunca entra na nota de hospedagem. Com a nota de consumo desligada
 * ou em teste (nfceProduction === false), o consumo fica pendente até ela ser ligada; a tela diz isso.
 */
export const CONSUMPTION_WAITS_MESSAGE = "A nota de consumo de verdade ainda não está ligada: o consumo fica pendente até ela ser ligada e não entra na nota de hospedagem.";
/** Cabeçalho do painel "Hospedagem e consumo": a regra das duas notas. */
export const notesIntroText = (nfceProduction: boolean | null | undefined) =>
  `${LODGING_NOTE_CONTENTS}. ${CONSUMPTION_NOTE_CONTENTS}.${nfceProduction === false ? ` ${CONSUMPTION_WAITS_MESSAGE}` : ""}`;
/** Dica do cartão da nota de consumo: o que entra nela. */
export const consumptionContentsHint = (nfceProduction: boolean | null | undefined) =>
  `${CONSUMPTION_NOTE_CONTENTS}.${nfceProduction === false ? " Enquanto ela não está ligada de verdade, o consumo fica pendente." : ""}`;

export type NoteAmountLine = { label: string; value: string; /** A linha do valor da nota (a soma das outras). */ total?: boolean };
/**
 * "Hospedagem R$ X", "Extras R$ Y" e "Valor da nota R$ Z" (mais o consumo que sai dentro da nota, quando há).
 * Lista vazia quando a composição não veio ou não soma o valor mostrado: aí a tela mostra só o valor da nota.
 */
export function lodgingBreakdownLines(breakdown: LodgingBreakdown | null | undefined, amountCents: number | null | undefined): NoteAmountLine[] {
  if (!breakdown || typeof amountCents !== "number" || breakdown.lodgingCents + breakdown.extrasCents + breakdown.consumptionCents !== amountCents) return [];
  const extras = breakdown.combined && breakdown.extrasCents === 0 ? []
    : [{ label: breakdown.combined ? "Outros extras" : breakdown.extrasCents < 0 ? "Extras e descontos" : "Extras", value: formatCents(breakdown.extrasCents) }];
  return [
    { label: breakdown.combined ? "Hospedagem e extras" : "Hospedagem", value: formatCents(breakdown.lodgingCents) },
    ...extras,
    // Só nota ANTIGA tem consumo dentro: nota nova é sempre diárias + extras.
    ...(breakdown.consumptionCents > 0 ? [{ label: "Consumo dentro desta nota (nota antiga)", value: formatCents(breakdown.consumptionCents) }] : []),
    { label: "Valor da nota", value: formatCents(amountCents), total: true },
  ];
}
/**
 * Frase do cartão da nota de hospedagem: o que entra nela (sempre diárias + extras lançados na reserva), o consumo
 * que também entra quando há, e o consumo do aplicativo que fica de fora e sai na nota de consumo.
 */
export function lodgingContentsText(lodging: Pick<LodgingNotePanel, "scope" | "includesConsumption" | "consumptionOutsideCents" | "breakdown"> & Partial<Pick<LodgingNotePanel, "status">>): string {
  const outsideCents = typeof lodging.consumptionOutsideCents === "number" && lodging.consumptionOutsideCents > 0 ? lodging.consumptionOutsideCents : 0;
  // Nota que já foi para o portal (emitida, aguardando resposta ou cancelada): o que ela levou não muda mais.
  const sent = lodging.status === "issued" || lodging.status === "submitting" || lodging.status === "unknown" || lodging.status === "cancelled";
  // Nota ANTIGA com o consumo junto (modelo de antes da nota de consumo), já enviada: levou tudo e não muda mais.
  // Rascunho ou recusada gravada nesse modelo sai hoje só com diárias e extras: segue o caminho de baixo.
  if (lodging.scope === "total" && sent) return `${LODGING_NOTE_CONTENTS} + consumo da estadia (nota antiga).`;
  const inside = lodging.breakdown?.consumptionCents ?? 0;
  // Nota só de hospedagem ANTIGA, já enviada, que saiu com algum consumo dentro. Nota nova nunca leva consumo.
  const carried = sent && (lodging.includesConsumption === true || inside > 0)
    ? ` Esta é uma nota antiga, que saiu com consumo dentro${inside > 0 ? ` (${formatCents(inside)})` : ""}.` : "";
  const outside = outsideCents > 0 && !carried
    ? ` O consumo da reserva (${formatCents(outsideCents)}) fica fora desta nota e sai na nota de consumo, ao lado.` : "";
  return `${LODGING_NOTE_CONTENTS}.${carried}${outside}`;
}

/**
 * A frase única da confirmação: o que vai ser enviado, por quanto e para quem. Quem recebe vem pronto em target:
 * "Fulano (CNPJ 00.000.000/0000-00)", "CPF 000.000.000-00" ou "sem identificação".
 */
export function issueConfirmationSentence(input: { amountCents: number | null; target: string; test?: boolean }): string {
  const amount = typeof input.amountCents === "number" ? `de ${formatCents(input.amountCents)}` : "";
  const target = input.target.startsWith("sem identificação") ? `, ${input.target}` : ` para ${input.target}`;
  return (input.test
    ? `Você vai emitir uma nota de teste ${amount}${target}. Ela não tem valor fiscal.`
    : `Você vai emitir uma nota fiscal de verdade ${amount}${target}.`).replace(/ +,/g, ",").replace(/ {2,}/g, " ");
}
/** Frase de quando o valor recalculado no servidor é diferente do que a pessoa viu na confirmação. */
export function amountChangedMessage(amountCents: number | null): string {
  return typeof amountCents === "number" ? `O valor da nota mudou para ${formatCents(amountCents)}. Confira e confirme de novo.`
    : "O valor da nota mudou. Confira e confirme de novo.";
}

/**
 * Detalhamento do cartão da nota de consumo, no mesmo formato do da nota de hospedagem: "Itens (2)", a taxa de
 * serviço (fora da nota ou incluída nela) e "Valor da nota". Com a nota já enviada, o valor é o da nota; antes
 * disso, o da prévia. Lista vazia quando não há prévia nem nota.
 */
export function consumptionAmountLines(preview: NotePreview | null | undefined,
  note?: Pick<NoteDocument, "amountCents" | "serviceFeeCents" | "serviceFeeMode"> | null): NoteAmountLine[] {
  const source = note && note.amountCents !== null ? note : preview ?? null;
  const amountCents = source?.amountCents ?? null;
  if (!source || amountCents === null) return [];
  const fee = serviceFeeLine(source.serviceFeeCents, source.serviceFeeMode);
  // Os itens só entram quando fecham com o valor mostrado: conta que mudou depois da nota não é misturada com ela.
  const includedFee = source.serviceFeeMode === "voutro" ? source.serviceFeeCents : 0;
  const items = preview && preview.items.length && preview.productsCents + includedFee === amountCents
    ? [{ label: `Itens (${preview.items.length})`, value: formatCents(preview.productsCents) }] : [];
  return [...items, ...(fee ? [fee] : []), { label: "Valor da nota", value: formatCents(amountCents), total: true }];
}

export type NoteFact = { label: string; value: string; /** Número longo: letra de máquina. */ code?: boolean };
/** Identificação de uma nota já emitida (ou cancelada): número, data e hora e protocolo, quando houver. */
export function issuedNoteFacts(input: { prefix: "NFS-e" | "NFC-e"; number: string | number | null | undefined; issuedAt?: string | null; protocol?: string | null }): NoteFact[] {
  const number = input.number === null || input.number === undefined || input.number === "" ? null : String(input.number);
  const issued = formatDateTime(input.issuedAt);
  return [
    ...(number ? [{ label: "Número", value: `${input.prefix} ${number}` }] : []),
    ...(issued ? [{ label: "Emitida em", value: issued }] : []),
    ...(input.protocol ? [{ label: "Protocolo", value: input.protocol, code: true }] : []),
  ];
}

/** Linha da taxa de serviço na prévia: fora da nota (padrão) ou somada a ela. Sem taxa, não há linha. */
export function serviceFeeLine(feeCents: number, mode: NfceServiceFeeMode): { label: string; value: string } | null {
  if (feeCents <= 0) return null;
  return { label: mode === "voutro" ? "Taxa de serviço (incluída na nota)" : "Taxa de serviço (fora da nota)", value: formatCents(feeCents) };
}

/** Todos os bloqueios de uma prévia (da conta e dos produtos), sem repetir o mesmo aviso. */
export function previewBlocks(preview: NotePreview | null): NoteBlock[] {
  if (!preview) return [];
  const seen = new Set<string>();
  return [...preview.blocks, ...preview.items.flatMap(item => item.blocks)].filter(entry => {
    const key = `${entry.code}:${entry.productId ?? ""}:${entry.message}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

const PRODUCT_BLOCKS = ["PRODUCT_UNMAPPED", "PRODUCT_PENDING_REVIEW", "PRODUCT_CLASSIFICATION_INVALID"];
const SETUP_BLOCKS = ["ISSUANCE_DISABLED", "CONFIGURATION_MISSING"];
/** Onde resolver um bloqueio: o endereço que a rota mandou ou, para os casos conhecidos, a seção da área fiscal. */
export function blockLink(entry: NoteBlock): { href: string; label: string } | null {
  if (PRODUCT_BLOCKS.includes(entry.code)) return { href: entry.href ?? gestaoPath("/fiscal/produtos"), label: "Resolver em Produtos" };
  if (SETUP_BLOCKS.includes(entry.code)) return { href: entry.href ?? gestaoPath("/fiscal/situacao"), label: "Ver em Situação" };
  return entry.href ? { href: entry.href, label: "Resolver" } : null;
}

/**
 * Avisos da rota que NÃO impedem o botão único do painel: ele sempre prepara a nota de novo com os valores de
 * agora antes de enviar (resolve "dados mudaram" e "recusada"), e "em andamento" já tem o seu próprio botão.
 */
const LODGING_NOTICES_HANDLED_BY_PANEL = ["TOTAL_CHANGED", "INVOICE_REJECTED", "IN_PROGRESS"];
/** Bloqueios da nota de hospedagem: os da rota mais o que o painel sabe sozinho (check-out, emissão desligada). */
export function lodgingBlocks(lodging: LodgingNotePanel, checkoutPassed: boolean): NoteBlock[] {
  const list = lodging.blocks.filter(entry => !LODGING_NOTICES_HANDLED_BY_PANEL.includes(entry.code));
  const has = (code: string) => list.some(entry => entry.code === code);
  if ((lodging.eligible === false || (lodging.eligible === null && !checkoutPassed)) && !has("CHECKOUT_REQUIRED"))
    list.push({ code: "CHECKOUT_REQUIRED", message: "A nota de hospedagem só pode ser emitida depois do check-out." });
  if (lodging.configured === false && !has("ISSUANCE_DISABLED"))
    list.push({ code: "ISSUANCE_DISABLED", message: "A emissão de notas de hospedagem está desligada no sistema." });
  return list;
}

export type NoteActions = { issue: boolean; query: boolean; files: boolean; cancel: boolean };

/** Nota de hospedagem enviada (ou emitida) no modelo antigo, com o consumo junto: o consumo da reserva já está nela. */
export function lodgingAlreadyCoversConsumption(lodging: { state?: NoteState; status?: InvoiceState | null; scope?: "total" | "lodging_only" | null }): boolean {
  const sent = lodging.status ? lodging.status === "issued" || lodging.status === "submitting" || lodging.status === "unknown"
    : lodging.state === "issued" || lodging.state === "processing";
  return sent && lodging.scope === "total";
}
export const COVERED_BY_LODGING_MESSAGE = "Incluído na hospedagem (nota antiga): o consumo desta reserva já saiu na nota de hospedagem. Emitir também a nota de consumo cobraria imposto duas vezes. "
  + "Se essa nota de hospedagem for cancelada, o consumo volta a ficar pendente e a nota de consumo pode ser emitida.";
/**
 * Bloqueio que o painel aplica sozinho, mesmo que a rota ainda libere a conta: nota de hospedagem com o consumo
 * junto impede a nota de consumo de verdade. Em ambiente de teste a nota de consumo sai só como teste, sem
 * mexer na nota de hospedagem, e por isso continua liberada.
 */
export function consumptionCoveredByLodging(lodging: Parameters<typeof lodgingAlreadyCoversConsumption>[0], environment: NfceEnvironment | null | undefined): boolean {
  return lodgingAlreadyCoversConsumption(lodging) && environment !== "homologation";
}

/**
 * Conta lida no ambiente de TESTE: a nota de consumo de verdade ainda não pode sair (o consumo está pendente, ou já
 * saiu numa nota de hospedagem antiga), mas o servidor pode liberar uma nota de TESTE (sem valor fiscal, sem mexer
 * em nada). Só vale com a liberação explícita do servidor e só no ambiente de teste; em produção, nunca.
 */
export function testOnlyIssue(entry: ConsumptionAccountPanel): boolean {
  return (entry.state === INCLUDED_IN_LODGING_STATE || isOpenNoteState(entry.state)) && entry.preview?.environment === "homologation" && entry.serverActions?.issue === true;
}

/**
 * O que cada estado permite. Quem só consulta vê os arquivos, mas não emite, consulta a SEFAZ nem cancela.
 * O que o servidor informou em actions só restringe: nunca libera além do que o estado da conta permite. As exceções
 * são as consultas que o servidor pede: a de uma nota recusada (falta confirmar a recusa na SEFAZ) e a de uma nota
 * emitida (conferir um cancelamento que ficou sem resposta).
 * covered: a nota de hospedagem já levou o consumo (ver consumptionCoveredByLodging); nada de nota de consumo nova.
 */
export function consumptionAccountActions(entry: ConsumptionAccountPanel, canWrite: boolean, covered = false): NoteActions {
  const server = entry.serverActions ?? {};
  const status = entry.document?.status ?? null;
  const live = status === "issued" || status === "submitting" || status === "unknown";
  return {
    issue: canWrite && !covered && !live && (isOpenNoteState(entry.state) || testOnlyIssue(entry)) && entry.preview?.canIssue === true && server.issue !== false,
    query: canWrite && !!entry.document && (entry.state === "processing"
      || ((entry.state === "rejected" || status === "issued") && server.query === true)),
    files: !!entry.document && (status === "issued" || status === "cancelled") && server.download !== false,
    cancel: canWrite && status === "issued" && server.cancel !== false,
  };
}
export function lodgingActions(lodging: LodgingNotePanel, canWrite: boolean, blocked: boolean): NoteActions {
  const open = lodging.status === null || lodging.status === "draft" || lodging.status === "rejected" || lodging.status === "cancelled";
  return {
    // Sem o valor calculado não há o que confirmar: a pessoa precisa ver quanto vai sair na nota.
    // Cortesia 100% marcada: a nota não sai (o servidor também recusa) até alguém desfazer a cortesia.
    issue: canWrite && !blocked && open && !lodging.waiver && isOpenNoteState(lodging.state) && typeof lodging.amountCents === "number" && lodging.amountCents > 0,
    query: canWrite && lodging.state === "processing",
    files: !!lodging.invoiceId && (lodging.status === "issued" || lodging.status === "cancelled") && lodging.filesAvailable !== false,
    // Cancela no portal nacional pelo sistema. Nota emitida fora do sistema não: não há o XML dela aqui.
    cancel: canWrite && lodging.status === "issued" && lodging.external !== true,
  };
}
/** Botões da cortesia 100% no cartão de hospedagem: marcar (o servidor disse que pode) ou desfazer. */
export function lodgingWaiverPanelActions(lodging: Pick<LodgingNotePanel, "waiver" | "canWaive">, canWrite: boolean): { waive: boolean; unwaive: boolean } {
  return { waive: canWrite && !lodging.waiver && lodging.canWaive === true, unwaive: canWrite && !!lodging.waiver };
}
/** XML da nota de hospedagem: o caminho que a rota mandou ou, sem ele, a rota de XML da nota emitida. */
export function lodgingXmlHref(lodging: Pick<LodgingNotePanel, "xmlHref" | "invoiceId" | "status">): string | null {
  if (lodging.xmlHref) return lodging.xmlHref;
  return lodging.invoiceId && (lodging.status === "issued" || lodging.status === "cancelled")
    ? gestaoPath(`/api/reservations/invoices/${encodeURIComponent(lodging.invoiceId)}/xml`) : null;
}

/** A mesma frase da regra única (consumption-note-routing.ts) para o consumo com valor ajustado à mão. */
export const HAND_ADJUSTED_MESSAGE = "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens.";
/** Códigos de bloqueio que a frase do motivo (routeMessage) já explica: não aparecem duas vezes no cartão. */
const BLOCKS_EXPLAINED_BY_ROUTE = ["LOCAL_ADJUSTMENT", "MANUAL_ITEMS_REQUIRED", "ISSUANCE_DISABLED", "INCLUDED_IN_LODGING", "LODGING_NOTE_CHECK"];
/** Bloqueios da prévia que o cartão ainda precisa listar, além do motivo já dito em routeMessage. */
export function blocksBeyondRoute(entry: ConsumptionAccountPanel): NoteBlock[] {
  const all = previewBlocks(entry.preview);
  return entry.routeMessage ? all.filter(block => !BLOCKS_EXPLAINED_BY_ROUTE.includes(block.code)) : all;
}
/**
 * Link do motivo da pendência: Fiscal > Situação (nota desligada ou em teste) ou a seção de consumo da reserva
 * (onde se desfaz o ajuste à mão ou se cancela o lançamento à mão depois de lançar os produtos pelo aplicativo).
 */
export function routeLink(entry: ConsumptionAccountPanel): { href: string; label: string } | null {
  if (!entry.routeHref || !entry.routeMessage) return null;
  if (/\/fiscal\/situacao/.test(entry.routeHref)) return { href: entry.routeHref, label: "Ver em Fiscal > Situação" };
  const href = entry.routeHref.includes("#") ? entry.routeHref : `${entry.routeHref}#consumos`;
  return { href, label: entry.source === "manual" ? "Ver o lançamento à mão na reserva" : "Corrigir na reserva" };
}
/** Avisos que valem também com a nota já emitida: a conta mudou depois da emissão. */
export function issuedAccountWarnings(entry: ConsumptionAccountPanel): NoteBlock[] {
  return entry.document?.status === "issued" ? previewBlocks(entry.preview).filter(block => block.code === "ACCOUNT_CHANGED") : [];
}
/**
 * Frases de uma conta que ainda não tem nota de consumo: o MOTIVO da pendência (produtos não informados, valor
 * ajustado à mão, nota de consumo desligada ou em teste), a espera pelo pagamento, ou o consumo que já saiu numa
 * nota de hospedagem antiga. Vale o que a rota explicou; sem explicação, a frase padrão do estado.
 */
export function accountStateNotes(entry: ConsumptionAccountPanel): string[] {
  if (entry.document?.status === "issued") return [];
  const sentence = (value: string) => `${value.replace(/[.\s]+$/, "")}.`;
  // Avisos que não bloqueiam (conta antiga, forma de pagamento a escolher): o da prévia é o mais completo.
  const previewWarnings = entry.preview?.warnings ?? [];
  const routeWarning = entry.routeWarning;
  const warning = routeWarning && !previewWarnings.some(message => message.startsWith(routeWarning)) ? [sentence(routeWarning)] : [];
  // Conta pendente: o motivo que o servidor explicou (com o caminho em routeLink) e os avisos.
  if (isOpenNoteState(entry.state)) return [...(entry.routeMessage ? [sentence(entry.routeMessage)] : []), ...warning, ...previewWarnings];
  const fromRoute = previewBlocks(entry.preview).filter(block => !SETUP_BLOCKS.includes(block.code) && !PRODUCT_BLOCKS.includes(block.code))
    .map(block => block.message);
  if (entry.state === AWAITING_PAYMENT_STATE)
    return fromRoute.length ? fromRoute : ["Esta conta ainda não foi paga. A nota de consumo só pode ser emitida depois do pagamento."];
  if (entry.state === INCLUDED_IN_LODGING_STATE) {
    // Só histórico: a nota de hospedagem ANTIGA já levou este consumo. Consumo novo nunca chega aqui.
    return fromRoute.length ? fromRoute : [entry.routeMessage ? sentence(entry.routeMessage) : "Incluído na hospedagem (nota antiga). Este consumo já saiu na nota de hospedagem; não há nota de consumo a emitir."];
  }
  // "Não se aplica" com frase do servidor: conta paga com consumo ainda não lançada na reserva (não entra em nota nenhuma).
  if (entry.state === "not_applicable") return [entry.routeMessage ?? "Esta conta não tem consumo para nota."];
  return [];
}

// ---------------------------------------------------------------------------------------------------------------
// Pedidos às rotas
// ---------------------------------------------------------------------------------------------------------------

export type FiscalPostResult =
  | { ok: true; body: Record<string, unknown> }
  /**
   * answered=false: não houve resposta legível, então não dá para saber se o pedido chegou a ser processado.
   * body traz o que a rota mandou junto com a recusa (por exemplo, a nota que ficou recusada ou sem confirmação).
   */
  | { ok: false; answered: boolean; message: string; body: Record<string, unknown> | null };
export const UNCERTAIN_MESSAGE = "Não foi possível confirmar com o servidor. Confira a situação da nota antes de tentar de novo.";
/** Classifica a resposta de uma rota fiscal: sucesso só com HTTP 2xx e sem ok:false no corpo. */
export function classifyFiscalResponse(status: number, body: unknown, fallback: string): FiscalPostResult {
  const record = isRecord(body) ? body : null;
  if (status === 401) return { ok: false, answered: true, message: "Sua sessão expirou. Entre novamente e confira a situação da nota.", body: record };
  if (status >= 200 && status < 300 && record && record.ok !== false) return { ok: true, body: record };
  if (!record) return { ok: false, answered: false, message: status === 403 ? "Seu acesso não permite esta ação." : UNCERTAIN_MESSAGE, body: null };
  return { ok: false, answered: true, message: fiscalFailureMessage(record, status === 403 ? "Seu acesso não permite esta ação." : fallback), body: record };
}

/**
 * O servidor recusou porque o que seria emitido é diferente do que a pessoa viu na confirmação (valor da nota de
 * hospedagem ou conteúdo da conta de consumo). Nada foi enviado: a tela reabre a confirmação com o valor novo.
 * amountCents é o valor novo quando a rota o informou.
 */
export function amountChangeFromResult(result: FiscalPostResult): { amountCents: number | null; message: string | null } | null {
  if (result.ok || !result.answered || !result.body) return null;
  const code = text(result.body.code, 60);
  // Recusa que veio com uma nota junto não é "mudou antes de enviar": a nota existe e tem situação própria.
  if ((code !== "AMOUNT_CHANGED" && code !== "ACCOUNT_CHANGED") || isRecord(result.body.document)) return null;
  const amount = cents(result.body.amountCents);
  return { amountCents: amount !== null && amount > 0 ? amount : null, message: text(result.body.message, 300) };
}

/** Identificador do pedido de emissão, gerado no navegador: repetir o mesmo pedido nunca emite duas notas. */
export function newRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export type NoteFeedback = { tone: "success" | "pending" | "danger"; message: string };
/** O que dizer quando uma nota de teste foi aceita pela SEFAZ: nunca "emitida", que é palavra de nota de verdade. */
export const TEST_NOTE_DONE_MESSAGE = "Nota de teste registrada no ambiente de teste. Sem valor fiscal.";
export const UNREAD_FEEDBACK: NoteFeedback = { tone: "pending", message: "Pedido enviado, mas não foi possível reler a situação. Atualize a página antes de qualquer nova tentativa." };
/** O que dizer depois de um pedido, conforme o estado em que a nota ficou. */
export function feedbackForState(kind: "lodging" | "consumption", state: NoteState | null, detail: { test?: boolean; rejection?: string | null } = {}): NoteFeedback {
  const name = kind === "lodging" ? "Nota de hospedagem" : detail.test ? "Nota de consumo de teste" : "Nota de consumo";
  // Nota de teste nunca é anunciada em verde nem como "emitida": tom de aviso e frase própria.
  if (state === "issued" && detail.test) return { tone: "pending", message: TEST_NOTE_DONE_MESSAGE };
  if (state === "cancelled" && detail.test) return { tone: "pending", message: "Nota de teste cancelada no ambiente de teste." };
  // Nota de verdade emitida: a frase diz que ela vale.
  if (state === "issued") return { tone: "success", message: `${name} emitida. ${OFFICIAL_NOTE_LABEL}.` };
  if (state === "processing") return { tone: "pending", message: "A nota foi enviada, mas a confirmação ainda não chegou. Use “Consultar resultado” em instantes. Não envie de novo." };
  if (state === "rejected") return { tone: "danger", message: detail.rejection ? `A nota foi recusada: ${detail.rejection}` : "A nota foi recusada e não chegou a ser emitida. Revise os dados e tente de novo." };
  if (state === "cancelled") return { tone: "success", message: `${name} cancelada.` };
  return { tone: "pending", message: "Pedido concluído. Confira a situação da nota." };
}
/** A frase com que a rota anuncia uma nota de consumo emitida: "Nota de consumo nº 12 emitida." (o número é opcional). */
const ISSUE_ANNOUNCEMENT = /^Nota de consumo(?: n[º°o]\.? ?\d+)? emitida\.?$/i;
/**
 * Retorno de uma ação na nota de consumo: a frase que a rota mandou (já em português simples), com o tom do estado
 * em que a nota ficou. Sem frase da rota, vale a do painel. Nota de teste emitida sempre leva o aviso.
 */
export function consumptionFeedback(state: NoteState | null, detail: { serverMessage?: string | null; test?: boolean; rejection?: string | null;
  /** O pedido foi recusado (cancelamento que a SEFAZ não aceitou, conta que já tinha nota...): a frase é a da recusa. */ refused?: boolean } = {}): NoteFeedback {
  const base = feedbackForState("consumption", state, detail);
  const serverMessage = text(detail.serverMessage, 300);
  if (!serverMessage) return base;
  // Frase da rota que não fala em teste (servidor antigo) nunca é repetida para nota de teste: vale a do painel.
  const replace = detail.test && (state === "issued" || state === "cancelled") && !/teste/i.test(serverMessage);
  if (replace) return base;
  // Pedido recusado nunca aparece em verde nem ganha o aviso de nota oficial, mesmo que a nota continue emitida:
  // o que a pessoa pediu não aconteceu, e a frase é a da recusa.
  if (detail.refused) return { tone: base.tone === "success" ? "danger" : base.tone, message: serverMessage };
  // Nota de verdade emitida: a frase da rota ("Nota de consumo nº 12 emitida.") ganha o aviso de que ela vale.
  // Só a frase que anuncia a emissão, inteira: um aviso sobre outra ação que também termina em "emitida" (cancelamento
  // que a SEFAZ não aceitou: "... A nota continua emitida.") fica como veio.
  const official = state === "issued" && !detail.test && ISSUE_ANNOUNCEMENT.test(serverMessage);
  return { tone: base.tone, message: official ? `${serverMessage.replace(/[.\s]+$/, "")}. ${OFFICIAL_NOTE_LABEL}.` : serverMessage };
}

/** Retorno de uma ação na nota de consumo: a frase da rota, com o tom do estado em que a conta ficou depois de reler. */
export function accountActionFeedback(accountId: string, fresh: ReservationNotesPanelData | null, result: FiscalPostResult): NoteFeedback {
  const entry = fresh?.consumption.accounts.find(item => item.accountId === accountId);
  const returned = normalizeNoteDocument(result.body?.document);
  // Recusa sem nota junto (conta mudou, produto sem vínculo, sem permissão...): nada foi emitido; vale a frase da rota.
  if (!result.ok && !returned) return { tone: "danger", message: result.message };
  const note = entry?.document ?? returned;
  // No ambiente de teste o estado da conta continua sendo o real (a nota de teste não conta): quem diz o que
  // aconteceu com o pedido é a própria nota de teste.
  const state = note && isTestEnvironment(note.environment) ? note.state : entry?.state ?? note?.state ?? null;
  if (!state) return result.ok ? UNREAD_FEEDBACK : { tone: "danger", message: result.message };
  const test = isTestEnvironment(note?.environment ?? fresh?.consumption.environment);
  // Nota de teste aceita pela SEFAZ: tom de aviso (nunca verde) e frase que não diz "emitida".
  return consumptionFeedback(state === TEST_NOTE_STATE ? "issued" : state, {
    serverMessage: result.ok ? (typeof result.body.message === "string" ? result.body.message : null) : result.message,
    test: test || state === TEST_NOTE_STATE, rejection: note?.rejectionMessage, refused: !result.ok });
}
