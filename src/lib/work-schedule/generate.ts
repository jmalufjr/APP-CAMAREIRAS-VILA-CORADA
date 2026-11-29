// Gera e grava a Escala de Trabalho (regime 5x2, a partir de 16/12/2026) até o fim da 4ª semana exibida.
// Nunca muda o passado (dias anteriores a hoje). Respeita as edições travadas pelo admin/gerente (locked), a não ser
// com `force` (Sincronização Total), que devolve ao cálculo automático tudo de hoje em diante.
import { createAdminClient } from "@/lib/supabase/admin";
import { todayKey, tomorrowKey } from "@/lib/date";
import {
  NEW_REGIME_START,
  addDays,
  allocateDay,
  assignWeekHomes,
  datesBetween,
  departureFor,
  isActiveOn,
  mondayOf,
  periodOf,
  periodsBetween,
  shortTime,
  weekOffs,
  type DayKind,
  type Period,
  type StaffRule,
} from "@/lib/work-schedule/rules";

export const DISPLAY_WEEKS = 4;

type Admin = ReturnType<typeof createAdminClient>;

export type WeekRow = { id: string; start_date: string; end_date: string; regime: "antigo" | "5x2" };

// Semanas exibidas: as 4 a partir da que contém amanhã (semanas antigas cadastradas + semanas 5x2 calculadas).
export function displayPeriods(legacy: WeekRow[], tomorrow: string): (Period & { regime: "antigo" | "5x2" })[] {
  const out: (Period & { regime: "antigo" | "5x2" })[] = [];
  const legacySorted = legacy.filter((w) => w.regime === "antigo").sort((a, b) => a.start_date.localeCompare(b.start_date));
  for (const w of legacySorted) {
    if (w.end_date >= tomorrow && out.length < DISPLAY_WEEKS) out.push({ start: w.start_date, end: w.end_date, regime: "antigo" });
  }
  let p = periodOf(tomorrow < NEW_REGIME_START ? NEW_REGIME_START : tomorrow);
  while (out.length < DISPLAY_WEEKS) {
    out.push({ ...p, regime: "5x2" });
    p = periodOf(addDays(p.end, 1));
  }
  return out;
}

function toStaffRule(r: {
  id: string;
  name: string;
  off_kept: number;
  off_other: number;
  sunday_group: string | null;
  start_date: string;
  end_date: string | null;
}): StaffRule {
  return {
    id: r.id,
    name: r.name,
    offKept: r.off_kept,
    offOther: r.off_other,
    sundayGroup: (r.sunday_group as "A" | "B" | null) ?? null,
    startDate: r.start_date,
    endDate: r.end_date,
  };
}

async function upsertInBatches(supabase: Admin, table: string, rows: Record<string, unknown>[], onConflict: string) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from(table).upsert(rows.slice(i, i + 200), { onConflict });
    if (error) return error.message;
  }
  return null;
}

