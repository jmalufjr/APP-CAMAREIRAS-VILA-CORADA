// Regras da Escala de Trabalho das camareiras (PRD_EscaladeTrabalho.md). Funções puras, sem banco.
import { isCarnivalDay } from "@/lib/holidays-br";

export const NEW_REGIME_START = "2026-12-16"; // primeira data da jornada 5x2
export const FIRST_5X2_PERIOD_END = "2026-12-20"; // a primeira semana 5x2 é menor (quarta a domingo)
export const WORK_40H_START = "2027-12-16"; // a partir daqui, 8h por dia (antes, 8h24)
export const SUNDAY_GROUP_A_REFERENCE = "2026-11-15"; // domingo em que o grupo A folgou
export const MAX_CONSECUTIVE_WORK_DAYS = 6;
export const LUNCH_MINUTES = 60;

export type DayKind = "trabalho" | "folga_fixa" | "folga_domingo";
export type SundayGroup = "A" | "B";

export type StaffRule = {
  id: string;
  name: string;
  offKept: number; // 0 = segunda ... 6 = domingo
  offOther: number;
  sundayGroup: SundayGroup | null;
  startDate: string;
  endDate: string | null;
};

export type Period = { start: string; end: string };

// ------------------------------------------------------------------ posições (desde 19/12/2026)
// Cada camareira ocupa uma posição ligada ao dia da folga fixa (0 = segunda ... 5 = sábado). A 2ª camareira de um dia
// (só a partir da 7ª camareira) tem as mesmas folgas e o mesmo grupo de domingo da 1ª.
export const SLOT_DAYS = [0, 1, 2, 3, 4, 5] as const;
export const SLOT_OTHER_OFF = [2, 2, 3, 1, 3, 1]; // 2ª folga na semana em que trabalha no domingo
export const SLOT_SUNDAY_GROUP: SundayGroup[] = ["B", "A", "A", "B", "B", "A"];
const SLOT_DAY_LABEL = ["da segunda", "da terça", "da quarta", "da quinta", "da sexta", "do sábado"];

export function slotLabel(day: number, rank: number): string {
  return `${rank === 2 ? "Segunda camareira" : "Camareira"} ${SLOT_DAY_LABEL[day] ?? "?"}`;
}
export function slotValue(day: number, rank: number): string {
  return `${day}-${rank}`;
}
export function parseSlot(value: string | null | undefined): { day: number; rank: number } | null {
  const m = /^([0-5])-([12])$/.exec(value ?? "");
  return m ? { day: Number(m[1]), rank: Number(m[2]) } : null;
}
export function slotRule(day: number) {
  return { offKept: day, offOther: SLOT_OTHER_OFF[day], sundayGroup: SLOT_SUNDAY_GROUP[day] };
}

// Posições que uma camareira pode escolher. `occupied` = posições ocupadas por OUTRAS camareiras (sem data de saída).
// 1ª do dia: se estiver livre. 2ª do dia: só com as 6 primeiras ocupadas e a 2ª daquele dia livre.
export function availableSlots(occupied: { day: number; rank: number }[], own?: { day: number; rank: number } | null) {
  const has = (d: number, r: number) => occupied.some((o) => o.day === d && o.rank === r);
  const allFirsts = SLOT_DAYS.every((d) => has(d, 1));
  const out: { day: number; rank: number }[] = [];
  for (const d of SLOT_DAYS) {
    if (!has(d, 1)) out.push({ day: d, rank: 1 });
    else if (allFirsts && !has(d, 2)) out.push({ day: d, rank: 2 });
  }
  if (own && !out.some((o) => o.day === own.day && o.rank === own.rank)) out.push(own);
  return out.sort((a, b) => a.day - b.day || a.rank - b.rank);
}

