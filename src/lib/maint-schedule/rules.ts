// Regras da Escala dos funcionários de manutenção (funções puras, só calendário "YYYY-MM-DD").
// 5x2: 2 folgas fixas por semana (segunda a sábado). Uma vez por mês o funcionário folga no domingo; nessa semana (segunda
// a domingo) ele folga no domingo e numa das folgas fixas (a "folga mantida"), e trabalha na outra.
// Domingo de folga = o N-ésimo domingo do mês da posição (funcionário 2: 2º; funcionário 1: 3º), a partir de janeiro/2027.
// Domingo que é feriado nacional ou de Carnaval nunca é folga: a folga passa para o domingo vizinho (posição do 1º ou 2º
// domingo → domingo anterior; do 3º ou 4º → domingo seguinte), sem cair no domingo de um colega; se esse também não der,
// o próximo domingo livre do mês. Assim o intervalo entre dois domingos de folga fica sempre abaixo de 7 semanas.
import { isCarnivalSunday, isNationalHoliday } from "@/lib/holidays-br";
import { addDays, datesBetween, departureFor, mondayOf, weekdayIndex } from "@/lib/work-schedule/rules";

export const MAINT_SUNDAY_START = "2027-01-01"; // primeiro mês com folga de domingo
export const MAINT_ARRIVAL = "07:00";
export const MAINT_MAX_CONSECUTIVE_WORK_DAYS = 6;
export const MAINT_MAX_CONSECUTIVE_WORKED_SUNDAYS = 6; // folga no domingo ao menos 1 vez a cada 7 semanas
export const MAINT_DISPLAY_WEEKS = 4;

export type MaintKind = "trabalho" | "folga" | "folga_domingo";
export type MaintPosition = {
  id: string;
  number: number;
  offA: number; // 0 = segunda ... 5 = sábado
  offB: number;
  offKept: number;
  sundayOrdinal: number; // 1 a 4
};

export function positionLabel(number: number): string {
  return `Funcionário de manutenção ${number}`;
}

export function maintDeparture(date: string): string {
  return departureFor(MAINT_ARRIVAL, date);
}

export function isBlockedSunday(date: string): boolean {
  return isNationalHoliday(date) || isCarnivalSunday(date);
}

function sundaysOfMonth(ym: string): string[] {
  const first = `${ym}-01`;
  let d = addDays(first, (6 - weekdayIndex(first) + 7) % 7);
  const out: string[] = [];
  while (d.slice(0, 7) === ym) {
    out.push(d);
    d = addDays(d, 7);
  }
  return out;
}

// Domingo de folga de cada posição no mês "YYYY-MM" (null: sem folga de domingo, antes de janeiro/2027).
export function sundayOffsForMonth(positions: MaintPosition[], ym: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (`${ym}-01` < MAINT_SUNDAY_START) {
    positions.forEach((p) => out.set(p.id, null));
    return out;
  }
  const sundays = sundaysOfMonth(ym);
  const taken = new Set<string>();
  const sorted = [...positions].sort((a, b) => a.sundayOrdinal - b.sundayOrdinal || a.number - b.number);
  const pending: MaintPosition[] = [];
  // 1ª passada: quem tem o próprio domingo livre fica com ele.
  for (const p of sorted) {
    const base = sundays[p.sundayOrdinal - 1];
    if (base && !isBlockedSunday(base) && !taken.has(base)) {
      out.set(p.id, base);
      taken.add(base);
    } else pending.push(p);
  }
  // 2ª passada: domingo de feriado/Carnaval (ou já ocupado) vai para o domingo vizinho livre.
  for (const p of pending) {
    const i = p.sundayOrdinal - 1;
    const earlier = Array.from({ length: i }, (_, k) => i - 1 - k);
    const later = Array.from({ length: Math.max(0, sundays.length - i - 1) }, (_, k) => i + 1 + k);
    const order = p.sundayOrdinal <= 2 ? [...earlier, ...later] : [...later, ...earlier];
    const free = order.map((k) => sundays[k]).find((d) => d && !isBlockedSunday(d) && !taken.has(d));
    const fallback = order.map((k) => sundays[k]).find((d) => d && !isBlockedSunday(d));
    const chosen = free ?? fallback ?? null;
    out.set(p.id, chosen);
    if (chosen) taken.add(chosen);
  }
  return out;
}

// Dia esperado (sem edição à mão) de uma posição em cada data do intervalo.
export function expectedDays(positions: MaintPosition[], from: string, to: string): Map<string, Map<string, MaintKind>> {
  const result = new Map<string, Map<string, MaintKind>>();
  positions.forEach((p) => result.set(p.id, new Map()));
  const monthCache = new Map<string, Map<string, string | null>>();
  const sundayOff = (positionId: string, sunday: string) => {
    const ym = sunday.slice(0, 7);
    if (!monthCache.has(ym)) monthCache.set(ym, sundayOffsForMonth(positions, ym));
    return monthCache.get(ym)!.get(positionId) === sunday;
  };
  for (const date of datesBetween(from, to)) {
    const sunday = addDays(mondayOf(date), 6);
    const wd = weekdayIndex(date);
    for (const p of positions) {
      const sundayWeek = sundayOff(p.id, sunday);
      let kind: MaintKind = "trabalho";
      if (sundayWeek) {
        if (wd === 6) kind = "folga_domingo";
        else if (wd === p.offKept) kind = "folga";
      } else if (wd === p.offA || wd === p.offB) kind = "folga";
      result.get(p.id)!.set(date, kind);
    }
  }
  return result;
}

