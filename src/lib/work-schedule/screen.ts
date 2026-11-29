// Dados das telas da Escala de Trabalho: as 4 semanas a partir da que contém amanhã.
import { createClient } from "@/lib/supabase/server";
import { todayKey, tomorrowKey } from "@/lib/date";
import { displayPeriods, regenerateWorkSchedule, type WeekRow } from "@/lib/work-schedule/generate";
import { loadScheduleBase, loadScheduleWeeks } from "@/lib/work-schedule/view";

export async function loadDisplayedSchedule() {
  const supabase = await createClient();
  const today = todayKey();
  const tomorrow = tomorrowKey();
  const base = await loadScheduleBase(supabase);

  const load = async () => {
    const { data: weekRows } = await supabase.from("work_weeks").select("id, start_date, end_date, regime").order("start_date");
    const shown = displayPeriods((weekRows ?? []) as WeekRow[], tomorrow);
    const weeks = await loadScheduleWeeks(supabase, shown[0].start, shown[shown.length - 1].end, base.staff);
    return { shown, weeks };
  };
  let { shown, weeks } = await load();
  // Semana ainda não calculada (ex.: virou a semana antes do cálculo diário): calcula agora, sem mexer nas edições.
  const missing = shown.some((p) => !weeks.find((w) => w.start === p.start && w.rows.length > 0));
  if (missing && base.services.some((s) => s.active)) {
    await regenerateWorkSchedule();
    ({ shown, weeks } = await load());
  }
  return { ...base, weeks, today };
}