// Edição manual de um dia: confere a lei (5x2 com pelo menos 2 folgas na semana completa, domingo de folga ao menos
// de 15 em 15 dias e no máximo 6 dias seguidos de trabalho). `days` = os dias já conhecidos daquela camareira, com a
// mudança aplicada. Devolve a mensagem do problema ou null.
export function legalEditProblem(input: {
  days: Map<string, DayKind>;
  date: string;
  fullWeekDates: string[] | null; // os 7 dias da semana 5x2 do dia editado (null: semana incompleta ou regra antiga)
}): string | null {
  const { days, date } = input;
  if (input.fullWeekDates && input.fullWeekDates.every((d) => days.has(d))) {
    const offs = input.fullWeekDates.filter((d) => days.get(d) !== "trabalho").length;
    if (offs < 2) return "Na jornada 5x2 a camareira precisa de 2 folgas na semana. Dê a folga em outro dia antes de tirar esta.";
  }
  let run = 1;
  for (let d = addDays(date, -1); days.get(d) === "trabalho"; d = addDays(d, -1)) run++;
  for (let d = addDays(date, 1); days.get(d) === "trabalho"; d = addDays(d, 1)) run++;
  if (days.get(date) === "trabalho" && run > MAX_CONSECUTIVE_WORK_DAYS) {
    return `Com essa mudança ela trabalharia ${run} dias seguidos; o máximo é ${MAX_CONSECUTIVE_WORK_DAYS}.`;
  }
  // Domingos: nunca dois domingos seguidos trabalhando (folga no domingo ao menos a cada 15 dias).
  const sundays = [...days.keys()].filter((d) => weekdayIndex(d) === 6).sort();
  for (let i = 1; i < sundays.length; i++) {
    const a = sundays[i - 1];
    const b = sundays[i];
    if (dayDiff(b, a) === 7 && days.get(a) === "trabalho" && days.get(b) === "trabalho" && (a === date || b === date)) {
      return "Ela ficaria dois domingos seguidos trabalhando; a lei pede folga no domingo ao menos a cada 15 dias.";
    }
  }
  return null;
}

export const WEEKDAY_NAMES = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"];
export const WEEKDAY_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

