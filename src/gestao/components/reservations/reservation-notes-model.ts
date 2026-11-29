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
 *       state: NoteState,                       // obrigatório; sem ele o cartão fica "indisponível"
 *       invoice?: { id, status, revision, number, amountCents, scope } | null,   // linha de reservation_invoices
 *                                               //   (os mesmos campos também são aceitos soltos: invoiceId, status, revision...)
 *       amountCents?: number | null,            // valor emitido ou, antes disso, o valor que SERÁ emitido (regra D4)
 *       consumptionOutsideCents?: number | null,// consumo que fica fora desta nota (sai na nota de consumo)
 *       recipient?: { document, name, email? } | null,   // tomador salvo; null = sem tomador identificado
 *       description?: string,                   // texto do serviço (só na área "Detalhes")
 *       eligible?: boolean, configured?: boolean,        // check-out já passou / emissão ligada (ou via blocks)
 *       manageHref?: string, xmlHref?: string,  // caminhos internos: tela fiscal da reserva e XML da NFS-e, se houver
 *       blocks?: { code, message, href? }[] },
 *     consumption: {
 *       state?: NoteState, environment?: NfceEnvironment, issuanceReady?: boolean, truncated?: boolean, blocks?: [...],
 *       accounts: Array<{ accountId: string, suiteLabel?: string (ou label), state?: NoteState,
 *         preview?: NfceIssuePreview | null,    // obrigatória para liberar "Emitir nota" (canIssue e bloqueios vêm dela)
 *         previewError?: { code, message } | null,
 *         document?: NfceDocumentSummary | null,// última NFC-e da conta (também aceito em existing ou preview.existing)
 *         actions?: { issue, query, cancel, download }   // o que o servidor permite; o painel nunca libera além disso
 *       }> } }
 * Erro: { ok: false, code, message } com message em português simples (mostrada como veio).
 */
import { validTaxDocument, type InvoiceState, type Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import {
  consumptionNoteState, nfceDocumentState,
  type NfceDocumentStatus, type NfceEnvironment, type NfceServiceFeeMode, type NoteState,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
import { gestaoPath } from "@/gestao/lib/base-path";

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
};
/** O que o servidor disse que esta conta permite; ausente = não informado. */
export type ServerAccountActions = { issue?: boolean; query?: boolean; cancel?: boolean; download?: boolean };
export type ConsumptionAccountPanel = {
  accountId: string;
  label: string;
  state: NoteState;
  preview: NotePreview | null;
  /** Frase do servidor quando não foi possível montar a prévia. */
  previewError?: string | null;
  document: NoteDocument | null;
  serverActions?: ServerAccountActions | null;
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
  scope: "total" | "lodging_only" | null;
  /** Consumo do bar e do frigobar que fica fora desta nota; null quando a rota não informou. */
  consumptionOutsideCents?: number | null;
  /** Tomador salvo (campos vazios = sem tomador identificado); null quando a rota não informou. */
  recipient: Recipient | null;
  /** Texto do serviço que vai na nota (área "Detalhes"). */
  description: string | null;
  /** true/false quando a rota informou; null = não informado (o servidor confere de qualquer jeito). */
  eligible: boolean | null;
  configured: boolean | null;
  xmlHref: string | null;
  /** Tela da área fiscal com o histórico desta nota. */
  manageHref?: string | null;
  blocks: NoteBlock[];
};
export type ReservationNotesPanelData = {
  /** false = a sessão só consulta. Ausente na resposta = true (a rota de emissão recusa quem não pode). */
  canWrite: boolean;
  lodging: LodgingNotePanel;
  consumption: {
    state: NoteState;
    environment: NfceEnvironment | null;
    accounts: ConsumptionAccountPanel[];
    blocks: NoteBlock[];
    /** true quando a reserva tem mais contas de consumo do que a rota devolveu. */
    truncated?: boolean;
  };
};

// ---------------------------------------------------------------------------------------------------------------
// Leitura tolerante
// ---------------------------------------------------------------------------------------------------------------

const NOTE_STATES: readonly NoteState[] = ["issued", "pending", "not_applicable", "processing", "rejected", "cancelled", "unavailable"];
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
    id, status, state: nfceDocumentState(status), environment: environment(raw.environment),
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
  return {
    accountId: raw.accountId.toLowerCase(), environment: environment(raw.environment), suiteLabel: text(raw.suiteLabel, 80), items,
    productsCents: cents(raw.productsCents) ?? items.reduce((sum, item) => sum + item.totalCents, 0),
    serviceFeeCents: cents(raw.serviceFeeCents) ?? 0, serviceFeeMode: feeMode(raw.serviceFeeMode), amountCents,
    paidCents: cents(raw.paidCents), paymentLabel: payment, paidAt: text(raw.paidAt, 40), blocks: accountBlocks,
    canIssue: raw.canIssue === true && !unreadable && !accountBlocks.length && items.length > 0 && items.every(item => !item.blocks.length),
    accountVersion: cents(raw.accountVersion), itemsHash: typeof raw.itemsHash === "string" && /^[0-9a-f]{64}$/i.test(raw.itemsHash) ? raw.itemsHash : null,
  };
}

