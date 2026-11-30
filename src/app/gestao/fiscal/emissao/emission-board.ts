import { consumptionChargeAccountId, isHandAdjustedCharge, isImportedConsumption } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import type { ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { oldLodgingNoteAmounts } from "@/gestao/components/fiscal/note-state-display";
import { hasTestNote } from "../fiscal-note-state";

/**
 * Regras puras da seção "Emitir notas": o que falta em cada reserva encerrada, os números da visão geral e
 * quais botões a linha oferece.
 * "Falta" = a reserva não tem nota válida daquele tipo (nunca emitida, recusada ou cancelada).
 * "Com problema" = nota recusada ou enviada sem resposta, que precisa de uma olhada.
 * Todo consumo sem nota é falta (o consumo nunca entra na nota de hospedagem). Só NÃO são falta: nota de teste,
 * conta aguardando pagamento e o consumo que já saiu numa nota de hospedagem ANTIGA (histórico).
 */
const MISSING: readonly string[] = ["pending", "rejected", "cancelled"];
const PROBLEM: readonly string[] = ["rejected", "processing"];

export type EmissionNeed = {
  /** Falta a nota de hospedagem. */
  lodging: boolean;
  /** Falta nota de consumo em pelo menos uma conta. */
  consumption: boolean;
  /** Quantas contas de consumo ainda pedem nota. */
  consumptionAccounts: number;
  /** Notas recusadas ou sem resposta nesta reserva (0, 1 ou 2). */
  problems: number;
  /** Alguma das duas leituras não respondeu: não dá para afirmar nada. */
  unknown: boolean;
  /** Existe nota de consumo emitida só em teste (sem valor fiscal): nunca conta como emitida. */
  test: boolean;
};

export function emissionNeed(notes: ReservationNotesSummary): EmissionNeed {
  const lodgingState: string = notes.lodging.state;
  const consumptionState: string = notes.consumption.state;
  const consumption = MISSING.includes(consumptionState);
  return {
    lodging: MISSING.includes(lodgingState),
    consumption,
    consumptionAccounts: consumption ? Math.max(1, notes.consumption.pendingCount) : 0,
    problems: Number(PROBLEM.includes(lodgingState)) + Number(PROBLEM.includes(consumptionState)),
    unknown: lodgingState === "unavailable" || consumptionState === "unavailable",
    test: hasTestNote(notes.consumption),
  };
}

export type EmissionFilter = "pendentes" | "hospedagem" | "consumo" | "problemas" | "todas";
export const EMISSION_FILTERS: ReadonlyArray<{ key: EmissionFilter; label: string }> = [
  { key: "pendentes", label: "Com nota pendente" },
  { key: "hospedagem", label: "Falta nota de hospedagem" },
  { key: "consumo", label: "Falta nota de consumo" },
  { key: "problemas", label: "Notas com problema" },
  { key: "todas", label: "Todas as reservas encerradas" },
];

export function parseEmissionFilter(value: string | undefined): EmissionFilter {
  return EMISSION_FILTERS.some(item => item.key === value) ? value as EmissionFilter : "pendentes";
}

export function matchesEmissionFilter(need: EmissionNeed, filter: EmissionFilter): boolean {
  if (filter === "todas") return true;
  if (filter === "hospedagem") return need.lodging;
  if (filter === "consumo") return need.consumption;
  if (filter === "problemas") return need.problems > 0;
  return need.lodging || need.consumption || need.problems > 0;
}

/** Janela de reservas encerradas considerada, em dias desde o check-out. null = todas as que o sistema conhece. */
export const EMISSION_PERIODS: ReadonlyArray<{ key: string; days: number | null; label: string }> = [
  { key: "30", days: 30, label: "Últimos 30 dias" },
  { key: "60", days: 60, label: "Últimos 60 dias" },
  { key: "180", days: 180, label: "Últimos 6 meses" },
  { key: "tudo", days: null, label: "Todas" },
];
export const DEFAULT_EMISSION_PERIOD = "60";

export function parseEmissionPeriod(value: string | undefined) {
  return EMISSION_PERIODS.find(item => item.key === value) ?? EMISSION_PERIODS.find(item => item.key === DEFAULT_EMISSION_PERIOD)!;
}

export type EmissionSummary = {
  reservations: number;
  /** Reservas sem nota de hospedagem. */
  lodgingMissing: number;
  /** Contas de consumo sem nota. */
  consumptionAccountsMissing: number;
  /** Notas recusadas ou sem resposta. */
  problemNotes: number;
  /** Reservas em que a consulta não respondeu. */
  unknown: number;
  /** Reservas com nota de consumo emitida só em teste. */
  testNotes: number;
};

export function summarizeEmission(needs: readonly EmissionNeed[]): EmissionSummary {
  return needs.reduce<EmissionSummary>((summary, need) => ({
    reservations: summary.reservations + 1,
    lodgingMissing: summary.lodgingMissing + Number(need.lodging),
    consumptionAccountsMissing: summary.consumptionAccountsMissing + need.consumptionAccounts,
    problemNotes: summary.problemNotes + need.problems,
    unknown: summary.unknown + Number(need.unknown),
    testNotes: summary.testNotes + Number(need.test),
  }), { reservations: 0, lodgingMissing: 0, consumptionAccountsMissing: 0, problemNotes: 0, unknown: 0, testNotes: 0 });
}

/** Frase curta do que falta, para a linha da reserva e para leitor de tela. */
export function missingSentence(need: EmissionNeed): string {
  if (need.unknown && !need.lodging && !need.consumption) return "Não foi possível consultar agora";
  if (need.lodging && need.consumption) return "Faltam as notas de hospedagem e de consumo";
  if (need.lodging) return "Falta a nota de hospedagem";
  if (need.consumption) return need.consumptionAccounts > 1 ? `Faltam ${need.consumptionAccounts} notas de consumo` : "Falta a nota de consumo";
  return need.problems > 0 ? "Nota aguardando resposta" : "Nada pendente";
}

// ---------------------------------------------------------------------------------------------------------------
// Onde o consumo sai e quanto a nota de hospedagem leva
// ---------------------------------------------------------------------------------------------------------------

/** O que estas contas precisam saber de uma cobrança da reserva. */
export type EmissionCharge = {
  kind: string; source?: string | null; status: string; amountCents: number;
  sourceKey?: string | null; sourceAmountCents?: number | null; localItems?: readonly unknown[] | null;
};

// As perguntas (é consumo do aplicativo? foi corrigido à mão? de qual conta?) são respondidas pela regra única
// de consumption-note-routing.ts, a mesma do servidor, dos selos e do painel da reserva.
const activeConsumption = (charge: EmissionCharge) => charge.status === "active" && charge.kind === "consumption";

export type ConsumptionSplit = {
  /** TODO o consumo ativo da reserva: ele sai em nota de consumo e nunca entra na nota de hospedagem. */
  ownNoteCents: number;
  /** Parte de ownNoteCents: consumo do aplicativo com valor ajustado à mão (fica pendente até os itens fecharem). */
  adjustedCents: number;
  /** Parte de ownNoteCents: consumo lançado à mão na reserva (fica pendente até os produtos serem informados). */
  manualCents: number;
  /** Valor de cada cobrança de consumo, para reconhecer nota de hospedagem antiga que saiu com consumo dentro. */
  consumptionCents: number[];
  /** Contas de consumo do aplicativo (id), na ordem em que aparecem. */
  accountIds: string[];
};

/**
 * O consumo da reserva, que sai sempre em nota de consumo: o total, quanto dele foi ajustado à mão e quanto foi
 * lançado à mão (os dois ficam pendentes até serem resolvidos). A decisão que vale na emissão é sempre a do
 * servidor, mostrada na confirmação.
 */
export function splitConsumption(charges: readonly EmissionCharge[]): ConsumptionSplit {
  const split: ConsumptionSplit = { ownNoteCents: 0, adjustedCents: 0, manualCents: 0, consumptionCents: [], accountIds: [] };
  for (const charge of charges) {
    if (!activeConsumption(charge)) continue;
    split.ownNoteCents += charge.amountCents;
    split.consumptionCents.push(charge.amountCents);
    if (!isImportedConsumption(charge)) { split.manualCents += charge.amountCents; continue; }
    if (isHandAdjustedCharge(charge)) split.adjustedCents += charge.amountCents;
    const id = consumptionChargeAccountId(charge);
    if (id && !split.accountIds.includes(id)) split.accountIds.push(id);
  }
  return split;
}

/**
 * Valor previsto da PRÓXIMA nota de hospedagem: diárias + extras. O consumo fica sempre de fora, com a nota de
 * consumo ligada, em teste ou desligada (o terceiro argumento continua aceito, mas não muda mais a conta).
 */
export function lodgingForecastCents(stayTotalCents: number, split: ConsumptionSplit, _consumptionNoteLive?: boolean): number {
  void _consumptionNoteLive;
  return stayTotalCents - split.ownNoteCents;
}

/**
 * Diferença entre a nota de hospedagem já emitida e o que a reserva vale hoje (positivo = a reserva vale mais
 * que a nota). Nota antiga que saiu com todo o consumo dentro ("total") é comparada com o total; nota só de
 * hospedagem, com diárias + extras. Nota só de hospedagem ANTIGA, que saiu levando parte do consumo pela regra
 * antiga, não é diferença (nota nova, com oldRule = false, sempre é). null = sem dados confiáveis para comparar.
 */
export function lodgingDifferenceCents(
  note: { state: string; amountCents?: number; scope?: string; oldRule?: boolean },
  stayTotalCents: number | null,
  split: ConsumptionSplit,
): number | null {
  if (note.state !== "issued" || typeof note.amountCents !== "number" || stayTotalCents === null) return null;
  if (note.scope !== "total" && note.scope !== "lodging_only") return null;
  if (note.scope === "total") return stayTotalCents - note.amountCents;
  const lodgingOnlyCents = stayTotalCents - split.ownNoteCents;
  // Nota que o servidor já sabe que é nova (pelo texto e pela data gravados nela) não ganha a folga da regra antiga.
  if (note.oldRule !== false && oldLodgingNoteAmounts(lodgingOnlyCents, split.consumptionCents).includes(note.amountCents)) return 0;
  return lodgingOnlyCents - note.amountCents;
}

/**
 * A mesma diferença, para a tela de UMA reserva, que já tem o valor recalculado pelo servidor. expectedCents é o
 * valor que a nota já emitida deveria ter hoje conforme o que ela levou (getInvoiceEditor: nota antiga com consumo
 * dentro conta o consumo dela; nota nova, só diárias + extras).
 */
export function issuedInvoiceDifferenceCents(
  invoice: { status: string; amountCents: number; scope: string },
  current: { scope: string; amountCents: number; stayTotalCents: number; expectedCents?: number | null },
): number | null {
  if (invoice.status !== "issued" || !Number.isSafeInteger(invoice.amountCents)) return null;
  if (typeof current.expectedCents === "number") return current.expectedCents - invoice.amountCents;
  if (invoice.scope === "total") return current.stayTotalCents - invoice.amountCents;
  if (invoice.scope === "lodging_only" && current.scope === "lodging_only") return current.amountCents - invoice.amountCents;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Botões da linha
// ---------------------------------------------------------------------------------------------------------------

export type EmissionActions = {
  /** "Emitir hospedagem": falta a nota e a leitura respondeu. */
  lodging: boolean;
  /** "Emitir consumo": há conta paga sem nota válida. */
  consumption: boolean;
  /** A nota de consumo emitida agora seria só de teste (o botão avisa). */
  consumptionIsTest: boolean;
};

/**
 * Quais botões a linha oferece. Fechado por padrão: sem acesso de administrador, sem leitura ou sem pendência
 * não há botão. Em teste o botão de consumo também aparece quando o consumo já está incluído na nota de
 * hospedagem, para dar para experimentar sem mexer na nota de verdade; quem decide se pode é o servidor.
 */
export function emissionActions(notes: ReservationNotesSummary, options: { canWrite: boolean; testEnvironment: boolean; hasAccounts: boolean }): EmissionActions {
  const need = emissionNeed(notes);
  const consumptionState: string = notes.consumption.state;
  const tryOut = options.testEnvironment && options.hasAccounts && !need.test && consumptionState === "included_in_lodging";
  return {
    lodging: options.canWrite && need.lodging,
    consumption: options.canWrite && (need.consumption || tryOut),
    consumptionIsTest: options.testEnvironment,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Tela de uma reserva: por que a nota de hospedagem não pôde ser aberta
// ---------------------------------------------------------------------------------------------------------------

/**
 * O que dizer quando a preparação da nota de hospedagem de uma reserva não abre. "Reserva sem nota a emitir"
 * (cancelada, ou sem valor para esta nota) é definitivo e não pede nova tentativa; o resto é falha de leitura.
 * code é a mensagem do erro de getInvoiceEditor.
 */
export function selectedInvoiceFailure(code: string): { tone: "warn" | "ok"; title: string; text: string; retry: boolean } {
  if (code === "INVOICE_NOT_APPLICABLE") return { tone: "ok", retry: false, title: "Esta reserva não tem nota de hospedagem a emitir",
    text: "A reserva está cancelada. Nenhuma nota foi enviada e não há o que emitir aqui." };
  if (code === "INVOICE_NO_AMOUNT") return { tone: "ok", retry: false, title: "Esta reserva não tem valor para nota de hospedagem",
    text: "Depois de tirar o consumo que sai em nota de consumo, não sobra valor para a nota de hospedagem. Nenhuma nota foi enviada e não há o que emitir aqui." };
  if (code === "RESERVATION_NOT_FOUND") return { tone: "warn", retry: false, title: "Reserva não encontrada",
    text: "Volte à lista e escolha a reserva de novo." };
  return { tone: "warn", retry: true, title: "Não foi possível conferir os valores desta reserva",
    text: "Nenhuma nota foi enviada. Atualize a página para tentar de novo." };
}
