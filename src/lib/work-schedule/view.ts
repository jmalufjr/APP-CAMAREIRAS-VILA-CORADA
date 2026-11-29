// Monta a Escala de Trabalho para as telas (somente leitura do banco).
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCarnivalDay, isNationalHoliday } from "@/lib/holidays-br";
import {
  WEEKDAY_NAMES,
  addDays,
  datesBetween,
  longRuns,
  shortTime,
  sundayGroupOf,
  weekdayIndex,
  type DayKind,
} from "@/lib/work-schedule/rules";

export type ScheduleService = { id: string; position: number; name: string; description: string | null; arrival: string; active: boolean };
export type ScheduleStaff = {
  id: string;
  name: string;
  offKept: number;
  offOther: number;
  sundayGroup: "A" | "B" | null;
  startDate: string;
  endDate: string | null;
};
export type ScheduleCell = {
  kind: DayKind;
  serviceId: string | null;
  substitute: boolean;
  arrival: string;
  departure: string;
  locked: boolean;
};
export type ScheduleWeek = {
  weekId: string | null;
  start: string;
  end: string;
  regime: "antigo" | "5x2";
  dates: string[];
  holidays: Record<string, string>; // data -> "Feriado" | "Carnaval"
  rows: {
    staffId: string;
    name: string;
    weekService: { serviceId: string; arrival: string; departure: string; locked: boolean } | null;
    cells: Record<string, ScheduleCell>;
  }[];
  folgas: { name: string; text: string }[];
  sundayNotes: string[]; // semanas antigas: quem folga no domingo
};

