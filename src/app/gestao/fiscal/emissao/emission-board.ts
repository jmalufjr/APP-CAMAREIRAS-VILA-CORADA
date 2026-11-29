import type { NoteState, ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";

/**
 * Regras puras da seção "Emitir notas": o que falta em cada reserva encerrada e os números da visão geral.
 * "Falta" = a reserva não tem nota válida daquele tipo (nunca emitida, recusada ou cancelada).
 * "Com problema" = nota recusada ou enviada sem resposta, que precisa de uma olhada.
 */
const MISSING: readonly NoteState[] = ["pending", "rejected", "cancelled"];
const PROBLEM: readonly NoteState[] = ["rejected", "processing"];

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
};

export function emissionNeed(notes: ReservationNotesSummary): EmissionNeed {
  const consumption = MISSING.includes(notes.consumption.state);
  return {
    lodging: MISSING.includes(notes.lodging.state),
    consumption,
    consumptionAccounts: consumption ? Math.max(1, notes.consumption.pendingCount) : 0,
    problems: Number(PROBLEM.includes(notes.lodging.state)) + Number(PROBLEM.includes(notes.consumption.state)),
    unknown: notes.lodging.state === "unavailable" || notes.consumption.state === "unavailable",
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
};

export function summarizeEmission(needs: readonly EmissionNeed[]): EmissionSummary {
  return needs.reduce<EmissionSummary>((summary, need) => ({
    reservations: summary.reservations + 1,
    lodgingMissing: summary.lodgingMissing + Number(need.lodging),
    consumptionAccountsMissing: summary.consumptionAccountsMissing + need.consumptionAccounts,
    problemNotes: summary.problemNotes + need.problems,
    unknown: summary.unknown + Number(need.unknown),
  }), { reservations: 0, lodgingMissing: 0, consumptionAccountsMissing: 0, problemNotes: 0, unknown: 0 });
}

/** Frase curta do que falta, para a linha da reserva e para leitor de tela. */
export function missingSentence(need: EmissionNeed): string {
  if (need.unknown && !need.lodging && !need.consumption) return "Não foi possível consultar agora";
  if (need.lodging && need.consumption) return "Faltam as notas de hospedagem e de consumo";
  if (need.lodging) return "Falta a nota de hospedagem";
  if (need.consumption) return need.consumptionAccounts > 1 ? `Faltam ${need.consumptionAccounts} notas de consumo` : "Falta a nota de consumo";
  return need.problems > 0 ? "Nota aguardando resposta" : "Nada pendente";
}