function serverActions(raw: unknown): ServerAccountActions | null {
  if (!isRecord(raw)) return null;
  const flag = (value: unknown) => typeof value === "boolean" ? value : undefined;
  return { issue: flag(raw.issue), query: flag(raw.query), cancel: flag(raw.cancel), download: flag(raw.download) };
}

function account(raw: unknown, index: number): ConsumptionAccountPanel | null {
  if (!isRecord(raw)) return null;
  const preview = normalizeNotePreview(raw.preview);
  const existing = isRecord(raw.preview) ? raw.preview.existing : null;
  const document = normalizeNoteDocument(raw.document) ?? normalizeNoteDocument(raw.existing) ?? normalizeNoteDocument(existing);
  const accountId = typeof raw.accountId === "string" && UUID.test(raw.accountId) ? raw.accountId.toLowerCase() : preview?.accountId ?? null;
  if (!accountId) return null;
  const state = oneOf(raw.state, NOTE_STATES) ?? (document ? document.state : preview ? "pending" : "unavailable");
  return {
    accountId, label: text(raw.label, 80) ?? text(raw.suiteLabel, 80) ?? preview?.suiteLabel ?? `Conta ${index + 1}`, state, preview, document,
    previewError: isRecord(raw.previewError) ? text(raw.previewError.message, 240) : null, serverActions: serverActions(raw.actions),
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

function recipient(raw: unknown): Recipient | null {
  if (!isRecord(raw)) return null;
  const document = typeof raw.document === "string" ? raw.document.replace(/\D/g, "").slice(0, 14) : "";
  return { document, name: text(raw.name, 150) ?? "", email: text(raw.email, 80) ?? "" };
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
  const state = oneOf(source.state, NOTE_STATES) ?? "unavailable";
  // recipient: null = sem tomador identificado. Só vale como informação quando a rota conseguiu conferir a reserva.
  const conferred = source.available !== false && !noteBlocks.some(entry => entry.code === "SOURCE_UNAVAILABLE");
  const savedRecipient = !("recipient" in source) || !conferred ? null
    : source.recipient === null ? { document: "", name: "", email: "" } : recipient(source.recipient);
  return {
    state, status: oneOf(field("status"), INVOICE_STATES),
    invoiceId: typeof id === "string" && UUID.test(id) ? id.toLowerCase() : null,
    revision: revision !== null && revision >= 0 ? revision : 0,
    number: text(field("number"), 20), amountCents: cents(source.amountCents) ?? cents(invoice?.amountCents),
    scope: oneOf(field("scope"), ["total", "lodging_only"] as const), consumptionOutsideCents: cents(source.consumptionOutsideCents),
    recipient: savedRecipient, description: text(source.description, 1000),
    eligible: typeof source.eligible === "boolean" ? source.eligible : null,
    configured: typeof source.configured === "boolean" ? source.configured : null,
    xmlHref: safeAreaHref(source.xmlHref), manageHref: safeAreaHref(source.manageHref), blocks: noteBlocks,
  };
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
  const meaningful = states.filter(entry => entry !== "not_applicable" && entry !== "unavailable");
  const state = lost || !list ? "unavailable"
    : oneOf(consumption.state, NOTE_STATES)
      ?? (meaningful.length ? consumptionNoteState(meaningful) : states.includes("unavailable") ? "unavailable" : "not_applicable");
  return {
    canWrite: raw.canWrite !== false && raw.canIssue !== false,
    lodging: lodging(raw.lodging),
    consumption: {
      state, accounts, blocks: consumptionBlocks, truncated: consumption.truncated === true,
      environment: environment(consumption.environment) ?? environment(raw.environment)
        ?? accounts.map(entry => entry.preview?.environment ?? entry.document?.environment ?? null).find(Boolean) ?? null,
    },
  };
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
/** Para quem vai a nota de hospedagem. Sem CPF/CNPJ e nome, a nota sai sem tomador identificado. */
export function recipientLabel(value: Recipient | null | undefined): string {
  return value?.document && value.name ? `${value.name} (${formatTaxDocument(value.document)})` : "tomador não identificado";
}
export const isTestEnvironment = (value: NfceEnvironment | null | undefined) => value === "homologation";
export const TEST_NOTE_WARNING = "Nota de teste — sem valor fiscal";

/** A frase única da confirmação: o que vai ser enviado, por quanto e para quem. */
export function issueConfirmationSentence(input: { amountCents: number | null; target: string; test?: boolean }): string {
  const amount = typeof input.amountCents === "number" ? `de ${formatCents(input.amountCents)} ` : "";
  return input.test
    ? `Você vai emitir uma nota de teste ${amount}para ${input.target}. Ela não tem valor fiscal.`
    : `Você vai emitir uma nota fiscal de verdade ${amount}para ${input.target}.`;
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
/**
 * O que cada estado permite. Quem só consulta vê os arquivos, mas não emite, consulta a SEFAZ nem cancela.
 * O que o servidor informou em actions só restringe: nunca libera além do que o estado da conta permite. A exceção
 * é a consulta de uma nota recusada, que o servidor pede quando ainda falta confirmar a recusa na SEFAZ.
 */
export function consumptionAccountActions(entry: ConsumptionAccountPanel, canWrite: boolean): NoteActions {
  const server = entry.serverActions ?? {};
  const live = entry.document && (entry.document.status === "issued" || entry.document.status === "submitting" || entry.document.status === "unknown");
  return {
    issue: canWrite && !live && (entry.state === "pending" || entry.state === "rejected" || entry.state === "cancelled")
      && entry.preview?.canIssue === true && server.issue !== false,
    query: canWrite && !!entry.document && (entry.state === "processing" || (entry.state === "rejected" && server.query === true)),
    files: !!entry.document && (entry.document.status === "issued" || entry.document.status === "cancelled") && server.download !== false,
    cancel: canWrite && entry.document?.status === "issued" && server.cancel !== false,
  };
}
export function lodgingActions(lodging: LodgingNotePanel, canWrite: boolean, blocked: boolean): NoteActions {
  const open = lodging.status === null || lodging.status === "draft" || lodging.status === "rejected" || lodging.status === "cancelled";
  return {
    issue: canWrite && !blocked && open && (lodging.state === "pending" || lodging.state === "rejected" || lodging.state === "cancelled"),
    query: canWrite && lodging.state === "processing",
    files: !!lodging.invoiceId && (lodging.status === "issued" || lodging.status === "cancelled"),
    // A nota de hospedagem é cancelada no portal nacional; aqui só se confere se o cancelamento já consta.
    cancel: canWrite && lodging.status === "issued",
  };
}

/** Nota de hospedagem antiga (modelo "total") já levou o consumo junto: avisar antes de emitir a nota de consumo. */
export function lodgingAlreadyCoversConsumption(lodging: { state: NoteState; scope?: "total" | "lodging_only" | null }): boolean {
  return lodging.state === "issued" && lodging.scope === "total";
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

/** Identificador do pedido de emissão, gerado no navegador: repetir o mesmo pedido nunca emite duas notas. */
export function newRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export type NoteFeedback = { tone: "success" | "pending" | "danger"; message: string };
/** O que dizer depois de um pedido, conforme o estado em que a nota ficou. */
export function feedbackForState(kind: "lodging" | "consumption", state: NoteState | null, detail: { test?: boolean; rejection?: string | null } = {}): NoteFeedback {
  const name = kind === "lodging" ? "Nota de hospedagem" : detail.test ? "Nota de consumo de teste" : "Nota de consumo";
  if (state === "issued") return { tone: "success", message: detail.test ? `${name} emitida. Ela não tem valor fiscal.` : `${name} emitida.` };
  if (state === "processing") return { tone: "pending", message: "A nota foi enviada, mas a confirmação ainda não chegou. Use “Consultar resultado” em instantes. Não envie de novo." };
  if (state === "rejected") return { tone: "danger", message: detail.rejection ? `A nota foi recusada: ${detail.rejection}` : "A nota foi recusada e não chegou a ser emitida. Revise os dados e tente de novo." };
  if (state === "cancelled") return { tone: "success", message: `${name} cancelada.` };
  return { tone: "pending", message: "Pedido concluído. Confira a situação da nota." };
}
/**
 * Retorno de uma ação na nota de consumo: a frase que a rota mandou (já em português simples), com o tom do estado
 * em que a nota ficou. Sem frase da rota, vale a do painel. Nota de teste emitida sempre leva o aviso.
 */
export function consumptionFeedback(state: NoteState | null, detail: { serverMessage?: string | null; test?: boolean; rejection?: string | null } = {}): NoteFeedback {
  const base = feedbackForState("consumption", state, detail);
  const serverMessage = text(detail.serverMessage, 300);
  if (!serverMessage) return base;
  const warn = detail.test && state === "issued" && !/teste/i.test(serverMessage);
  return { tone: base.tone, message: warn ? `${serverMessage} É uma nota de teste, sem valor fiscal.` : serverMessage };
}