export function dayLabel(date: string): string {
  return `${WEEKDAY_NAMES[weekdayIndex(date)].replace("-feira", "")} ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export async function loadScheduleBase(supabase: SupabaseClient) {
  const [{ data: services }, { data: staff }] = await Promise.all([
    supabase.from("work_service_types").select("id, position, name, description, arrival_time, active").order("position"),
    supabase.from("work_staff").select("id, name, off_kept, off_other, sunday_group, start_date, end_date, position").order("position").order("name"),
  ]);
  return {
    services: (services ?? []).map((s) => ({
      id: s.id as string,
      position: s.position as number,
      name: s.name as string,
      description: (s.description as string | null) ?? null,
      arrival: shortTime(s.arrival_time as string),
      active: !!s.active,
    })) as ScheduleService[],
    staff: (staff ?? []).map((s) => ({
      id: s.id as string,
      name: s.name as string,
      offKept: s.off_kept as number,
      offOther: s.off_other as number,
      sundayGroup: (s.sunday_group as "A" | "B" | null) ?? null,
      startDate: s.start_date as string,
      endDate: (s.end_date as string | null) ?? null,
    })) as ScheduleStaff[],
  };
}

// Semanas (da tabela work_weeks) que tocam o intervalo [from, to], com a escala de cada uma.
export async function loadScheduleWeeks(supabase: SupabaseClient, from: string, to: string, staffList: ScheduleStaff[]): Promise<ScheduleWeek[]> {
  const { data: weeks } = await supabase
    .from("work_weeks")
    .select("id, start_date, end_date, regime")
    .lte("start_date", to)
    .gte("end_date", from)
    .order("start_date");
  const weekIds = (weeks ?? []).map((w) => w.id as string);
  if (weekIds.length === 0) return [];
  const [{ data: assigns }, { data: days }] = await Promise.all([
    supabase.from("work_week_assignments").select("week_id, staff_id, service_type_id, arrival_time, departure_time, locked").in("week_id", weekIds),
    supabase
      .from("work_days")
      .select("date, staff_id, week_id, kind, service_type_id, substitute, arrival_time, departure_time, locked")
      .in("week_id", weekIds)
      .order("date"),
  ]);
  const nameOf = new Map(staffList.map((s) => [s.id, s.name]));
  const order = new Map(staffList.map((s, i) => [s.id, i]));

  return (weeks ?? []).map((w) => {
    const start = w.start_date as string;
    const end = w.end_date as string;
    const regime = w.regime as "antigo" | "5x2";
    const dates = datesBetween(start, end);
    const holidays: Record<string, string> = {};
    dates.forEach((d) => {
      if (isCarnivalDay(d)) holidays[d] = "Carnaval";
      else if (isNationalHoliday(d)) holidays[d] = "Feriado";
    });
    const weekAssigns = (assigns ?? []).filter((a) => a.week_id === w.id);
    const weekDays = (days ?? []).filter((d) => d.week_id === w.id);
    const staffIds = Array.from(new Set([...weekAssigns.map((a) => a.staff_id as string), ...weekDays.map((d) => d.staff_id as string)]));
    staffIds.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));

    const rows = staffIds.map((staffId) => {
      const a = weekAssigns.find((x) => x.staff_id === staffId);
      const cells: Record<string, ScheduleCell> = {};
      weekDays
        .filter((d) => d.staff_id === staffId)
        .forEach((d) => {
          cells[d.date as string] = {
            kind: d.kind as DayKind,
            serviceId: (d.service_type_id as string | null) ?? null,
            substitute: !!d.substitute,
            arrival: shortTime(d.arrival_time as string | null),
            departure: shortTime(d.departure_time as string | null),
            locked: !!d.locked,
          };
        });
      return {
        staffId,
        name: nameOf.get(staffId) ?? "—",
        weekService: a
          ? {
              serviceId: a.service_type_id as string,
              arrival: shortTime(a.arrival_time as string | null),
              departure: shortTime(a.departure_time as string | null),
              locked: !!a.locked,
            }
          : null,
        cells,
      };
    });

    // Linhas de folga: folgas fixas em ordem e, por último, o domingo quinzenal.
    const folgas = rows
      .map((r) => {
        // Semana maior que 7 dias (07/12 a 15/12/2026): o mesmo dia da semana aparece duas vezes, então mostra a data.
        const label = (d: string, name: string) => (dates.length > 7 ? `${name} (${d.slice(8, 10)}/${d.slice(5, 7)})` : name);
        const fixed = dates.filter((d) => r.cells[d]?.kind === "folga_fixa").map((d) => label(d, WEEKDAY_NAMES[weekdayIndex(d)]));
        const sunday = dates.filter((d) => r.cells[d]?.kind === "folga_domingo").map((d) => label(d, "domingo"));
        const parts = [...fixed, ...sunday];
        return parts.length > 0 ? { name: r.name, text: parts.join(", ") } : null;
      })
      .filter((x): x is { name: string; text: string } => !!x);

    // Semanas antigas: quem folga em cada domingo (grupos A e B).
    const sundayNotes =
      regime === "antigo"
        ? dates
            .filter((d) => weekdayIndex(d) === 6)
            .map((sunday) => {
              const group = sundayGroupOf(sunday);
              const names = staffList.filter((s) => s.sundayGroup === group && s.startDate <= sunday && (!s.endDate || s.endDate >= sunday)).map((s) => s.name);
              return `Folga no domingo ${sunday.slice(8, 10)}/${sunday.slice(5, 7)}: ${names.join(", ") || "—"}`;
            })
        : [];

    return { weekId: w.id as string, start, end, regime, dates, holidays, rows, folgas, sundayNotes };
  });
}

// Avisos para o admin/gerente: mais de 6 dias seguidos de trabalho e semanas com número de folgas diferente de 2.
export function scheduleWarnings(weeks: ScheduleWeek[]): string[] {
  const out: string[] = [];
  const byStaff = new Map<string, { name: string; days: { date: string; working: boolean }[] }>();
  for (const w of weeks) {
    for (const r of w.rows) {
      const entry = byStaff.get(r.staffId) ?? { name: r.name, days: [] };
      w.dates.forEach((d) => {
        if (r.cells[d]) entry.days.push({ date: d, working: r.cells[d].kind === "trabalho" });
      });
      byStaff.set(r.staffId, entry);
      const fullWeek = w.regime === "5x2" && w.dates.length === 7;
      const offs = w.dates.filter((d) => r.cells[d] && r.cells[d].kind !== "trabalho").length;
      if (fullWeek && Object.keys(r.cells).length === 7 && offs !== 2) {
        out.push(`${r.name} tem ${offs} folga(s) na semana de ${w.start.slice(8, 10)}/${w.start.slice(5, 7)} (o 5x2 pede 2).`);
      }
    }
  }
  for (const { name, days } of byStaff.values()) {
    for (const run of longRuns(days)) {
      out.push(
        `${name} trabalha ${run.length} dias seguidos (${run.start.slice(8, 10)}/${run.start.slice(5, 7)} a ${run.end.slice(8, 10)}/${run.end.slice(5, 7)}); o descanso semanal precisa vir antes do 7º dia.`
      );
    }
  }
  return out;
}

export function sundayGroupLabel(group: "A" | "B" | null, today: string): string {
  if (!group) return "folga fixa no domingo";
  let d = addDays(today, (6 - weekdayIndex(today) + 7) % 7);
  for (let i = 0; i < 3 && sundayGroupOf(d) !== group; i++) d = addDays(d, 7);
  return `grupo ${group} (próximo domingo de folga: ${d.slice(8, 10)}/${d.slice(5, 7)})`;
}
