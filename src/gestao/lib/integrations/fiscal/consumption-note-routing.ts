/**
 * REGRA ÚNICA do consumo nas notas. Só funções puras: sem banco, sem rede e sem "server-only".
 * É a mesma regra para a nota de hospedagem (NFS-e), a nota de consumo (NFC-e), os selos e as telas.
 *
 * DECISÃO DO DONO: o consumo NUNCA mais entra na nota de hospedagem. Todo consumo tem a sua nota de consumo, com o
 * botão "Emitir nota de consumo". Quando não dá para emitir, o consumo fica PENDENTE com o motivo e o caminho.
 *
 *  R1. A nota de hospedagem NOVA é sempre só de hospedagem ("lodging_only"): diárias + extras. Nenhum consumo (do
 *      aplicativo, lançado à mão, ajustado à mão, conta antiga, sem forma de pagamento) entra no valor nem no texto.
 *      A única exceção é HISTÓRICA: nota de hospedagem que já saiu no passado levando consumo dentro. O consumo dela
 *      aparece como "Incluído na hospedagem (nota antiga)" e a nota de consumo fica bloqueada, para o imposto não
 *      ser cobrado duas vezes. Se essa nota antiga for cancelada, o consumo volta a ficar pendente.
 *  R2. Motivos de pendência decididos aqui:
 *      e) consumo do aplicativo com valor ajustado à mão que não fecha com produtos de verdade;
 *      f) consumo lançado à mão sem os produtos (lançamentos antigos, de antes de 03/12/2026). Desde então o
 *         consumo à mão só se lança com produtos do cardápio, gravados na cobrança (local_items) pelo
 *         save_manual_consumption (supabase/gestao/06-gestao-consumo-produtos.sql), e a nota sai com eles. O
 *         caminho para um antigo é editá-lo e escolher os produtos.
 *      (produto sem vínculo e produto aguardando a contabilidade vêm da prévia da nota, com as frases daqui;
 *       conta ainda sem pagamento vira "aguardando pagamento".)
 *      d) conta paga sem forma de pagamento NÃO bloqueia: a confirmação da emissão pede a forma de pagamento.
 *      g) conta paga antes da data de início (FISCAL_NFCE_START_DATE) NÃO bloqueia: só ganha o aviso de conta antiga.
 *  R4. Nota de consumo desligada ou em teste: o consumo fica pendente com a frase própria. Nunca migra para a hospedagem.
 *  R5. DECISÃO DO DONO (14/12/2026): NUNCA sai nota de consumo (produção ou teste) de um valor que não tem o
 *      recebimento correspondente na reserva. A conta só tem nota quando a reserva tem a cobrança de consumo dela
 *      (ativa, na mesma reserva), com o MESMO valor da conta (a cobrança leva a taxa de 10% do bar; a nota pode
 *      deixá-la de fora, ver consumptionNoteBaseCents) e TODA recebida (distribuído >= valor). Vale também para o
 *      consumo lançado à mão. É conferido no servidor, na emissão (nfce-issuance.server.ts), e não só nas telas.
 *      Sem isso o consumo fica pendente (consumptionReceiptGate, RECEIPT_GATE_MESSAGES).
 *
 * Proteção: conta que já tem nota de consumo de PRODUÇÃO viva (enviando, aguardando ou emitida) vale pela nota dela.
 */
import type { InvoiceScope, InvoiceState } from "./invoice";
import { nfcePaymentForMethod } from "./nfce/payments";
import type { NfceDocumentStatus, NfceEnvironment, NoteState } from "./notes-contract";

type Env = Record<string, string | undefined>;

/** Como a nota de consumo está no servidor: valendo de verdade, em teste, ou desligada. */
export type NfceMode = "production" | "test" | "off";
export function nfceMode(env: Env = process.env): NfceMode {
  if (env.FISCAL_NFCE_ISSUANCE_ENABLED !== "true") return "off";
  return env.FISCAL_NFCE_ENVIRONMENT === "production" ? "production" : env.FISCAL_NFCE_ENVIRONMENT === "homologation" ? "test" : "off";
}
/** true só com a chave de emissão ligada E o ambiente em produção. */
export function nfceProductionActive(env: Env = process.env): boolean {
  return nfceMode(env) === "production";
}

