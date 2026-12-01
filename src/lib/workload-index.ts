// Índice de carga de trabalho diário das camareiras (índice 4 da análise de 01/12/2026). Funções puras, sem banco.
// Cada serviço nas suítes vale um peso (a "limpeza de saída" é a referência, 1) e cada hóspede no café vale 0,1.
import { deriveWorkType } from "@/lib/stays/derive-planning";
import type { StaysReservationRaw } from "@/lib/stays/client";

export const WORKLOAD_WEIGHTS = {
  preparacao: 1.2, // saída com chegada: limpeza completa + boas-vindas, com pressa
  somente_saida: 1, // limpeza completa (referência)
  troca: 0.75, // arrumação + troca de roupa de cama e banho
  arrumacao: 0.5,
  somente_chegada: 0.3, // suíte já limpa: revisão, boas-vindas e teste dos aparelhos
  breakfastGuest: 0.1, // parte do café que cresce com cada hóspede (o trabalho fixo do café não entra)
} as const;

export type WorkloadCounts = {
  preparacao: number;
  somente_saida: number;
  somente_chegada: number;
  troca: number;
  arrumacao: number;
  breakfast_guests: number;
};

export function emptyCounts(): WorkloadCounts {
  return { preparacao: 0, somente_saida: 0, somente_chegada: 0, troca: 0, arrumacao: 0, breakfast_guests: 0 };
}

export function workloadValue(c: WorkloadCounts): number {
  const w = WORKLOAD_WEIGHTS;
  return (
    w.preparacao * c.preparacao +
    w.somente_saida * c.somente_saida +
    w.troca * c.troca +
    w.arrumacao * c.arrumacao +
    w.somente_chegada * c.somente_chegada +
    w.breakfastGuest * c.breakfast_guests
  );
}

type Reservation = Pick<StaysReservationRaw, "_id" | "checkInDate" | "checkOutDate" | "_idlisting"> & { guests?: number };

// Contagens de cada dia de `dates`: serviço de cada suíte pela mesma regra do Planejamento Diário (sem histórico de
// trocas, ou seja, pelo calendário original da reserva) e hóspedes no café (quem dormiu a noite anterior: check-in
// antes do dia e check-out no próprio dia ou depois).
export function countWorkload(reservations: Reservation[], dates: string[]): Map<string, WorkloadCounts> {
  const byListing = new Map<string, Reservation[]>();
  reservations.forEach((r) => byListing.set(r._idlisting, [...(byListing.get(r._idlisting) ?? []), r]));
  const out = new Map<string, WorkloadCounts>();
  for (const date of dates) {
    const c = emptyCounts();
    for (const list of byListing.values()) {
      const t = deriveWorkType(list as StaysReservationRaw[], date);
      if (t === "preparacao" || t === "somente_saida" || t === "somente_chegada" || t === "troca" || t === "arrumacao") c[t]++;
    }
    for (const r of reservations) {
      if (r.checkInDate < date && date <= r.checkOutDate) c.breakfast_guests += Number(r.guests) || 0;
    }
    out.set(date, c);
  }
  return out;
}

// ------------------------------------------------------------------ agregações para o Resumo executivo
const WEEKDAY_LABELS = ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo"];

function weekdayMon0(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function shiftMonthKey(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export type WeekdayWorkload = { label: string; current: number | null; sameMonthLastYear: number | null; last12: number | null };
export type MonthlyWorkload = { month: string; total: number; days: number };

// Média do índice diário por dia da semana: no mês corrente, no mesmo mês do ano anterior e nos 12 meses completos
// anteriores ao mês corrente. Dias sem registro não entram (null = nenhum dia daquele tipo no período).
export function weekdayAverages(values: Map<string, number>, month: string): WeekdayWorkload[] {
  const lastYear = shiftMonthKey(month, -12);
  const from12 = shiftMonthKey(month, -12);
  const acc = WEEKDAY_LABELS.map(() => ({ cur: [0, 0], ly: [0, 0], l12: [0, 0] }));
  for (const [date, v] of values) {
    const ym = date.slice(0, 7);
    const a = acc[weekdayMon0(date)];
    if (ym === month) {
      a.cur[0] += v;
      a.cur[1]++;
    }
    if (ym === lastYear) {
      a.ly[0] += v;
      a.ly[1]++;
    }
    if (ym >= from12 && ym < month) {
      a.l12[0] += v;
      a.l12[1]++;
    }
  }
  const avg = ([sum, n]: number[]) => (n > 0 ? sum / n : null);
  return WEEKDAY_LABELS.map((label, i) => ({ label, current: avg(acc[i].cur), sameMonthLastYear: avg(acc[i].ly), last12: avg(acc[i].l12) }));
}

// Soma do índice diário de cada mês: o mês corrente primeiro e depois os 12 anteriores, do mais recente ao mais antigo.
export function monthlyTotals(values: Map<string, number>, month: string): MonthlyWorkload[] {
  const months = Array.from({ length: 13 }, (_, i) => shiftMonthKey(month, -i));
  return months.map((m) => {
    let total = 0;
    let days = 0;
    for (const [date, v] of values) {
      if (date.slice(0, 7) === m) {
        total += v;
        days++;
      }
    }
    return { month: m, total, days };
  });
}
