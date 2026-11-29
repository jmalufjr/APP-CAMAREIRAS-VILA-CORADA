/**
 * REGRA ÚNICA de "em qual nota o consumo sai". Só funções puras: sem banco, sem rede e sem "server-only".
 * É a mesma regra para a nota de hospedagem (NFS-e), a nota de consumo (NFC-e), os selos e as telas.
 *
 *  a) Nota de consumo NÃO ligada em produção (chave desligada, ou ambiente diferente de produção): nada muda em
 *     relação a antes. O consumo importado do aplicativo continua dentro da nota de hospedagem ("total") e aparece
 *     como "Incluído na hospedagem". Em ambiente de teste a nota de consumo pode ser emitida como TESTE, sem tirar
 *     nada da nota de hospedagem.
 *  b) Nota de consumo ligada em produção: o consumo importado sai na nota de consumo e a nota de hospedagem nova
 *     é só de hospedagem ("lodging_only").
 *  c) Reserva cuja nota de hospedagem já saiu com o consumo dentro (scope "total", emitida ou aguardando
 *     confirmação): o consumo dela já está coberto. A nota de consumo fica BLOQUEADA. Se essa nota de hospedagem for
 *     cancelada (ou recusada), a regra volta a valer normalmente.
 *  d) Consumo importado com valor corrigido à mão (valor diferente do aplicativo, ou itens corrigidos): não vai
 *     para a nota de consumo; continua na nota de hospedagem.
 *  e) Consumo lançado à mão, sem itens: sempre na nota de hospedagem.
 *
 * Proteção extra, nos dois sentidos: conta que já tem nota de consumo de PRODUÇÃO viva (enviando, aguardando ou
 * emitida) nunca volta para a nota de hospedagem, mesmo que a chave seja desligada depois.
 *
 * Casos que a regra também fecha:
 *  f) Nota de hospedagem viva que saiu SÓ de hospedagem ("lodging_only") e a nota de consumo foi desligada (ou voltou
 *     para teste) depois: o consumo importado NÃO está coberto. Fica "pendente", nunca "incluído na hospedagem".
 *  g) Conta paga antes da data de início da nota de consumo (FISCAL_NFCE_START_DATE): não tem nota de consumo; sai
 *     na nota de hospedagem.
 *  h) Conta paga sem forma de pagamento reconhecida: a nota de consumo não pode ser montada; sai na nota de hospedagem.
 */
import type { InvoiceScope, InvoiceState } from "./invoice";
import { nfcePaymentForMethod } from "./nfce/payments";
import type { NfceDocumentStatus, NfceEnvironment, NoteState } from "./notes-contract";

type Env = Record<string, string | undefined>;

/** true só com a chave de emissão ligada E o ambiente em produção (regra a/b). */
export function nfceProductionActive(env: Env = process.env): boolean {
  return env.FISCAL_NFCE_ISSUANCE_ENABLED === "true" && env.FISCAL_NFCE_ENVIRONMENT === "production";
}

/**
 * Data de início da nota de consumo (AAAA-MM-DD, dia de calendário da pousada). Conta paga ANTES desse dia não tem
 * nota de consumo: sai na nota de hospedagem (regra g). null = não informada ou em formato inválido.
 */