// ------------------------------------------------------------------ datas (só calendário, sem fuso)
function parts(key: string): [number, number, number] {
  const [y, m, d] = key.split("-").map(Number);
  return [y, m, d];
}
export function addDays(key: string, n: number): string {
  const [y, m, d] = parts(key);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function dayDiff(a: string, b: string): number {
  const [ya, ma, da] = parts(a);
  const [yb, mb, db] = parts(b);
  return Math.round((Date.UTC(ya, ma - 1, da) - Date.UTC(yb, mb - 1, db)) / 86400000);
}
// 0 = segunda ... 6 = domingo
export function weekdayIndex(key: string): number {
  const [y, m, d] = parts(key);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
export function mondayOf(key: string): string {
  return addDays(key, -weekdayIndex(key));
}
export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

// Semana do regime 5x2 que contém `date` (a primeira vai de 16/12 a 20/12/2026; as demais, de segunda a domingo).
export function periodOf(date: string): Period {
  if (date <= FIRST_5X2_PERIOD_END) return { start: NEW_REGIME_START, end: FIRST_5X2_PERIOD_END };
  const start = mondayOf(date);
  return { start, end: addDays(start, 6) };
}

// Semanas 5x2 de `from` até `until` (inclusive), em ordem.
export function periodsBetween(from: string, until: string): Period[] {
  const out: Period[] = [];
  let p = periodOf(from < NEW_REGIME_START ? NEW_REGIME_START : from);
  while (p.start <= until) {
    out.push(p);
    p = periodOf(addDays(p.end, 1));
  }
  return out;
}

// ------------------------------------------------------------------ horários
export function workMinutes(date: string): number {
  return date >= WORK_40H_START ? 8 * 60 : 8 * 60 + 24;
}
export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
export function fromMinutes(total: number): string {
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
// Saída = chegada + jornada do dia + 1 hora de almoço.
export function departureFor(arrival: string, date: string): string {
  return fromMinutes(toMinutes(arrival) + workMinutes(date) + LUNCH_MINUTES);
}
export function shortTime(time: string | null | undefined): string {
  return time ? time.slice(0, 5) : "";
}

// ------------------------------------------------------------------ domingos e folgas
// Grupo que folga num domingo: A em 15/11/2026 e a cada 14 dias; B nos domingos intermediários.
export function sundayGroupOf(sunday: string): SundayGroup {
  const weeks = Math.round(dayDiff(sunday, SUNDAY_GROUP_A_REFERENCE) / 7);
  return ((weeks % 2) + 2) % 2 === 0 ? "A" : "B";
}

// Grupo de uma camareira nova: o que tem menos camareiras; empatado, o que folga no segundo domingo seguinte.
export function groupForNewStaff(groups: (SundayGroup | null)[], today: string): SundayGroup {
  const a = groups.filter((g) => g === "A").length;
  const b = groups.filter((g) => g === "B").length;
  if (a !== b) return a < b ? "A" : "B";
  const nextSunday = addDays(today, 6 - weekdayIndex(today) || 7);
  return sundayGroupOf(addDays(nextSunday, 7));
}

export function isActiveOn(staff: StaffRule, date: string): boolean {
  return staff.startDate <= date && (!staff.endDate || staff.endDate >= date);
}

// Folgas da semana que começa em `monday`, pela regra fixa: na semana em que o grupo dela folga no domingo,
// domingo + offKept; nas outras, offKept + offOther. Quem tem o domingo como folga fixa não entra no revezamento.
export function patternOffs(staff: StaffRule, monday: string): Map<string, DayKind> {
  const offs = new Map<string, DayKind>();
  const sunday = addDays(monday, 6);
  if (!staff.sundayGroup || staff.offKept === 6 || staff.offOther === 6) {
    offs.set(addDays(monday, staff.offKept), "folga_fixa");
    offs.set(addDays(monday, staff.offOther), "folga_fixa");
  } else if (sundayGroupOf(sunday) === staff.sundayGroup) {
    offs.set(sunday, "folga_domingo");
    offs.set(addDays(monday, staff.offKept), "folga_fixa");
  } else {
    offs.set(addDays(monday, staff.offKept), "folga_fixa");
    offs.set(addDays(monday, staff.offOther), "folga_fixa");
  }
  return offs;
}

function maxRun(workFlags: boolean[]): number {
  let run = 0;
  let max = 0;
  for (const w of workFlags) {
    run = w ? run + 1 : 0;
    max = Math.max(max, run);
  }
  return max;
}

// Semana do Carnaval (a que começa na segunda de Carnaval): 5 camareiras na segunda, terça e quarta de Cinzas e 4 na
// quinta, sexta e sábado. Para isso, folgas fixas de segunda a quarta são levadas para quinta a sábado, só naquela
// semana, sem passar de 6 dias seguidos de trabalho. Nas demais semanas valem as folgas fixas.
export function isCarnivalWeek(monday: string): boolean {
  return weekdayIndex(monday) === 0 && isCarnivalDay(monday) && isCarnivalDay(addDays(monday, 2));
}

export function weekOffs(staffList: StaffRule[], monday: string): Map<string, Map<string, DayKind>> {
  const result = new Map<string, Map<string, DayKind>>();
  staffList.forEach((s) => result.set(s.id, patternOffs(s, monday)));
  if (!isCarnivalWeek(monday)) return result;

  const presentOn = (date: string) =>
    staffList.filter((s) => isActiveOn(s, date) && !result.get(s.id)!.has(date)).length;
  const runOk = (s: StaffRule, offs: Map<string, DayKind>) => {
    const prev = patternOffs(s, addDays(monday, -7));
    const next = patternOffs(s, addDays(monday, 7));
    const flags = datesBetween(addDays(monday, -7), addDays(monday, 13)).map((d) => !(prev.has(d) || offs.has(d) || next.has(d)));
    return maxRun(flags) <= MAX_CONSECUTIVE_WORK_DAYS;
  };
  const early = [0, 1, 2].map((i) => addDays(monday, i));
  const late = [3, 4, 5].map((i) => addDays(monday, i));
  for (let guard = 0; guard < 12; guard++) {
    const src = [...early].sort((a, b) => presentOn(a) - presentOn(b) || a.localeCompare(b))[0];
    const dst = [...late].sort((a, b) => presentOn(b) - presentOn(a) || a.localeCompare(b))[0];
    if (presentOn(src) >= presentOn(dst)) break;
    let moved = false;
    for (const s of staffList) {
      const offs = result.get(s.id)!;
      if (offs.get(src) !== "folga_fixa" || offs.has(dst) || !isActiveOn(s, dst)) continue;
      const trial = new Map(offs);
      trial.delete(src);
      trial.set(dst, "folga_fixa");
      if (!runOk(s, trial)) continue;
      result.set(s.id, trial);
      moved = true;
      break;
    }
    if (!moved) break;
  }
  return result;
}

// ------------------------------------------------------------------ rodízio semanal
// Distribui as camareiras da semana nos serviços (em ordem de preferência): um serviço para cada uma; se houver mais
// camareiras que serviços, as que sobram vão para o último (Ajuda geral); se houver menos, só os primeiros recebem.
// Regras rígidas: (1) ninguém repete um serviço antes de passar por todos os outros (o último serviço, quando recebe
// mais de uma camareira, é a única exceção, porque a conta não fecha de outro jeito); (2) ninguém fica no mesmo serviço
// em duas semanas seguidas. Entre as distribuições válidas, vale quem está há mais tempo sem fazer cada serviço, e só
// é aceita uma distribuição que deixe as próximas 4 semanas também possíveis (para não entrar num beco sem saída).
// Escolhas travadas pelo admin/gerente (locked) ficam como estão.
const ROTATION_LOOKAHEAD_WEEKS = 4;
const ROTATION_NODE_LIMIT = 20000;

function weekSlots(count: number, services: string[]): string[] {
  const k = services.length;
  const last = services[k - 1];
  return count >= k ? [...services, ...Array(count - k).fill(last)] : services.slice(0, count);
}

function weeksSince(history: string[] | undefined, serviceId: string): number {
  const h = history ?? [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] === serviceId) return h.length - i;
  return Infinity;
}

// Distribuições possíveis das camareiras `ids` nas vagas `slots` (sem repetir combinações iguais).
function* distributions(ids: string[], slots: string[]): Generator<string[]> {
  const used = new Array(slots.length).fill(false);
  const pick: string[] = [];
  function* rec(i: number): Generator<string[]> {
    if (i === ids.length) {
      yield [...pick];
      return;
    }
    const tried = new Set<string>();
    for (let j = 0; j < slots.length; j++) {
      if (used[j] || tried.has(slots[j])) continue;
      tried.add(slots[j]);
      used[j] = true;
      pick.push(slots[j]);
      yield* rec(i + 1);
      used[j] = false;
      pick.pop();
    }
  }
  yield* rec(0);
}

export function assignWeekHomes(input: {
  staffIds: string[];
  services: string[];
  history: Map<string, string[]>; // serviços da camareira nas semanas anteriores, do mais antigo ao mais recente
  locked?: Map<string, string>;
}): Map<string, string> {
  const { staffIds, services } = input;
  const locked = input.locked ?? new Map<string, string>();
  const result = new Map<string, string>();
  if (services.length === 0 || staffIds.length === 0) return result;
  const k = services.length;
  const last = services[k - 1];
  const overflow = staffIds.length > k;

  const violates = (history: string[] | undefined, serviceId: string) => {
    const w = weeksSince(history, serviceId);
    if (w === 1) return true; // mesma de semana anterior
    if (serviceId === last && overflow) return false;
    return w < k; // repetir antes de completar a volta
  };

  const slots = weekSlots(staffIds.length, services);
  for (const [staffId, serviceId] of locked) {
    if (!staffIds.includes(staffId)) continue;
    result.set(staffId, serviceId);
    const i = slots.indexOf(serviceId);
    if (i >= 0) slots.splice(i, 1);
    else if (slots.lastIndexOf(last) >= 0) slots.splice(slots.lastIndexOf(last), 1);
    else slots.pop();
  }
  const free = staffIds.filter((id) => !result.has(id));
  while (slots.length < free.length) slots.push(last);

  // Continuação possível nas próximas semanas (todas livres), só com distribuições válidas.
  let nodes = 0;
  const feasible = (history: Map<string, string[]>, depth: number): boolean => {
    if (depth === 0) return true;
    if (++nodes > ROTATION_NODE_LIMIT) return true; // limite de busca: aceita a escolha atual
    const allSlots = weekSlots(staffIds.length, services);
    for (const opt of distributions(staffIds, allSlots)) {
      if (opt.some((svc, i) => violates(history.get(staffIds[i]), svc))) continue;
      const next = new Map(history);
      staffIds.forEach((id, i) => next.set(id, [...(history.get(id) ?? []), opt[i]]));
      if (feasible(next, depth - 1)) return true;
    }
    return false;
  };

  const options: { pick: string[]; bad: number; cost: number }[] = [];
  for (const opt of distributions(free, slots)) {
    let bad = 0;
    let cost = 0;
    opt.forEach((svc, i) => {
      const h = input.history.get(free[i]);
      if (violates(h, svc)) bad++;
      cost -= Math.min(weeksSince(h, svc), 30);
    });
    options.push({ pick: opt, bad, cost });
  }
  options.sort((a, b) => a.bad - b.bad || a.cost - b.cost);

  let chosen = options[0]?.pick ?? [];
  for (const o of options) {
    if (o.bad > 0) break;
    const next = new Map(input.history);
    free.forEach((id, i) => next.set(id, [...(input.history.get(id) ?? []), o.pick[i]]));
    for (const [id, svc] of result) next.set(id, [...(input.history.get(id) ?? []), svc]);
    nodes = 0;
    if (feasible(next, ROTATION_LOOKAHEAD_WEEKS)) {
      chosen = o.pick;
      break;
    }
  }
  free.forEach((id, i) => result.set(id, chosen[i] ?? last));
  return result;
}

// ------------------------------------------------------------------ escala do dia (substituições)
// Com N camareiras trabalhando no dia, só os N primeiros serviços são feitos (com mais gente que serviços, as que
// sobram ficam no último). Quem está no seu serviço da semana continua nele; o serviço de quem está de folga é coberto
// por quem é de um serviço que não será feito naquele dia (substituta). Desempate: não ter sido, na semana anterior nem
// na seguinte, do mesmo serviço que vai cobrir; depois, menos substituições no mês; depois, a de serviço menos
// importante; depois, a ordem da lista.
export function allocateDay(input: {
  present: string[]; // em ordem da lista
  homes: Map<string, string>;
  services: string[]; // em ordem de preferência
  locked?: Map<string, string>; // dias travados à mão: camareira -> serviço
  prevHome?: Map<string, string | undefined>;
  nextHome?: Map<string, string | undefined>;
  subsCount?: Map<string, number>;
}): Map<string, { serviceId: string; substitute: boolean }> {
  const { present, homes, services } = input;
  const locked = input.locked ?? new Map<string, string>();
  const out = new Map<string, { serviceId: string; substitute: boolean }>();
  if (services.length === 0) return out;
  const last = services[services.length - 1];
  const pos = new Map(services.map((s, i) => [s, i]));
  const needed = services.slice(0, Math.min(present.length, services.length));
  const taken = new Set<string>();

  for (const id of present) {
    const svc = locked.get(id);
    if (svc) {
      out.set(id, { serviceId: svc, substitute: homes.get(id) !== svc });
      taken.add(svc);
    }
  }
  for (const id of present) {
    if (out.has(id)) continue;
    const home = homes.get(id);
    // Quem é do último serviço (Ajuda geral) não fica nele de saída: primeiro cobre as folgas dos serviços mais
    // importantes; quem sobrar volta para ele no fim.
    if (home && home !== last && needed.includes(home) && !taken.has(home)) {
      out.set(id, { serviceId: home, substitute: false });
      taken.add(home);
    }
  }
  for (const vacant of needed) {
    if (taken.has(vacant)) continue;
    const candidates = present.filter((id) => !out.has(id));
    if (candidates.length === 0) break;
    candidates.sort((a, b) => {
      const ra = input.prevHome?.get(a) === vacant || input.nextHome?.get(a) === vacant ? 1 : 0;
      const rb = input.prevHome?.get(b) === vacant || input.nextHome?.get(b) === vacant ? 1 : 0;
      if (ra !== rb) return ra - rb;
      const sa = input.subsCount?.get(a) ?? 0;
      const sb = input.subsCount?.get(b) ?? 0;
      if (sa !== sb) return sa - sb;
      const pa = pos.get(homes.get(a) ?? "") ?? services.length;
      const pb = pos.get(homes.get(b) ?? "") ?? services.length;
      if (pa !== pb) return pb - pa;
      return present.indexOf(a) - present.indexOf(b);
    });
    const chosen = candidates[0];
    out.set(chosen, { serviceId: vacant, substitute: homes.get(chosen) !== vacant });
    taken.add(vacant);
  }
  for (const id of present) {
    if (out.has(id)) continue;
    out.set(id, { serviceId: last, substitute: homes.get(id) !== last });
  }
  return out;
}

// ------------------------------------------------------------------ avisos
// Sequências de mais de 6 dias seguidos de trabalho (proibidas: o descanso semanal tem de vir antes do 7º dia).
export function longRuns(days: { date: string; working: boolean }[]): { start: string; end: string; length: number }[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const out: { start: string; end: string; length: number }[] = [];
  let start: string | null = null;
  let len = 0;
  let prevDate: string | null = null;
  const flush = (end: string | null) => {
    if (start && end && len > MAX_CONSECUTIVE_WORK_DAYS) out.push({ start, end, length: len });
  };
  for (const d of sorted) {
    const contiguous = prevDate ? dayDiff(d.date, prevDate) === 1 : true;
    if (d.working && contiguous && start) {
      len++;
    } else if (d.working) {
      flush(prevDate);
      start = d.date;
      len = 1;
    } else {
      flush(prevDate);
      start = null;
      len = 0;
    }
    prevDate = d.date;
  }
  flush(prevDate);
  return out;
}
