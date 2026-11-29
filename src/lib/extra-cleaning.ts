import { isHolidayForExtraCleaning } from "@/lib/holidays-br";

// Regras de alocação da "Limpeza adicional" (PRD_limpeza_adicional.md). Funções puras, sem I/O.
// A limpeza adicional é um acréscimo a uma tarefa de troca / saída com chegada / somente saída,
// no máximo uma vez por semana (segunda a domingo) por suíte.

export type ExtraBaseType = "troca" | "preparacao" | "somente_saida";

// Preferência de tipo (menor = escolhido antes): somente saída, saída com chegada, troca (desde 10/11/2026).
const TYPE_PREFERENCE: Record<ExtraBaseType, number> = { somente_saida: 0, preparacao: 1, troca: 2 };

export const EXTRA_BASE_TYPES: ExtraBaseType[] = ["troca", "preparacao", "somente_saida"];

export type ExtraCandidate = {
  taskId: string;
  date: string; // YYYY-MM-DD
  roomId: string;
  roomNumber: number;
  type: ExtraBaseType;
};

export type ExtraFlagged = { date: string; roomId: string };

// 0 = domingo ... 6 = sábado, a partir de "YYYY-MM-DD" (sem fuso: é só calendário).
function weekday(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// Segunda = 0 ... domingo = 6.
export function weekIndex(dateKey: string): number {
  return (weekday(dateKey) + 6) % 7;
}

function addDays(dateKey: string, n: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function weekStartKey(dateKey: string): string {
  return addDays(dateKey, -weekIndex(dateKey));
}

// Teto base por dia: segunda a quarta 3, quinta 2, sexta a domingo 3.
export function baseCap(dateKey: string): number {
  return weekIndex(dateKey) === 3 ? 2 : 3;
}

// Escolhe quais tarefas recebem a limpeza adicional nos `days` (em ordem). `flagged` traz tudo que
// já está marcado na semana (inclusive dias passados e tarefas já escolhidas, que nunca mudam).
// `priorityRooms` são as suítes que ficaram sem limpeza adicional na semana anterior.
export function planExtraCleaning(input: {
  days: string[];
  flagged: ExtraFlagged[];
  candidates: ExtraCandidate[];
  priorityRooms?: Set<string>;
}): string[] {
  const priority = input.priorityRooms ?? new Set<string>();
  const flaggedCountByDate = new Map<string, number>();
  const flaggedRooms = new Set<string>(); // por semana: "weekStart:roomId"
  const bump = (date: string) => flaggedCountByDate.set(date, (flaggedCountByDate.get(date) ?? 0) + 1);
  input.flagged.forEach((f) => {
    bump(f.date);
    flaggedRooms.add(`${weekStartKey(f.date)}:${f.roomId}`);
  });

  const chosen: string[] = [];
  for (const day of input.days) {
    const wk = weekStartKey(day);
    const idx = weekIndex(day);
    const base = baseCap(day);

    // Folga acumulada de segunda a quinta anteriores a este dia: permite +1 acima do teto.
    let cap = base;
    if (idx <= 3) {
      let deficit = 0;
      for (let i = 0; i < idx; i++) {
        const prev = addDays(wk, i);
        deficit += Math.max(0, baseCap(prev) - (flaggedCountByDate.get(prev) ?? 0));
      }
      if (deficit > 0) cap = base + 1;
    }

    const free = cap - (flaggedCountByDate.get(day) ?? 0);
    if (free <= 0) continue;

    const eligible = input.candidates
      .filter((c) => c.date === day && !flaggedRooms.has(`${wk}:${c.roomId}`))
      .sort((a, b) => {
        const pa = priority.has(a.roomId) ? 0 : 1;
        const pb = priority.has(b.roomId) ? 0 : 1;
        if (pa !== pb) return pa - pb;
        if (TYPE_PREFERENCE[a.type] !== TYPE_PREFERENCE[b.type]) return TYPE_PREFERENCE[a.type] - TYPE_PREFERENCE[b.type];
        return a.roomNumber - b.roomNumber;
      });

    for (const c of eligible.slice(0, free)) {
      chosen.push(c.taskId);
      bump(day);
      flaggedRooms.add(`${wk}:${c.roomId}`);
    }
  }
  return chosen;
}

// ---------------------------------------------------------------------------------------------
// Regras V2 (a partir da distribuição de 11/11/2026), no lugar do teto 3/2/3 e da folga +1:
//  - no máximo 3 por dia; o teto do dia depende de quantas suítes têm serviço nele:
//    até 5 suítes → 3; de 6 a 9 → 2; mais de 9 → 0;
//  - continuam: prioridade de quem ficou sem na semana anterior, no máximo 1 por suíte por semana,
//    preferência de tipo (somente saída > saída com chegada > troca) e ordem de prioridade dos dias.
// ---------------------------------------------------------------------------------------------

export const EXTRA_RULES_V2_START = "2026-11-11";

export function dayCapV2(suitesWithService: number): number {
  if (suitesWithService <= 5) return 3;
  if (suitesWithService <= 9) return 2;
  return 0;
}

// Prioridade do dia na semana (menor = alocado primeiro): seg, ter, qua, qui, sex, depois domingo e,
// por último, sábado. Se a semana começa com feriados seguidos (segunda; segunda e terça; segunda a
// quarta... — feriadão que se junta ao fim de semana anterior, e o Carnaval de segunda a quarta), esses
// dias passam a ter a mesma prioridade do domingo e a contagem normal recomeça no primeiro dia útil
// seguinte. O sábado continua sempre por último.
export function dayPriorityTier(dateKey: string): number {
  const idx = weekIndex(dateKey);
  if (idx === 6) return 5; // domingo
  if (idx === 5) return 6; // sábado
  const wk = weekStartKey(dateKey);
  let holidayRun = 0;
  while (holidayRun < 5 && isHolidayForExtraCleaning(addDays(wk, holidayRun))) holidayRun++;
  return idx < holidayRun ? 5 : idx - holidayRun;
}

export function planExtraCleaningV2(input: {
  days: string[];
  flagged: ExtraFlagged[];
  candidates: ExtraCandidate[];
  priorityRooms?: Set<string>;
  // Quantas suítes têm serviço em cada dia (qualquer tipo, sem cancelados).
  suitesWithServiceByDate: Map<string, number>;
}): string[] {
  const priority = input.priorityRooms ?? new Set<string>();
  const countByDate = new Map<string, number>();
  const flaggedRooms = new Set<string>(); // "weekStart:roomId"
  const bump = (date: string) => countByDate.set(date, (countByDate.get(date) ?? 0) + 1);
  input.flagged.forEach((f) => {
    bump(f.date);
    flaggedRooms.add(`${weekStartKey(f.date)}:${f.roomId}`);
  });

  const ordered = [...input.days].sort((a, b) => dayPriorityTier(a) - dayPriorityTier(b) || a.localeCompare(b));
  const chosen: string[] = [];
  for (const day of ordered) {
    const wk = weekStartKey(day);
    const cap = dayCapV2(input.suitesWithServiceByDate.get(day) ?? 0);
    const free = cap - (countByDate.get(day) ?? 0);
    if (free <= 0) continue;

    const eligible = input.candidates
      .filter((c) => c.date === day && !flaggedRooms.has(`${wk}:${c.roomId}`))
      .sort((a, b) => {
        const pa = priority.has(a.roomId) ? 0 : 1;
        const pb = priority.has(b.roomId) ? 0 : 1;
        if (pa !== pb) return pa - pb;
        if (TYPE_PREFERENCE[a.type] !== TYPE_PREFERENCE[b.type]) return TYPE_PREFERENCE[a.type] - TYPE_PREFERENCE[b.type];
        return a.roomNumber - b.roomNumber;
      });

    for (const c of eligible.slice(0, free)) {
      chosen.push(c.taskId);
      bump(day);
      flaggedRooms.add(`${wk}:${c.roomId}`);
    }
  }
  return chosen;
}

// ---------------------------------------------------------------------------------------------
// Regras V3 (a partir da distribuição de 30/11/2026), no lugar de "uma vez por semana":
//  - cada suíte recebe a limpeza adicional no máximo UMA VEZ A CADA DUAS SEMANAS: uma suíte só é escolhida se
//    não houver outra limpeza adicional dela (já feita ou já marcada) a menos de 14 dias, para trás ou para frente;
//  - a limpeza adicional deixa de ser alocada a "saída com chegada": só a troca e a somente saída recebem.
//  - continuam: teto por dia (V2), ordem de prioridade dos dias, preferência de tipo (somente saída > troca) e
//    prioridade das suítes que ficaram sem limpeza adicional no período anterior (agora as duas semanas anteriores).
// ---------------------------------------------------------------------------------------------

export const EXTRA_RULES_V3_START = "2026-11-30";

// Mínimo de dias entre duas limpezas adicionais da mesma suíte (duas semanas).
export const EXTRA_MIN_GAP_DAYS = 14;

// Tipos que recebem a limpeza adicional na alocação automática a partir da V3.
export const EXTRA_BASE_TYPES_V3: ExtraBaseType[] = ["troca", "somente_saida"];

function dayDiff(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(ya, ma - 1, da) - Date.UTC(yb, mb - 1, db)) / 86400000);
}