export async function regenerateWorkSchedule(options?: { force?: boolean }): Promise<{ error?: string; days?: number }> {
  const force = options?.force ?? false;
  const supabase = createAdminClient();
  const today = todayKey();
  const tomorrow = tomorrowKey();

  const [{ data: svcRows, error: e1 }, { data: staffRows, error: e2 }, { data: weekRows, error: e3 }, { data: assignRows, error: e4 }] =
    await Promise.all([
      supabase.from("work_service_types").select("id, position, arrival_time").eq("active", true).order("position"),
      supabase.from("work_staff").select("id, name, off_kept, off_other, sunday_group, start_date, end_date, position").order("position").order("name"),
      supabase.from("work_weeks").select("id, start_date, end_date, regime").order("start_date"),
      supabase.from("work_week_assignments").select("week_id, staff_id, service_type_id, locked"),
    ]);
  const loadError = e1 ?? e2 ?? e3 ?? e4;
  if (loadError) return { error: loadError.message };

  const services = (svcRows ?? []).map((s) => s.id as string);
  if (services.length === 0) return { days: 0 };
  const arrivalOf = new Map((svcRows ?? []).map((s) => [s.id as string, shortTime(s.arrival_time as string)]));
  const allStaff = (staffRows ?? []).map(toStaffRule);
  const weeks = (weekRows ?? []) as WeekRow[];

  const shown = displayPeriods(weeks, tomorrow);
  const horizonEnd = shown[shown.length - 1].end;
  const periods = periodsBetween(NEW_REGIME_START, horizonEnd);

  // Histórico do rodízio: semanas antigas (já cadastradas) em ordem.
  const history = new Map<string, string[]>();
  const assignByWeek = new Map<string, { staff_id: string; service_type_id: string; locked: boolean }[]>();
  (assignRows ?? []).forEach((a) => {
    const list = assignByWeek.get(a.week_id as string) ?? [];
    list.push({ staff_id: a.staff_id as string, service_type_id: a.service_type_id as string, locked: !!a.locked });
    assignByWeek.set(a.week_id as string, list);
  });
  for (const w of weeks.filter((x) => x.regime === "antigo")) {
    for (const a of assignByWeek.get(w.id) ?? []) history.set(a.staff_id, [...(history.get(a.staff_id) ?? []), a.service_type_id]);
  }

  // 1) Semanas 5x2: cria as que faltam e decide o serviço de cada camareira na semana.
  const weekIdByStart = new Map(weeks.map((w) => [w.start_date, w.id]));
  const homesByPeriod: Map<string, string>[] = [];
  const assignmentUpserts: Record<string, unknown>[] = [];
  for (const p of periods) {
    let weekId = weekIdByStart.get(p.start);
    if (!weekId && p.end >= today) {
      const { data: created, error } = await supabase
        .from("work_weeks")
        .upsert({ start_date: p.start, end_date: p.end, regime: "5x2" }, { onConflict: "start_date" })
        .select("id")
        .single();
      if (error) return { error: error.message };
      weekId = created.id as string;
      weekIdByStart.set(p.start, weekId);
    }
    const staffIds = allStaff.filter((s) => s.startDate <= p.end && (!s.endDate || s.endDate >= p.start)).map((s) => s.id);
    const existing = weekId ? assignByWeek.get(weekId) ?? [] : [];
    const started = p.start <= today;
    // Semana já começada (ou passada): o serviço da semana não muda; só completa quem estiver faltando.
    const locked = new Map<string, string>();
    existing.forEach((a) => {
      if (started || (a.locked && !force)) locked.set(a.staff_id, a.service_type_id);
    });
    const homes = assignWeekHomes({ staffIds, services, history, locked });
    homesByPeriod.push(homes);
    for (const id of staffIds) history.set(id, [...(history.get(id) ?? []), homes.get(id)!]);

    if (weekId && p.end >= today) {
      for (const id of staffIds) {
        const prev = existing.find((a) => a.staff_id === id);
        if (prev && (started || (prev.locked && !force)) && prev.service_type_id === homes.get(id)) continue;
        assignmentUpserts.push({ week_id: weekId, staff_id: id, service_type_id: homes.get(id), locked: false, updated_at: new Date().toISOString() });
      }
      if (!started) {
        const gone = existing.filter((a) => !staffIds.includes(a.staff_id)).map((a) => a.staff_id);
        if (gone.length > 0) await supabase.from("work_week_assignments").delete().eq("week_id", weekId).in("staff_id", gone);
      }
    }
  }
  const aErr = await upsertInBatches(supabase, "work_week_assignments", assignmentUpserts, "week_id,staff_id");
  if (aErr) return { error: aErr };

  // 2) Dia a dia, de hoje até o fim do horizonte.
  const firstDay = today > NEW_REGIME_START ? today : NEW_REGIME_START;
  const monthStart = `${firstDay.slice(0, 7)}-01`;
  const { data: dayRows, error: e5 } = await supabase
    .from("work_days")
    .select("date, staff_id, kind, service_type_id, substitute, locked")
    .gte("date", monthStart)
    .lte("date", horizonEnd);
  if (e5) return { error: e5.message };
  const existingDay = new Map((dayRows ?? []).map((r) => [`${r.date}|${r.staff_id}`, r]));

  // Substituições no mês (desempate): as já gravadas antes de hoje contam.
  const subsByMonth = new Map<string, Map<string, number>>();
  const bumpSub = (date: string, staffId: string) => {
    const m = subsByMonth.get(date.slice(0, 7)) ?? new Map<string, number>();
    m.set(staffId, (m.get(staffId) ?? 0) + 1);
    subsByMonth.set(date.slice(0, 7), m);
  };
  (dayRows ?? []).forEach((r) => {
    if ((r.date as string) < firstDay && r.substitute) bumpSub(r.date as string, r.staff_id as string);
  });

  const dayUpserts: Record<string, unknown>[] = [];
  const toDelete: { date: string; staffId: string }[] = [];
  periods.forEach((p, idx) => {
    if (p.end < firstDay) return;
    const weekId = weekIdByStart.get(p.start)!;
    const homes = homesByPeriod[idx];
    const prevHome = new Map([...(homesByPeriod[idx - 1] ?? new Map()).entries()]);
    const nextHome = new Map([...(homesByPeriod[idx + 1] ?? new Map()).entries()]);
    const staffInWeek = allStaff.filter((s) => s.startDate <= p.end && (!s.endDate || s.endDate >= p.start));
    const offs = weekOffs(staffInWeek, mondayOf(p.start));

    for (const date of datesBetween(p.start, p.end)) {
      if (date < firstDay) continue;
      const kinds = new Map<string, DayKind>();
      const lockedService = new Map<string, string>();
      const fixedRow = new Set<string>();
      for (const s of allStaff) {
        const key = `${date}|${s.id}`;
        if (!isActiveOn(s, date) || !staffInWeek.includes(s)) {
          if (existingDay.has(key)) toDelete.push({ date, staffId: s.id });
          continue;
        }
        const row = existingDay.get(key);
        if (row?.locked && !force) {
          fixedRow.add(s.id);
          kinds.set(s.id, row.kind as DayKind);
          if (row.kind === "trabalho" && row.service_type_id) lockedService.set(s.id, row.service_type_id as string);
          if (row.substitute) bumpSub(date, s.id);
          continue;
        }
        kinds.set(s.id, offs.get(s.id)?.get(date) ?? "trabalho");
      }
      const present = staffInWeek.filter((s) => kinds.get(s.id) === "trabalho").map((s) => s.id);
      const allocation = allocateDay({
        present,
        homes,
        services,
        locked: lockedService,
        prevHome,
        nextHome,
        subsCount: subsByMonth.get(date.slice(0, 7)),
      });
      for (const [staffId, kind] of kinds) {
        if (fixedRow.has(staffId)) continue;
        const a = kind === "trabalho" ? allocation.get(staffId) : undefined;
        const arrival = a ? arrivalOf.get(a.serviceId) ?? null : null;
        if (a?.substitute) bumpSub(date, staffId);
        dayUpserts.push({
          date,
          staff_id: staffId,
          week_id: weekId,
          kind,
          service_type_id: a?.serviceId ?? null,
          substitute: a?.substitute ?? false,
          arrival_time: arrival,
          departure_time: arrival ? departureFor(arrival, date) : null,
          locked: false,
          updated_at: new Date().toISOString(),
        });
      }
    }
  });

  for (const d of toDelete) await supabase.from("work_days").delete().eq("date", d.date).eq("staff_id", d.staffId);
  const dErr = await upsertInBatches(supabase, "work_days", dayUpserts, "date,staff_id");
  if (dErr) return { error: dErr };
  return { days: dayUpserts.length };
}
