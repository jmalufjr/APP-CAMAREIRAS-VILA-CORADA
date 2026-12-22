// Monta a Escala dos funcionários de manutenção para as telas (somente leitura do banco).
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCarnivalDay, isCarnivalSunday, isNationalHoliday } from "@/lib/holidays-br";
import { WEEKDAY_NAMES, datesBetween, longRuns, shortTime, weekdayIndex } from "@/lib/work-schedule/rules";
import { positionLabel, type MaintKind } from "@/lib/maint-schedule/rules";

export async function loadMaintPositions(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("maint_positions")
    .select("id, number, off_a, off_b, off_kept, sunday_ordinal, profile_id, profiles(name)")
    .order("number");
  return (data ?? []).map((r) => {
    const prof = r.profiles as unknown as { name: string } | null;
    return {
      id: r.id as string,
      number: r.number as number,
      offA: r.off_a as number,
      offB: r.off_b as number,
      offKept: r.off_kept as number,
      sundayOrdinal: r.sunday_ordinal as number,
      profileId: (r.profile_id as string | null) ?? null,
      personName: prof?.name ?? null,
    };
  });
}
export type MaintPositionRow = Awaited<ReturnType<typeof loadMaintPositions>>[number];

export function rowLabel(p: { number: number; personName: string | null }): string {
  return `${positionLabel(p.number)} · ${p.personName ?? "vaga"}`;
}

export type MaintCell = { kind: MaintKind; arrival: string; departure: string; locked: boolean };
export type MaintWeek = {
  start: string;
  end: string;
  dates: string[];
  holidays: Record<string, string>;
  rows: { positionId: string; label: string; cells: Record<string, MaintCell> }[];
  folgas: { label: string; text: string }[];
};

export async function loadMaintWeeks(
  supabase: SupabaseClient,
  periods: { start: string; end: string }[],
  positions: MaintPositionRow[]
): Promise<MaintWeek[]> {
  const from = periods[0].start;
  const to = periods[periods.length - 1].end;
  const { data: days } = await supabase
    .from("maint_days")
    .select("position_id, date, kind, arrival_time, departure_time, locked")
    .gte("date", from)
    .lte("date", to)
    .order("date");
  return periods.map(({ start, end }) => {
    const dates = datesBetween(start, end);
    const holidays: Record<string, string> = {};
    dates.forEach((d) => {
      if (isCarnivalDay(d) || isCarnivalSunday(d)) holidays[d] = "Carnaval";
      else if (isNationalHoliday(d)) holidays[d] = "Feriado";
    });
    const rows = positions
      .map((p) => {
        const cells: Record<string, MaintCell> = {};
        (days ?? [])
          .filter((d) => d.position_id === p.id && (d.date as string) >= start && (d.date as string) <= end)
          .forEach((d) => {
            cells[d.date as string] = {
              kind: d.kind as MaintKind,
              arrival: shortTime(d.arrival_time as string | null),
              departure: shortTime(d.departure_time as string | null),
              locked: !!d.locked,
            };
          });
        return { positionId: p.id, label: rowLabel(p), cells };
      })
      .filter((r) => Object.keys(r.cells).length > 0);
    const folgas = rows
      .map((r) => {
        const fixed = dates.filter((d) => r.cells[d]?.kind === "folga").map((d) => WEEKDAY_NAMES[weekdayIndex(d)]);
        const sunday = dates.filter((d) => r.cells[d]?.kind === "folga_domingo").map(() => "domingo");
        const parts = [...fixed, ...sunday];
        return parts.length > 0 ? { label: r.label, text: parts.join(", ") } : null;
      })
      .filter((x): x is { label: string; text: string } => !!x);
    return { start, end, dates, holidays, rows, folgas };
  });
}

// Avisos para o admin/gerente: mais de 6 dias seguidos de trabalho e semanas com número de folgas diferente de 2.
export function maintWarnings(weeks: MaintWeek[]): string[] {
  const out: string[] = [];
  const byRow = new Map<string, { label: string; days: { date: string; working: boolean }[] }>();
  const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  for (const w of weeks) {
    for (const r of w.rows) {
      const entry = byRow.get(r.positionId) ?? { label: r.label, days: [] };
      w.dates.forEach((d) => {
        if (r.cells[d]) entry.days.push({ date: d, working: r.cells[d].kind === "trabalho" });
      });
      byRow.set(r.positionId, entry);
      const offs = w.dates.filter((d) => r.cells[d] && r.cells[d].kind !== "trabalho").length;
      if (Object.keys(r.cells).length === 7 && offs !== 2) out.push(`${r.label} tem ${offs} folga(s) na semana de ${ddmm(w.start)} (o 5x2 pede 2).`);
    }
  }
  for (const { label, days } of byRow.values()) {
    for (const run of longRuns(days)) {
      out.push(`${label} trabalha ${run.length} dias seguidos (${ddmm(run.start)} a ${ddmm(run.end)}); o descanso semanal precisa vir antes do 7º dia.`);
    }
  }
  return out;
}