function groupByRoom(flagged: ExtraFlagged[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  flagged.forEach((f) => map.set(f.roomId, [...(map.get(f.roomId) ?? []), f.date]));
  return map;
}

// Verdadeiro se a suíte já tem outra limpeza adicional a menos de 14 dias de `date`.
function tooClose(date: string, dates: string[] | undefined): boolean {
  return (dates ?? []).some((d) => Math.abs(dayDiff(date, d)) < EXTRA_MIN_GAP_DAYS);
}

export function planExtraCleaningV3(input: {
  days: string[];
  flagged: ExtraFlagged[]; // tudo que já está marcado, de 14 dias antes até 14 dias depois dos dias planejados
  candidates: ExtraCandidate[];
  priorityRooms?: Set<string>;
  suitesWithServiceByDate: Map<string, number>;
}): string[] {
  const priority = input.priorityRooms ?? new Set<string>();
  const countByDate = new Map<string, number>();
  const datesByRoom = groupByRoom(input.flagged);
  const bump = (date: string) => countByDate.set(date, (countByDate.get(date) ?? 0) + 1);
  input.flagged.forEach((f) => bump(f.date));

  const ordered = [...input.days].sort((a, b) => dayPriorityTier(a) - dayPriorityTier(b) || a.localeCompare(b));
  const chosen: string[] = [];
  for (const day of ordered) {
    const free = dayCapV2(input.suitesWithServiceByDate.get(day) ?? 0) - (countByDate.get(day) ?? 0);
    if (free <= 0) continue;

    const eligible = input.candidates
      .filter((c) => c.date === day && c.type !== "preparacao" && !tooClose(day, datesByRoom.get(c.roomId)))
      .sort((a, b) => {
        const pa = priority.has(a.roomId) ? 0 : 1;
        const pb = priority.has(b.roomId) ? 0 : 1;
        if (pa !== pb) return pa - pb;
        if (TYPE_PREFERENCE[a.type] !== TYPE_PREFERENCE[b.type]) return TYPE_PREFERENCE[a.type] - TYPE_PREFERENCE[b.type];
        return a.roomNumber - b.roomNumber;
      });

    let remaining = free;
    for (const c of eligible) {
      if (remaining <= 0) break;
      if (tooClose(day, datesByRoom.get(c.roomId))) continue;
      chosen.push(c.taskId);
      remaining--;
      bump(day);
      datesByRoom.set(c.roomId, [...(datesByRoom.get(c.roomId) ?? []), day]);
    }
  }
  return chosen;
}

// Das limpezas adicionais já marcadas e ainda alteráveis (pendentes, sem camareira, não travadas pelo admin) a partir
// da V3, devolve as que não cumprem mais as regras novas e precisam perder a marca: as de "saída com chegada" e as
// que ficam a menos de 14 dias de outra da mesma suíte (vale a mais antiga; as fixas — já escolhidas ou travadas —
// nunca saem).
export function extraCleaningToRemoveV3(input: {
  adjustable: { taskId: string; date: string; roomId: string; type: ExtraBaseType }[];
  fixed: ExtraFlagged[];
}): string[] {
  const datesByRoom = groupByRoom(input.fixed);
  const remove: string[] = [];
  const sorted = [...input.adjustable].sort((a, b) => a.date.localeCompare(b.date) || a.roomId.localeCompare(b.roomId));
  for (const t of sorted) {
    if (t.type === "preparacao" || tooClose(t.date, datesByRoom.get(t.roomId))) {
      remove.push(t.taskId);
      continue;
    }
    datesByRoom.set(t.roomId, [...(datesByRoom.get(t.roomId) ?? []), t.date]);
  }
  return remove;
}