const isoDayText = (value: string | undefined): string | null => {
  const text = (value ?? "").trim();
  if (!/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text)) return null;
  const parsed = new Date(`${text}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : null;
};
/**
 * Data de início da nota de consumo (AAAA-MM-DD, dia de calendário da pousada). Ela NÃO manda mais consumo para a
 * nota de hospedagem: conta paga antes desse dia só ganha o aviso "conta antiga". null = não informada ou inválida.
 */
export function nfceStartDate(env: Env = process.env): string | null {
  return isoDayText(env.FISCAL_NFCE_START_DATE);
}
/**
 * Texto do serviço gravado na nota de hospedagem. Desde a versão publicada em 29/11 às 19:07, toda nota que levou
 * consumo dentro saiu com LODGING_TEXT_WITH_CONSUMPTION, e a nota sem consumo, com LODGING_TEXT_WITHOUT_CONSUMPTION.
 * A regra nova nunca escreve o texto com consumo.
 */
export const LODGING_TEXT_WITH_CONSUMPTION = "incluindo extras e consumo da estadia";
export const LODGING_TEXT_WITHOUT_CONSUMPTION = "incluindo extras da estadia";
/**
 * Instante a partir do qual o texto "incluindo extras da estadia" prova que a nota NÃO levou consumo. Antes dele
 * (versão publicada em 29/11 às 17:40), a nota só de hospedagem saía com esse mesmo texto levando o consumo lançado ou
 * ajustado à mão. Tem folga depois da publicação de 19:07, para cobrir o tempo de subir a versão.
 */
export const LODGING_TEXT_RELIABLE_SINCE = "2026-11-29T22:30:00Z";
/** O que o texto do serviço de uma nota de hospedagem diz sobre o consumo. null = não deu para ler. */
export function lodgingTextMentionsConsumption(description: string | null | undefined): boolean | null {
  if (typeof description !== "string") return null;
  if (description.includes(LODGING_TEXT_WITH_CONSUMPTION)) return true;
  return description.includes(LODGING_TEXT_WITHOUT_CONSUMPTION) ? false : null;
}
/** Dia de calendário da pousada (UTC-3, sem horário de verão) de um instante ISO; null quando não dá para ler. */
export function pousadaDay(instant: string | null | undefined): string | null {
  const time = typeof instant === "string" ? Date.parse(instant) : Number.NaN;
  return Number.isFinite(time) ? new Date(time - 3 * 60 * 60 * 1000).toISOString().slice(0, 10) : null;
}

export type ConsumptionRoute = "consumption_note" | "lodging_note";
export type ConsumptionRouteReason =
  /** pode ter nota de consumo: nada da regra impede */
  | "ready"
  /** a conta já tem nota de consumo de produção viva */
  | "consumption_note_exists"
  /** R1 histórico: nota de hospedagem antiga ("total") que já saiu com o consumo dentro */
  | "lodging_note_total"
  /** R1 histórico: nota só de hospedagem emitida pela regra antiga, que levou este consumo dentro */
  | "lodging_note_legacy"
  /** R1 histórico: nota só de hospedagem antiga em que não dá para saber qual consumo ela levou (os valores não fecham) */
  | "lodging_note_check"
  /** R4: nota de consumo desligada */
  | "nfce_off"
  /** R4: nota de consumo em teste */
  | "nfce_test"
  /** e) valor ajustado à mão que não fecha com os produtos */
  | "adjusted_by_hand"
  /** f) consumo lançado à mão sem os produtos */
  | "manual_without_items"
  /** R5: a cobrança de consumo da reserva ainda não está toda recebida */
  | "receipt_pending";
/** Onde a pessoa resolve a pendência. A tela transforma em link. */
export type ConsumptionResolve = "fiscal_status" | "reservation";

/** Um item de consumo como fica gravado na cobrança (itens do aplicativo ou itens corrigidos à mão). */
export type RoutingChargeItem = { id?: unknown; category?: unknown; description?: unknown; quantity?: unknown; totalCents?: unknown; serviceChargeCents?: unknown };
/** O mínimo de uma cobrança da reserva (gestao.stay_charges) para decidir a rota. */
export type RoutingCharge = {
  /** id da cobrança: é a chave da nota de consumo do consumo lançado à mão. */
  id?: string | null;
  kind: string;
  source?: string | null;
  status: string;
  amountCents: number;
  /** Valor que veio do aplicativo; ausente = igual ao valor da cobrança. */
  sourceAmountCents?: number | null;
  /** Itens corrigidos à mão na reserva (ou os produtos de um consumo lançado à mão); presente = há itens próprios. */
  localItems?: readonly unknown[] | null;
  /** Itens como vieram do aplicativo. */
  sourceItems?: readonly unknown[] | null;
  /** "consumption-account:<id da conta>" nas cobranças importadas. */
  sourceKey?: string | null;
  /** R5: quanto do valor já foi recebido (recebimentos distribuídos à cobrança). Ausente = não lido (não decide). */
  distributedCents?: number | null;
};
export type RoutingLodgingInvoice = { status: InvoiceState; scope: InvoiceScope; number?: string | null;
  /** Valor da nota, quando conhecido. */ amountCents?: number | null; amount_cents?: number | string | null;
  /**
   * O texto do serviço gravado na nota fala em consumo (lodgingTextMentionsConsumption)? null ou ausente = não deu
   * para ler, e a nota é tratada como podendo ser antiga.
   */
  textMentionsConsumption?: boolean | null;
  /**
   * Instante em que a nota foi enviada (a emissão gravada no XML da nota; sem ela, a da DPS assinada). Nunca a última
   * gravação da linha. null ou ausente = não deu para ler.
   */
  sentAt?: string | null } | null | undefined;
/** O que o aplicativo diz do pagamento de uma conta (public.room_bills). */
export type RoutingBillFacts = {
  /** A conta está paga no aplicativo. */
  paid: boolean;
  /** Instante do pagamento; null = conta ainda sem pagamento (ou paga sem data). */
  paidAt: string | null;
  /** A forma de pagamento tem código para a nota de consumo. */
  paymentRecognized: boolean;
};
export type ConsumptionRoutingContext = {
  nfceProduction: boolean;
  /** Em teste ou desligada, quando se sabe. Sem informar, nfceProduction decide entre "production" e "off". */
  nfceMode?: NfceMode;
  /** Nota de hospedagem da reserva, quando existe. */
  lodgingInvoice?: RoutingLodgingInvoice;
  /** Chaves (id da conta, ou id da cobrança lançada à mão; minúsculas) com nota de consumo de PRODUÇÃO viva. */
  liveNfceAccountIds?: ReadonlySet<string>;
  /** Data de início da nota de consumo (nfceStartDate). Só serve para o aviso de conta antiga e para reconhecer nota antiga. */
  nfceStartDate?: string | null;
  /** Pagamento de cada conta (id em minúsculas), lido do aplicativo. Conta ausente = não lida. */
  billFacts?: ReadonlyMap<string, RoutingBillFacts>;
  /**
   * Quanto uma nota só de hospedagem valeria HOJE (diárias + extras, sem consumo nenhum). Só serve para conferir qual
   * consumo uma nota ANTIGA levou (oldLodgingNoteCoverage); nunca decide sozinho se a nota é antiga.
   */
  lodgingOnlyTodayCents?: number | null;
  /**
   * O que a nota só de hospedagem antiga da reserva levou, calculado com TODAS as cobranças da reserva
   * (oldLodgingNoteCoverage). Sem isto, a conta é feita só com a cobrança que está sendo decidida.
   */
  oldLodgingNote?: OldLodgingNoteCoverage;
};
/** Fatos de pagamento de uma conta no formato da regra. O código da forma de pagamento é o do mapa único (nfce/payments.ts). */
export function routingBillFacts(bill: { paid: boolean; paidAt: string | null; paymentMethod: string | null }): RoutingBillFacts {
  return { paid: bill.paid, paidAt: bill.paidAt, paymentRecognized: nfcePaymentForMethod(bill.paymentMethod) !== null };
}
export type ConsumptionRouteDecision = {
  route: ConsumptionRoute;
  reason: ConsumptionRouteReason;
  /** Frase curta do motivo para a tela; null quando não há o que explicar. */
  message: string | null;
  /** true = a nota de consumo de PRODUÇÃO desta conta não pode ser emitida agora por causa da regra. */
  nfceBlocked: boolean;
  /** Onde resolver, quando há pendência. */
  resolve: ConsumptionResolve | null;
  /** d) a conta foi paga sem forma de pagamento registrada: a confirmação da emissão pede a forma. */
  paymentChoiceRequired: boolean;
  /** g) aviso que não bloqueia (conta antiga). */
  warning: string | null;
};

export const INCLUDED_IN_OLD_LODGING_NOTE = "Incluído na hospedagem (nota antiga)";
/** R1 histórico: nota antiga em que os valores não fecham. Na dúvida, a nota de consumo fica bloqueada. */
export const OLD_LODGING_NOTE_CHECK_MESSAGE = "A nota de hospedagem antiga pode já ter levado este consumo. Confira os valores com a contabilidade antes de emitir a nota de consumo.";
/**
 * f) Consumo lançado à mão sem os produtos. O banco ainda não guarda produtos num lançamento à mão, então o caminho
 * é lançar os produtos pelo aplicativo de consumo (conta da suíte), que gera a nota de consumo, e cancelar o
 * lançamento à mão (para o hóspede não pagar duas vezes).
 */
/** R5: a cobrança existe, mas ainda não está toda recebida. */
export const RECEIPT_PENDING_MESSAGE = "Sem recebimento na reserva: a conta precisa estar paga e o recebimento lançado na reserva antes da nota.";
export const MANUAL_WITHOUT_ITEMS_MESSAGE = "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio.";
export const CONSUMPTION_ROUTE_MESSAGES: Record<ConsumptionRouteReason, string | null> = {
  ready: null,
  consumption_note_exists: null,
  lodging_note_total: INCLUDED_IN_OLD_LODGING_NOTE,
  lodging_note_legacy: INCLUDED_IN_OLD_LODGING_NOTE,
  lodging_note_check: OLD_LODGING_NOTE_CHECK_MESSAGE,
  nfce_off: "A nota de consumo está desligada",
  nfce_test: "A nota de consumo está em teste",
  adjusted_by_hand: "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens.",
  manual_without_items: MANUAL_WITHOUT_ITEMS_MESSAGE,
  receipt_pending: RECEIPT_PENDING_MESSAGE,
};
const CONSUMPTION_ROUTE_RESOLVE: Record<ConsumptionRouteReason, ConsumptionResolve | null> = {
  ready: null, consumption_note_exists: null, lodging_note_total: null, lodging_note_legacy: null, lodging_note_check: null,
  nfce_off: "fiscal_status", nfce_test: "fiscal_status", adjusted_by_hand: "reservation", manual_without_items: "reservation",
  receipt_pending: "reservation",
};
/** c) conta ainda sem pagamento. */
export const AWAITING_PAYMENT_MESSAGE = "Aguardando pagamento da conta";
/** d) conta paga sem forma de pagamento: não bloqueia, a confirmação pede a forma. */
export const PAYMENT_CHOICE_MESSAGE = "A conta foi paga sem a forma de pagamento registrada. Escolha a forma de pagamento ao emitir a nota.";
/** g) conta paga antes da data de início da nota de consumo: não bloqueia. */
export const OLD_ACCOUNT_WARNING = "Conta antiga: confira antes de emitir";
/** Nome do botão que emite a nota de consumo. */
export const ISSUE_CONSUMPTION_NOTE_LABEL = "Emitir nota de consumo";
/** a) produto sem vínculo aprovado. */
export const productUnlinkedMessage = (name: string) => `Falta vincular o produto ${name}`;
/** b) produto vinculado a um item que a contabilidade ainda não classificou. */
export const productAwaitingAccountantMessage = (name: string) => `Aguardando classificação da contabilidade: ${name}`;
/** Conta paga no aplicativo, com consumo, que ainda não foi lançada na reserva: não entra em nota nenhuma até ser lançada. */
export const UNCHARGED_PAID_ACCOUNT_MESSAGE = "Conta paga no aplicativo ainda não lançada na reserva. Lance o consumo na reserva para ele entrar nas notas.";
/** Frase do selo e do cartão para cada motivo; a de nota desligada/em teste já diz onde olhar. */
export function consumptionReasonSentence(reason: ConsumptionRouteReason | null | undefined): string | null {
  if (!reason) return null;
  const message = CONSUMPTION_ROUTE_MESSAGES[reason];
  return message && (reason === "nfce_off" || reason === "nfce_test") ? `${message}. Veja em Fiscal > Situação.` : message;
}

const ACCOUNT_SOURCE_KEY = /^consumption-account:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT_ITEM_ID = /^(minibar|pool_bar):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Consumo importado do aplicativo (conta de frigobar e bar). */
export function isImportedConsumption(charge: Pick<RoutingCharge, "kind" | "source">): boolean {
  return charge.kind === "consumption" && charge.source === "consumption_api";
}
/** Consumo lançado à mão na reserva. */
export function isManualConsumption(charge: Pick<RoutingCharge, "kind" | "source">): boolean {
  return charge.kind === "consumption" && charge.source !== "consumption_api";
}
/** Id da conta de consumo (minúsculas) de uma cobrança importada; null nas demais. */
export function consumptionChargeAccountId(charge: Pick<RoutingCharge, "sourceKey">): string | null {
  const match = ACCOUNT_SOURCE_KEY.exec(charge.sourceKey ?? "");
  return match ? match[1].toLowerCase() : null;
}
/**
 * Chave da nota de consumo de uma cobrança (minúsculas): a conta do aplicativo, para consumo importado; a própria
 * cobrança, para consumo lançado à mão. É o que fica em nfce_documents.account_id.
 */
export function consumptionNoteKey(charge: Pick<RoutingCharge, "id" | "kind" | "source" | "sourceKey">): string | null {
  if (isImportedConsumption(charge)) return consumptionChargeAccountId(charge);
  return charge.kind === "consumption" && typeof charge.id === "string" && UUID.test(charge.id) ? charge.id.toLowerCase() : null;
}
/** Valor diferente do que veio do aplicativo, ou itens corrigidos na reserva. */
export function isHandAdjustedCharge(charge: Pick<RoutingCharge, "amountCents" | "sourceAmountCents" | "localItems">): boolean {
  if (charge.localItems !== null && charge.localItems !== undefined) return true;
  return typeof charge.sourceAmountCents === "number" && charge.sourceAmountCents !== charge.amountCents;
}

/** Uma linha de produto pronta para a nota de consumo (o mesmo formato de RawNfceLine, de nfce-items.ts). */
export type ItemizedConsumptionLine = { category: "minibar" | "pool_bar"; productId: string; description: string; quantity: number; unitPriceCents: number };
/**
 * Os itens gravados na cobrança viram linhas de nota de consumo? Só quando TODOS são produtos de verdade (id
 * "minibar:<produto>" ou "pool_bar:<produto>"), com quantidade inteira, valor que divide certo pela quantidade e
 * soma igual ao valor da cobrança. Item que carrega taxa de serviço junto (bar com 10%) não serve: o valor dele não
 * é só do produto. null = não dá para emitir com estes itens.
 */
export function itemizedConsumptionLines(items: readonly unknown[] | null | undefined, expectedTotalCents: number,
  sourceItems?: readonly unknown[] | null): ItemizedConsumptionLine[] | null {
  if (!Array.isArray(items) || !items.length || !Number.isSafeInteger(expectedTotalCents) || expectedTotalCents < 1) return null;
  const withFee = new Set<string>();
  for (const raw of sourceItems ?? []) {
    const item = raw as RoutingChargeItem | null;
    if (item && typeof item.id === "string" && Number(item.serviceChargeCents) > 0) withFee.add(item.id.toLowerCase());
  }
  const lines: ItemizedConsumptionLine[] = [];
  let total = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const item = raw as RoutingChargeItem;
    const match = typeof item.id === "string" ? PRODUCT_ITEM_ID.exec(item.id) : null;
    const quantity = Number(item.quantity);
    const totalCents = Number(item.totalCents);
    if (!match || match[1].toLowerCase() !== item.category || typeof item.description !== "string" || !item.description.trim()
      || !Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents % quantity !== 0
      || Number(item.serviceChargeCents) > 0 || withFee.has((item.id as string).toLowerCase())) return null;
    total += totalCents;
    lines.push({ category: item.category as ItemizedConsumptionLine["category"], productId: match[2].toLowerCase(),
      description: item.description.trim(), quantity, unitPriceCents: totalCents / quantity });
  }
  return total === expectedTotalCents ? lines : null;
}

/**
 * Os produtos gravados numa cobrança (itens corrigidos à mão, senão os que vieram do aplicativo), só para saber QUAIS
 * produtos ela tem (ex.: conta só com taxa de rolha). null = sem itens, ou algum item que não é produto do cardápio.
 */
export function chargeProductLines(charge: Pick<RoutingCharge, "localItems" | "sourceItems">):
  { category: "minibar" | "pool_bar"; productId: string; totalCents: number }[] | null {
  const items = charge.localItems ?? charge.sourceItems;
  if (!Array.isArray(items) || !items.length) return null;
  const lines: { category: "minibar" | "pool_bar"; productId: string; totalCents: number }[] = [];
  for (const raw of items) {
    const item = raw as RoutingChargeItem | null;
    const match = item && typeof item.id === "string" ? PRODUCT_ITEM_ID.exec(item.id) : null;
    if (!match) return null;
    lines.push({ category: match[1].toLowerCase() as "minibar" | "pool_bar", productId: match[2].toLowerCase(), totalCents: Number(item!.totalCents) || 0 });
  }
  return lines;
}

/** Nota de hospedagem viva: emitida, ou enviada e ainda sem confirmação. */
export function lodgingNoteLive(invoice: RoutingLodgingInvoice): boolean {
  return !!invoice && (invoice.status === "issued" || invoice.status === "submitting" || invoice.status === "unknown");
}
/**
 * R1 histórico: nota de hospedagem antiga, com TODO o consumo dentro (scope "total"), emitida ou enviada e ainda sem
 * confirmação (pode ter sido registrada). Rascunho, recusada e cancelada não cobrem nada.
 */
export function lodgingNoteCoversConsumption(invoice: RoutingLodgingInvoice): boolean {
  return lodgingNoteLive(invoice) && (invoice!.scope === "total" || isExternalLodgingNote(invoice));
}
/**
 * Nota de hospedagem emitida FORA do sistema (reservas com check-out até 30/11/2026, registradas com o número
 * EXTERNAL_LODGING_NOTE_NUMBER). Decisão da direção em 14/12/2026: o consumo dessas reservas já foi tratado fora do
 * sistema, então conta como incluído na hospedagem e nunca vira nota de consumo.
 */
export const EXTERNAL_LODGING_NOTE_NUMBER = "EMITIDA-EXTERNA";
export function isExternalLodgingNote(invoice: RoutingLodgingInvoice): boolean {
  return !!invoice && invoice.status === "issued" && invoice.number === EXTERNAL_LODGING_NOTE_NUMBER;
}
const invoiceCents = (invoice: NonNullable<RoutingLodgingInvoice>): number | null => {
  const value = invoice.amountCents ?? (invoice.amount_cents === null || invoice.amount_cents === undefined ? null : Number(invoice.amount_cents));
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
/**
 * A nota SÓ de hospedagem viva pode ter saído pela regra antiga levando consumo dentro? A prova vem do que está
 * gravado NA nota, nunca do valor de hoje da reserva (que muda depois da emissão) nem da última gravação da linha:
 *  - texto do serviço com "incluindo extras e consumo da estadia": pode ter levado (é o texto das regras antigas);
 *  - texto "incluindo extras da estadia" e envio a partir de LODGING_TEXT_RELIABLE_SINCE: não levou consumo nenhum;
 *  - texto sem consumo enviado antes disso, ou texto/data que não deu para ler: pode ter levado.
 */
export function lodgingNoteMayCarryConsumption(invoice: RoutingLodgingInvoice): boolean {
  if (!lodgingNoteLive(invoice) || invoice!.scope !== "lodging_only" || isExternalLodgingNote(invoice)) return false;
  return invoice!.textMentionsConsumption !== false || !sentSinceReliableText(invoice!);
}
const sentSinceReliableText = (invoice: NonNullable<RoutingLodgingInvoice>): boolean => {
  const sent = typeof invoice.sentAt === "string" ? Date.parse(invoice.sentAt) : Number.NaN;
  return Number.isFinite(sent) && sent >= Date.parse(LODGING_TEXT_RELIABLE_SINCE);
};
/**
 * O que uma nota só de hospedagem ANTIGA levou dentro, conferido com todas as cobranças de consumo da reserva:
 *  - "none": a nota não é antiga, ou a sobra (valor da nota menos diárias e extras de hoje) é zero;
 *  - "covers": a sobra fecha EXATAMENTE com a soma do consumo que a regra antiga punha dentro (wasInsideLodgingOnlyNote);
 *    keys são as chaves (consumptionNoteKey) desse consumo. Sem o valor de hoje (selos), vale esse mesmo consumo;
 *  - "check": a sobra não fecha (desconto, extra novo, ajuste desfeito depois da emissão). Na dúvida, todo consumo
 *    sem nota de consumo viva fica bloqueado para conferência, em vez de liberado.
 */
export type OldLodgingNoteCoverage = { kind: "none" } | { kind: "covers"; keys: readonly string[] } | { kind: "check" };
export function oldLodgingNoteCoverage(invoice: RoutingLodgingInvoice, charges: readonly RoutingCharge[],
  context: Pick<ConsumptionRoutingContext, "billFacts" | "nfceStartDate" | "liveNfceAccountIds" | "lodgingOnlyTodayCents">): OldLodgingNoteCoverage {
  if (!lodgingNoteMayCarryConsumption(invoice)) return { kind: "none" };
  const open = charges.filter(charge => {
    if (charge.status !== "active" || charge.kind !== "consumption") return false;
    const key = consumptionNoteKey(charge);
    return !key || context.liveNfceAccountIds?.has(key) !== true;
  });
  const candidates = open.filter(charge => wasInsideLodgingOnlyNote(charge, context));
  const keys = candidates.flatMap(charge => { const key = consumptionNoteKey(charge); return key ? [key] : []; });
  const cents = invoiceCents(invoice!);
  if (cents === null || typeof context.lodgingOnlyTodayCents !== "number") return keys.length ? { kind: "covers", keys } : { kind: "none" };
  const leftover = cents - context.lodgingOnlyTodayCents;
  // Texto com consumo numa nota da versão de 19:07 em diante: ela levou consumo com certeza, então sobra zero não
  // prova nada (um extra novo pode ter coberto o consumo que ela levou).
  const surelyCarried = invoice!.textMentionsConsumption === true && sentSinceReliableText(invoice!);
  if (leftover === 0 && !surelyCarried) return { kind: "none" };
  const candidatesCents = candidates.reduce((sum, charge) => sum + charge.amountCents, 0);
  if (leftover > 0 && candidatesCents === leftover && keys.length === candidates.length) return { kind: "covers", keys };
  return open.length ? { kind: "check" } : { kind: "none" };
}
/** g) a conta foi paga antes do dia de início da nota de consumo. Sem data de início ou sem data de pagamento, não. */
export function paidBeforeNfceStart(facts: Pick<RoutingBillFacts, "paidAt"> | null | undefined, startDate: string | null | undefined): boolean {
  const day = pousadaDay(facts?.paidAt);
  return !!startDate && !!day && day < startDate;
}
/** d) conta paga sem forma de pagamento reconhecida (ou sem data de pagamento). */
export function paymentChoiceRequired(facts: RoutingBillFacts | null | undefined): boolean {
  return !!facts && facts.paid && !facts.paymentRecognized;
}
/**
 * O que a regra ANTIGA colocava dentro de uma nota só de hospedagem: consumo lançado à mão, ajustado à mão, conta
 * paga antes da data de início e conta sem forma de pagamento. Só serve para reconhecer o consumo de nota antiga.
 */
export function wasInsideLodgingOnlyNote(charge: RoutingCharge, context: Pick<ConsumptionRoutingContext, "billFacts" | "nfceStartDate">): boolean {
  if (!isImportedConsumption(charge)) return charge.kind === "consumption";
  if (isHandAdjustedCharge(charge)) return true;
  const accountId = consumptionChargeAccountId(charge);
  const facts = accountId ? context.billFacts?.get(accountId) : undefined;
  return paidBeforeNfceStart(facts, context.nfceStartDate) || (!!facts && facts.paid && (!facts.paymentRecognized || !facts.paidAt));
}

/** R5: a cobrança lida ainda não está toda recebida. Sem a leitura do recebido (ausente), não decide. */
const receiptMissing = (charge: Pick<RoutingCharge, "amountCents" | "distributedCents">): boolean =>
  typeof charge.distributedCents === "number" && !(charge.distributedCents >= charge.amountCents);

/** R5: por que a nota de consumo não pode sair por falta de recebimento. */
export type ConsumptionReceiptReason =
  /** a reserva não tem a cobrança de consumo desta conta (ou ela foi cancelada, ou está em outra reserva) */
  | "receipt_charge_missing"
  /** a cobrança existe, mas o recebimento distribuído a ela não cobre o valor */
  | "receipt_pending"
  /** a cobrança existe, mas o valor dela é diferente do valor da conta em que a nota se baseia */
  | "receipt_amount_mismatch";
export const RECEIPT_GATE_MESSAGES: Record<ConsumptionReceiptReason, string> = {
  receipt_charge_missing: "Sem recebimento na reserva: o consumo desta conta ainda não foi lançado na reserva. "
    + "A conta precisa estar paga e o recebimento lançado na reserva antes da nota.",
  receipt_pending: RECEIPT_PENDING_MESSAGE,
  receipt_amount_mismatch: "O valor do consumo lançado na reserva é diferente do valor da conta. "
    + "A nota só sai quando os dois são iguais e o recebimento cobre o valor.",
};
/** O mínimo de uma cobrança da reserva para a trava do recebimento. */
export type ReceiptGateCharge = { status: string; amountCents: number; distributedCents: number; reservationExternalId?: string | null };
/**
 * R5. A trava do recebimento: null = pode ter nota; senão, o motivo. baseCents é o valor da CONTA em que a nota se
 * baseia, com a taxa de serviço (consumptionNoteBaseCents). Com reservationExternalId, a cobrança tem de estar nessa
 * reserva. Cobrança ausente, cancelada ou de outra reserva = "receipt_charge_missing".
 */
export function consumptionReceiptGate(charge: ReceiptGateCharge | null | undefined,
  expected: { baseCents: number; reservationExternalId?: string | null }): ConsumptionReceiptReason | null {
  if (!charge || charge.status !== "active"
    || (expected.reservationExternalId !== undefined && charge.reservationExternalId !== expected.reservationExternalId)) return "receipt_charge_missing";
  if (!Number.isSafeInteger(expected.baseCents) || expected.baseCents < 1 || charge.amountCents !== expected.baseCents) return "receipt_amount_mismatch";
  if (!Number.isSafeInteger(charge.distributedCents) || charge.distributedCents < charge.amountCents) return "receipt_pending";
  return null;
}
/**
 * Valor da conta por trás de uma nota de consumo, que é o valor da cobrança na reserva: com taxa "excluded" a taxa
 * de 10% do bar fica fora da nota e é somada de volta (nota 70,00 + taxa 6,00 = cobrança 76,00); com "voutro" ela
 * já está dentro da nota (nota 106,80 com taxa 8,80 = cobrança 106,80).
 */
export function consumptionNoteBaseCents(note: { amountCents: number; serviceFeeCents: number; serviceFeeMode: string }): number {
  return note.amountCents + (note.serviceFeeMode === "voutro" ? 0 : Math.max(0, note.serviceFeeCents));
}

/** A situação de UMA cobrança de consumo ativa: tem nota de consumo (sempre), salvo o caso histórico da nota antiga. */
export function routeConsumptionCharge(charge: RoutingCharge, context: ConsumptionRoutingContext): ConsumptionRouteDecision {
  const accountId = consumptionChargeAccountId(charge);
  const facts = accountId ? context.billFacts?.get(accountId) : undefined;
  const extras = { paymentChoiceRequired: isImportedConsumption(charge) ? paymentChoiceRequired(facts) : true,
    warning: paidBeforeNfceStart(facts, context.nfceStartDate) ? OLD_ACCOUNT_WARNING : null };
  const decide = (route: ConsumptionRoute, reason: ConsumptionRouteReason, nfceBlocked: boolean): ConsumptionRouteDecision =>
    ({ route, reason, message: CONSUMPTION_ROUTE_MESSAGES[reason], nfceBlocked, resolve: CONSUMPTION_ROUTE_RESOLVE[reason],
      ...(route === "lodging_note" || reason === "consumption_note_exists" ? { paymentChoiceRequired: false, warning: null } : extras) });
  const key = consumptionNoteKey(charge);
  if (key && context.liveNfceAccountIds?.has(key)) return decide("consumption_note", "consumption_note_exists", false);
  // R1 histórico: a nota de hospedagem antiga já levou este consumo. Nunca dois impostos sobre o mesmo consumo.
  if (lodgingNoteCoversConsumption(context.lodgingInvoice)) return decide("lodging_note", "lodging_note_total", true);
  // Nota só de hospedagem antiga: vale o que está gravado nela, conferido com todas as cobranças da reserva.
  const old = context.oldLodgingNote ?? oldLodgingNoteCoverage(context.lodgingInvoice, [charge], context);
  if (old.kind === "covers" && key && old.keys.includes(key)) return decide("lodging_note", "lodging_note_legacy", true);
  if (old.kind === "check") return decide("consumption_note", "lodging_note_check", true);
  // R5: sem o recebimento completo na reserva, não há nota.
  if (receiptMissing(charge)) return decide("consumption_note", "receipt_pending", true);
  // f) consumo lançado à mão: só tem nota com os produtos informados.
  if (!isImportedConsumption(charge)) {
    if (!itemizedConsumptionLines(charge.localItems, charge.amountCents)) return decide("consumption_note", "manual_without_items", true);
  // e) valor ajustado à mão: só tem nota quando os itens ajustados são produtos de verdade e a soma fecha.
  } else if (isHandAdjustedCharge(charge) && !itemizedConsumptionLines(charge.localItems, charge.amountCents, charge.sourceItems))
    return decide("consumption_note", "adjusted_by_hand", true);
  // R4: desligada ou em teste, o consumo fica pendente. Nunca vai para a nota de hospedagem.
  const mode: NfceMode = context.nfceProduction ? "production" : context.nfceMode === "test" ? "test" : "off";
  if (mode !== "production") return decide("consumption_note", mode === "test" ? "nfce_test" : "nfce_off", true);
  return decide("consumption_note", "ready", false);
}

/**
 * Valor de uma nota de hospedagem NOVA: diárias + extras. Todo o consumo ativo fica de fora, sempre.
 * stayTotalCents é o total da estadia já com todo o consumo ativo somado.
 * consumptionOutsideCents (e importedConsumptionCents, o nome antigo) = consumo que fica FORA desta nota.
 */
export function lodgingNoteAmount(stayTotalCents: number, charges: readonly RoutingCharge[]) {
  const outsideCents = charges.filter(charge => charge.status === "active" && charge.kind === "consumption")
    .reduce((sum, charge) => sum + charge.amountCents, 0);
  return { scope: "lodging_only" as InvoiceScope, consumptionOutsideCents: outsideCents, importedConsumptionCents: outsideCents,
    amountCents: stayTotalCents - outsideCents };
}

/**
 * Valor que uma nota de hospedagem JÁ EMITIDA deveria ter hoje, conforme o scope dela: serve para avisar quando a
 * reserva mudou depois da emissão. "lodging_only" = diárias + extras, sem consumo nenhum. "total" (nota antiga) =
 * tudo, menos o consumo que tem nota de consumo viva.
 * Nota só de hospedagem ANTIGA (lodgingNoteMayCarryConsumption, com legacy.invoiceCents maior que diárias + extras):
 * ela saiu levando o consumo que a regra antiga colocava dentro dela, e esse consumo conta no valor esperado, para a
 * nota antiga não virar "diferença". Nota que não é antiga (legacy.mayCarryConsumption = false) vale só diárias + extras.
 */
export function lodgingNoteExpectedCents(scope: InvoiceScope, stayTotalCents: number, charges: readonly RoutingCharge[],
  liveNfceAccountIds?: ReadonlySet<string>,
  legacy: Pick<ConsumptionRoutingContext, "billFacts" | "nfceStartDate"> & { /** Valor da nota já emitida. */ invoiceCents?: number | null;
    /** A nota pode ser antiga, com consumo dentro (lodgingNoteMayCarryConsumption). Ausente = pode. */ mayCarryConsumption?: boolean } = {}): number {
  const consumption = charges.filter(charge => charge.status === "active" && charge.kind === "consumption");
  const hasOwnNote = (charge: RoutingCharge) => { const key = consumptionNoteKey(charge); return !!key && liveNfceAccountIds?.has(key) === true; };
  const sum = (list: readonly RoutingCharge[]) => list.reduce((total, charge) => total + charge.amountCents, 0);
  if (scope === "lodging_only") {
    const base = stayTotalCents - sum(consumption);
    if (legacy.mayCarryConsumption === false || typeof legacy.invoiceCents !== "number" || legacy.invoiceCents <= base) return base;
    return base + sum(consumption.filter(charge => !hasOwnNote(charge) && wasInsideLodgingOnlyNote(charge, legacy)));
  }
  return stayTotalCents - sum(consumption.filter(hasOwnNote));
}

export type ConsumptionAccountFacts = {
  /** Cobrança ATIVA de consumo (do aplicativo ou lançada à mão) na reserva; null quando não há. */
  charge: RoutingCharge | null;
  /** Todas as notas de consumo da conta, de qualquer ambiente e em qualquer ordem. */
  documents: readonly { status: NfceDocumentStatus; createdAt: string; environment?: NfceEnvironment }[];
  /**
   * Situação da conta no aplicativo, quando foi lida: "open" e "closed_pending_payment" = ainda sem pagamento.
   * null/ausente = não lida (vale como paga, que é o que a cobrança ativa normalmente indica).
   */
  accountStatus?: "open" | "closed_pending_payment" | "paid" | null;
  /** A conta tem consumo lançado no aplicativo. Só importa quando ainda não há cobrança na reserva. */
  hasConsumption?: boolean;
};
export type ConsumptionAccountState = {
  /** null = a conta não conta para a nota (sem cobrança, sem nota viva e sem consumo aguardando pagamento). */
  state: NoteState | null;
  route: ConsumptionRoute | null;
  reason: ConsumptionRouteReason | null;
  /** Motivo da pendência, em frase curta. */
  message: string | null;
  resolve: ConsumptionResolve | null;
  paymentChoiceRequired: boolean;
  warning: string | null;
  /** Existe nota de TESTE (homologação) emitida para esta conta. Nunca conta como emitida. */
  hasTestNote: boolean;
};

/**
 * Estado de UMA conta de consumo (ou de um consumo lançado à mão): a única fonte para o painel, o selo do topo, a
 * lista e o mapa. Só nota de PRODUÇÃO define o estado real; nota de teste só acende hasTestNote.
 * "included_in_lodging" só existe para o consumo de nota de hospedagem ANTIGA (R1 histórico).
 */
export function consumptionAccountState(facts: ConsumptionAccountFacts, context: ConsumptionRoutingContext): ConsumptionAccountState {
  const real = facts.documents.filter(document => document.environment !== "homologation");
  const hasTestNote = facts.documents.some(document => document.environment === "homologation" && document.status === "issued");
  const result = (state: NoteState | null, decision: ConsumptionRouteDecision | null = null, message: string | null = decision?.message ?? null): ConsumptionAccountState =>
    ({ state, route: decision?.route ?? null, reason: decision?.reason ?? null, message, resolve: decision?.resolve ?? null,
      paymentChoiceRequired: decision?.paymentChoiceRequired ?? false, warning: decision?.warning ?? null, hasTestNote });
  if (real.some(document => document.status === "issued")) return result("issued");
  if (real.some(document => document.status === "submitting" || document.status === "unknown")) return result("processing");
  const unpaid = facts.accountStatus === "open" || facts.accountStatus === "closed_pending_payment";
  // Conta paga ainda não lançada na reserva não conta para o estado (null): os selos não a enxergam e o cartão da
  // conta mostra o mesmo estado da reserva, com a frase UNCHARGED_PAID_ACCOUNT_MESSAGE e o caminho para lançar.
  if (!facts.charge || facts.charge.status !== "active") return result(unpaid && facts.hasConsumption === true ? "awaiting_payment" : null,
    null, unpaid && facts.hasConsumption === true ? AWAITING_PAYMENT_MESSAGE : null);
  const decision = routeConsumptionCharge(facts.charge, context);
  if (decision.route === "lodging_note") return result("included_in_lodging", decision);
  // c) antes do pagamento não há o que emitir.
  if (unpaid) return result("awaiting_payment", decision, AWAITING_PAYMENT_MESSAGE);
  const latest = [...real].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  if (!latest) return result("pending", decision);
  return result(latest.status === "rejected" ? "rejected" : "cancelled", decision);
}