// Confere uma posição nova/alterada: folgas diferentes de segunda a sábado, folga mantida entre elas, domingo do mês
// livre e, simulando semanas comuns e a semana do domingo, nunca mais de 6 dias seguidos de trabalho.
export function positionProblem(p: Omit<MaintPosition, "id" | "number">, others: { sundayOrdinal: number }[]): string | null {
  const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= 5;
  if (!valid(p.offA) || !valid(p.offB) || p.offA === p.offB) return "Escolha duas folgas fixas diferentes, de segunda a sábado.";
  if (p.offKept !== p.offA && p.offKept !== p.offB) return "A folga da semana do domingo precisa ser uma das duas folgas fixas.";
  if (!Number.isInteger(p.sundayOrdinal) || p.sundayOrdinal < 1 || p.sundayOrdinal > 4) return "Escolha o domingo do mês (1º a 4º).";
  if (others.some((o) => o.sundayOrdinal === p.sundayOrdinal)) {
    return `Outro funcionário já folga no ${p.sundayOrdinal}º domingo do mês; dois funcionários não podem folgar no mesmo domingo.`;
  }
  // Sequência: comum, comum, domingo, comum, comum.
  const pattern: boolean[] = [];
  for (const sundayWeek of [false, false, true, false, false]) {
    for (let wd = 0; wd < 7; wd++) {
      const off = sundayWeek ? wd === 6 || wd === p.offKept : wd === p.offA || wd === p.offB;
      pattern.push(!off);
    }
  }
  let run = 0;
  for (const working of pattern) {
    run = working ? run + 1 : 0;
    if (run > MAINT_MAX_CONSECUTIVE_WORK_DAYS) {
      return `Com essas folgas o funcionário trabalharia ${run} dias seguidos em volta da semana do domingo; o máximo é ${MAINT_MAX_CONSECUTIVE_WORK_DAYS}.`;
    }
  }
  return null;
}

// Edição à mão de um dia: confere a lei. `days` = dias conhecidos do funcionário, já com a mudança.
export function maintEditProblem(days: Map<string, MaintKind>, date: string): string | null {
  const monday = mondayOf(date);
  const week = datesBetween(monday, addDays(monday, 6));
  if (week.every((d) => days.has(d))) {
    const offs = week.filter((d) => days.get(d) !== "trabalho").length;
    if (offs < 2) return "Na jornada 5x2 o funcionário precisa de 2 folgas na semana. Dê a folga em outro dia antes de tirar esta.";
  }
  if (days.get(date) === "trabalho") {
    let run = 1;
    for (let d = addDays(date, -1); days.get(d) === "trabalho"; d = addDays(d, -1)) run++;
    for (let d = addDays(date, 1); days.get(d) === "trabalho"; d = addDays(d, 1)) run++;
    if (run > MAINT_MAX_CONSECUTIVE_WORK_DAYS) {
      return `Com essa mudança ele trabalharia ${run} dias seguidos; o máximo é ${MAINT_MAX_CONSECUTIVE_WORK_DAYS}.`;
    }
    if (weekdayIndex(date) === 6 && date >= MAINT_SUNDAY_START) {
      let sundays = 1;
      for (let d = addDays(date, -7); d >= MAINT_SUNDAY_START && days.get(d) === "trabalho"; d = addDays(d, -7)) sundays++;
      for (let d = addDays(date, 7); days.get(d) === "trabalho"; d = addDays(d, 7)) sundays++;
      if (sundays > MAINT_MAX_CONSECUTIVE_WORKED_SUNDAYS) {
        return `Ele ficaria ${sundays} domingos seguidos trabalhando; a lei pede folga no domingo ao menos 1 vez a cada 7 semanas.`;
      }
    }
  }
  return null;
}

// Semanas exibidas: a que contém amanhã e as 3 seguintes (segunda a domingo).
export function displayWeeks(tomorrow: string): { start: string; end: string }[] {
  const first = mondayOf(tomorrow);
  return Array.from({ length: MAINT_DISPLAY_WEEKS }, (_, i) => {
    const start = addDays(first, 7 * i);
    return { start, end: addDays(start, 6) };
  });
}

// Próximo domingo de folga (a partir de `from`) de uma posição, olhando até 3 meses à frente.
export function nextSundayOff(positions: MaintPosition[], positionId: string, from: string): string | null {
  let ym = from.slice(0, 7);
  for (let i = 0; i < 4; i++) {
    const d = sundayOffsForMonth(positions, ym).get(positionId);
    if (d && d >= from) return d;
    const [y, m] = ym.split("-").map(Number);
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return null;
}
