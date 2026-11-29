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
 */
import type { InvoiceScope, InvoiceState } from "./invoice";
import type { NfceDocumentStatus, NfceEnvironment, NoteState } from "./notes-contract";

type Env = Record<string, string | undefined>;

/** true só com a chave de emissão ligada E o ambiente em produção (regra a/b). */
export function nfceProductionActive(env: Env = process.env): boolean {
  return env.FISCAL_NFCE_ISSUANCE_ENABLED === "true" && env.FISCAL_NFCE_ENVIRONMENT === "production";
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
  | "manual_without_items";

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
export type ConsumptionRoutingContext = {
  nfceProduction: boolean;
  /** Nota de hospedagem da reserva, quando existe. */
  lodgingInvoice?: RoutingLodgingInvoice;
  /** Contas (id em minúsculas) com nota de consumo de PRODUÇÃO viva: enviando, aguardando ou emitida. */
  liveNfceAccountIds?: ReadonlySet<string>;
};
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
};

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
  return !!invoice && invoice.scope === "total" && (invoice.status === "issued" || invoice.status === "submitting" || invoice.status === "unknown");
}

/** Em qual nota UMA cobrança de consumo sai. Só faz sentido para cobrança de consumo ativa. */
export function routeConsumptionCharge(charge: RoutingCharge, context: ConsumptionRoutingContext): ConsumptionRouteDecision {
  const decide = (route: ConsumptionRoute, reason: ConsumptionRouteReason, nfceBlocked: boolean): ConsumptionRouteDecision =>
    ({ route, reason, message: CONSUMPTION_ROUTE_MESSAGES[reason], nfceBlocked });
  if (!isImportedConsumption(charge)) return decide("lodging_note", "manual_without_items", true);
  const accountId = consumptionChargeAccountId(charge);
  if (accountId && context.liveNfceAccountIds?.has(accountId)) return decide("consumption_note", "consumption_note_exists", false);
  if (lodgingNoteCoversConsumption(context.lodgingInvoice)) return decide("lodging_note", "lodging_note_total", true);
  if (!context.nfceProduction) return decide("lodging_note", "nfce_not_in_production", false);
  if (isHandAdjustedCharge(charge)) return decide("lodging_note", "adjusted_by_hand", true);
  return decide("consumption_note", "nfce_production", false);
}

/**
 * Valor de uma nota de hospedagem NOVA: tudo o que a reserva cobra menos o consumo que sai em nota de consumo.
 * stayTotalCents é o total da estadia já com todo o consumo ativo somado.
 * includedConsumption = cobranças de consumo que ENTRAM nesta nota (para o hash da preparação).
 */
export function lodgingNoteAmount<Charge extends RoutingCharge>(stayTotalCents: number, charges: readonly Charge[],
  context: Pick<ConsumptionRoutingContext, "nfceProduction" | "liveNfceAccountIds">) {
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
  liveNfceAccountIds?: ReadonlySet<string>): number {
  return lodgingNoteAmount(stayTotalCents, charges, { nfceProduction: scope === "lodging_only", liveNfceAccountIds }).amountCents;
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
  if (!facts.charge || facts.charge.status !== "active") return result(unpaid && facts.hasConsumption === true ? "awaiting_payment" : null);
  const decision = routeConsumptionCharge(facts.charge, context);
  if (decision.route === "lodging_note") return result("included_in_lodging", decision);
  // Sai em nota de consumo: antes do pagamento não há o que emitir.
  if (unpaid) return result("awaiting_payment", decision);
  const latest = [...real].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  if (!latest) return result("pending", decision);
  return result(latest.status === "rejected" ? "rejected" : "cancelled", decision);
}