export function nfceStartDate(env: Env = process.env): string | null {
  const value = (env.FISCAL_NFCE_START_DATE ?? "").trim();
  if (!/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
/** Dia de calendário da pousada (UTC-3, sem horário de verão) de um instante ISO; null quando não dá para ler. */
export function pousadaDay(instant: string | null | undefined): string | null {
  const time = typeof instant === "string" ? Date.parse(instant) : Number.NaN;
  return Number.isFinite(time) ? new Date(time - 3 * 60 * 60 * 1000).toISOString().slice(0, 10) : null;
}

export type ConsumptionRoute = "consumption_note" | "lodging_note";
export type ConsumptionRouteReason =
  /** b) nota de consumo ligada em produção */
  | "nfce_production"
  /** a conta já tem nota de consumo de produção viva */
  | "consumption_note_exists"
  /** a) nota de consumo desligada ou em teste */
  | "nfce_not_in_production"
  /** c) a nota de hospedagem já saiu (ou foi enviada) com o consumo dentro */
  | "lodging_note_total"
  /** d) valor corrigido à mão */
  | "adjusted_by_hand"
  /** e) consumo lançado à mão, sem itens */
  | "manual_without_items"
  /** f) a nota de hospedagem viva saiu sem o consumo e a nota de consumo não está em produção */
  | "lodging_note_without_consumption"
  /** g) conta paga antes da data de início da nota de consumo */
  | "before_nfce_start"
  /** h) conta paga sem forma de pagamento reconhecida */
  | "payment_method_missing";

/** O mínimo de uma cobrança da reserva (gestao.stay_charges) para decidir a rota. */
export type RoutingCharge = {
  kind: string;
  source?: string | null;
  status: string;
  amountCents: number;
  /** Valor que veio do aplicativo; ausente = igual ao valor da cobrança. */
  sourceAmountCents?: number | null;
  /** Itens corrigidos à mão na reserva; presente = houve correção. */
  localItems?: readonly unknown[] | null;
  /** "consumption-account:<id da conta>" nas cobranças importadas. */
  sourceKey?: string | null;
};
export type RoutingLodgingInvoice = { status: InvoiceState; scope: InvoiceScope; number?: string | null } | null | undefined;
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
  /** Nota de hospedagem da reserva, quando existe. */
  lodgingInvoice?: RoutingLodgingInvoice;
  /** Contas (id em minúsculas) com nota de consumo de PRODUÇÃO viva: enviando, aguardando ou emitida. */
  liveNfceAccountIds?: ReadonlySet<string>;
  /** Data de início da nota de consumo (nfceStartDate). Sem ela, nenhuma conta é "antiga". */
  nfceStartDate?: string | null;
  /** Pagamento de cada conta (id em minúsculas), lido do aplicativo. Conta ausente = não lida: as regras g e h não valem para ela. */
  billFacts?: ReadonlyMap<string, RoutingBillFacts>;
};
/** Fatos de pagamento de uma conta no formato da regra. O código da forma de pagamento é o do mapa único (nfce/payments.ts). */
export function routingBillFacts(bill: { paid: boolean; paidAt: string | null; paymentMethod: string | null }): RoutingBillFacts {
  return { paid: bill.paid, paidAt: bill.paidAt, paymentRecognized: nfcePaymentForMethod(bill.paymentMethod) !== null };
}
/** O que, além da chave ligada, muda o valor de uma nota de hospedagem: é o mesmo para a nota nova e para a conferência da emitida. */
export type LodgingAmountFacts = Pick<ConsumptionRoutingContext, "nfceStartDate" | "billFacts">;
export type ConsumptionRouteDecision = {
  route: ConsumptionRoute;
  reason: ConsumptionRouteReason;
  /** Frase curta para a tela; null quando não há o que explicar (o consumo sai na nota de consumo). */
  message: string | null;
  /** true = a nota de consumo de PRODUÇÃO desta conta não pode ser emitida por causa da rota. */
  nfceBlocked: boolean;
};

export const CONSUMPTION_ROUTE_MESSAGES: Record<ConsumptionRouteReason, string | null> = {
  nfce_production: null,
  consumption_note_exists: null,
  nfce_not_in_production: "Incluído na nota de hospedagem",
  lodging_note_total: "O consumo desta reserva já saiu na nota de hospedagem",
  adjusted_by_hand: "Valor ajustado à mão: sai na nota de hospedagem",
  manual_without_items: "Consumo lançado à mão: sai na nota de hospedagem",
  lodging_note_without_consumption: "A nota de hospedagem desta reserva saiu sem este consumo. Falta a nota de consumo",
  before_nfce_start: "Conta paga antes do início da nota de consumo: sai na nota de hospedagem",
  payment_method_missing: "Conta sem forma de pagamento registrada: sai na nota de hospedagem",
};
/** Frase completa do caso f, com a saída: o consumo não está em nota nenhuma enquanto a nota de consumo não sair. */
export const LODGING_WITHOUT_CONSUMPTION_HELP = "A nota de hospedagem desta reserva saiu sem este consumo. A nota de consumo precisa ser emitida: "
  + "ligue a emissão de verdade da nota de consumo, ou cancele a nota de hospedagem no portal e emita de novo.";
/** Conta paga no aplicativo, com consumo, que ainda não foi lançada na reserva: não entra em nota nenhuma até ser lançada. */
export const UNCHARGED_PAID_ACCOUNT_MESSAGE = "Conta paga no aplicativo ainda não lançada na reserva. Lance o consumo na reserva para ele entrar nas notas.";

const ACCOUNT_SOURCE_KEY = /^consumption-account:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Consumo importado do aplicativo (conta de frigobar e bar). */
export function isImportedConsumption(charge: Pick<RoutingCharge, "kind" | "source">): boolean {
  return charge.kind === "consumption" && charge.source === "consumption_api";
}
/** Id da conta de consumo (minúsculas) de uma cobrança importada; null nas demais. */
export function consumptionChargeAccountId(charge: Pick<RoutingCharge, "sourceKey">): string | null {
  const match = ACCOUNT_SOURCE_KEY.exec(charge.sourceKey ?? "");
  return match ? match[1].toLowerCase() : null;
}
/** d) valor diferente do que veio do aplicativo, ou itens corrigidos na reserva. */
export function isHandAdjustedCharge(charge: Pick<RoutingCharge, "amountCents" | "sourceAmountCents" | "localItems">): boolean {
  if (charge.localItems !== null && charge.localItems !== undefined) return true;
  return typeof charge.sourceAmountCents === "number" && charge.sourceAmountCents !== charge.amountCents;
}
/**
 * c) a nota de hospedagem cobre o consumo: scope "total" e emitida, ou enviada e ainda sem confirmação (pode ter
 * sido registrada). Rascunho, recusada e cancelada não cobrem nada.
 */
export function lodgingNoteCoversConsumption(invoice: RoutingLodgingInvoice): boolean {
  return lodgingNoteLive(invoice) && invoice!.scope === "total";
}
/** Nota de hospedagem viva: emitida, ou enviada e ainda sem confirmação. */
export function lodgingNoteLive(invoice: RoutingLodgingInvoice): boolean {
  return !!invoice && (invoice.status === "issued" || invoice.status === "submitting" || invoice.status === "unknown");
}
/** g) a conta foi paga antes do dia de início da nota de consumo. Sem data de início ou sem data de pagamento, não. */
export function paidBeforeNfceStart(facts: Pick<RoutingBillFacts, "paidAt"> | null | undefined, startDate: string | null | undefined): boolean {
  const day = pousadaDay(facts?.paidAt);
  return !!startDate && !!day && day < startDate;
}

/** Em qual nota UMA cobrança de consumo sai. Só faz sentido para cobrança de consumo ativa. */
export function routeConsumptionCharge(charge: RoutingCharge, context: ConsumptionRoutingContext): ConsumptionRouteDecision {
  const decide = (route: ConsumptionRoute, reason: ConsumptionRouteReason, nfceBlocked: boolean): ConsumptionRouteDecision =>
    ({ route, reason, message: CONSUMPTION_ROUTE_MESSAGES[reason], nfceBlocked });
  if (!isImportedConsumption(charge)) return decide("lodging_note", "manual_without_items", true);
  const accountId = consumptionChargeAccountId(charge);
  if (accountId && context.liveNfceAccountIds?.has(accountId)) return decide("consumption_note", "consumption_note_exists", false);
  if (lodgingNoteCoversConsumption(context.lodgingInvoice)) return decide("lodging_note", "lodging_note_total", true);
  const adjusted = isHandAdjustedCharge(charge);
  const facts = accountId ? context.billFacts?.get(accountId) : undefined;
  const beforeStart = paidBeforeNfceStart(facts, context.nfceStartDate);
  const paymentMissing = !!facts && facts.paid && (!facts.paymentRecognized || !facts.paidAt);
  if (!context.nfceProduction) {
    // f) A nota de hospedagem viva saiu só de hospedagem: o consumo que ela deixou de fora (o que iria para a nota de
    // consumo) não está coberto por nota nenhuma. Nunca "incluído na hospedagem".
    if (lodgingNoteLive(context.lodgingInvoice) && context.lodgingInvoice!.scope === "lodging_only" && !adjusted && !beforeStart && !paymentMissing)
      return decide("consumption_note", "lodging_note_without_consumption", false);
    return decide("lodging_note", "nfce_not_in_production", false);
  }
  if (adjusted) return decide("lodging_note", "adjusted_by_hand", true);
  if (beforeStart) return decide("lodging_note", "before_nfce_start", true);
  if (paymentMissing) return decide("lodging_note", "payment_method_missing", true);
  return decide("consumption_note", "nfce_production", false);
}

/**
 * Valor de uma nota de hospedagem NOVA: tudo o que a reserva cobra menos o consumo que sai em nota de consumo.
 * stayTotalCents é o total da estadia já com todo o consumo ativo somado.
 * includedConsumption = cobranças de consumo que ENTRAM nesta nota (para o hash da preparação).
 */
export function lodgingNoteAmount<Charge extends RoutingCharge>(stayTotalCents: number, charges: readonly Charge[],
  context: Pick<ConsumptionRoutingContext, "nfceProduction" | "liveNfceAccountIds" | "nfceStartDate" | "billFacts">) {
  const consumption = charges.filter(charge => charge.status === "active" && charge.kind === "consumption");
  // A nota nova ainda não existe: a nota de hospedagem atual (se houver) não entra na decisão.
  const outside = consumption.filter(charge => routeConsumptionCharge(charge, context).route === "consumption_note");
  const outsideCents = outside.reduce((sum, charge) => sum + charge.amountCents, 0);
  return {
    scope: (context.nfceProduction ? "lodging_only" : "total") as InvoiceScope,
    importedConsumptionCents: outsideCents,
    amountCents: stayTotalCents - outsideCents,
    includedConsumption: consumption.filter(charge => !outside.includes(charge)),
  };
}

/**
 * Valor que uma nota de hospedagem JÁ EMITIDA deveria ter hoje, conforme o scope dela: serve para avisar quando
 * a reserva mudou depois da emissão. "total" = tudo (menos o que tem nota de consumo viva); "lodging_only" = sem o
 * consumo que sai em nota de consumo (o corrigido à mão e o lançado à mão continuam dentro).
 */
export function lodgingNoteExpectedCents(scope: InvoiceScope, stayTotalCents: number, charges: readonly RoutingCharge[],
  liveNfceAccountIds?: ReadonlySet<string>, facts: LodgingAmountFacts = {}): number {
  return lodgingNoteAmount(stayTotalCents, charges, { nfceProduction: scope === "lodging_only", liveNfceAccountIds, ...facts }).amountCents;
}

export type ConsumptionAccountFacts = {
  /** Cobrança ATIVA de consumo importado desta conta na reserva; null quando não há. */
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
  message: string | null;
  /** Existe nota de TESTE (homologação) emitida para esta conta. Nunca conta como emitida. */
  hasTestNote: boolean;
};

/**
 * Estado de UMA conta de consumo: a única fonte para o painel, o selo do topo, a lista e o mapa.
 * Só nota de PRODUÇÃO define o estado real; nota de teste só acende hasTestNote.
 */
export function consumptionAccountState(facts: ConsumptionAccountFacts, context: ConsumptionRoutingContext): ConsumptionAccountState {
  const real = facts.documents.filter(document => document.environment !== "homologation");
  const hasTestNote = facts.documents.some(document => document.environment === "homologation" && document.status === "issued");
  const result = (state: NoteState | null, decision: ConsumptionRouteDecision | null = null): ConsumptionAccountState =>
    ({ state, route: decision?.route ?? null, reason: decision?.reason ?? null, message: decision?.message ?? null, hasTestNote });
  if (real.some(document => document.status === "issued")) return result("issued");
  if (real.some(document => document.status === "submitting" || document.status === "unknown")) return result("processing");
  const unpaid = facts.accountStatus === "open" || facts.accountStatus === "closed_pending_payment";
  // Conta paga ainda não lançada na reserva não conta para o estado (null): os selos não a enxergam e o cartão da
  // conta mostra o mesmo estado da reserva, com a frase UNCHARGED_PAID_ACCOUNT_MESSAGE e o caminho para lançar.
  if (!facts.charge || facts.charge.status !== "active") return result(unpaid && facts.hasConsumption === true ? "awaiting_payment" : null);
  const decision = routeConsumptionCharge(facts.charge, context);
  if (decision.route === "lodging_note") return result("included_in_lodging", decision);
  // Sai em nota de consumo: antes do pagamento não há o que emitir.
  if (unpaid) return result("awaiting_payment", decision);
  const latest = [...real].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  if (!latest) return result("pending", decision);
  return result(latest.status === "rejected" ? "rejected" : "cancelled", decision);
}
