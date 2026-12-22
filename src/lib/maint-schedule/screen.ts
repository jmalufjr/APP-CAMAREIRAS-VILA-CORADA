// Dados das telas da Escala dos funcionários de manutenção.
import { createClient } from "@/lib/supabase/server";
import { todayKey, tomorrowKey } from "@/lib/date";
import { displayWeeks } from "@/lib/maint-schedule/rules";
import { regenerateMaintSchedule } from "@/lib/maint-schedule/generate";
import { loadMaintDraft, loadMaintPublication } from "@/lib/maint-schedule/publication";
import { createAdminClient } from "@/lib/supabase/admin";

const complete = (weeks: { start: string; rows: unknown[] }[], positionsCount: number) =>
  positionsCount === 0 || displayWeeks(tomorrowKey()).every((p) => weeks.some((w) => w.start === p.start && w.rows.length > 0));

// Admin e gerente: a escala como está agora (rascunho). Calcula a semana que faltar (sem mexer nas edições).
export async function loadMaintScheduleForEditors() {
  const supabase = await createClient();
  let draft = await loadMaintDraft(supabase);
  if (!complete(draft.weeks, draft.positions.length)) {
    await regenerateMaintSchedule();
    draft = await loadMaintDraft(createAdminClient());
  }
  const pub = await loadMaintPublication(supabase);
  return { ...draft, pub, today: todayKey() };
}

// Funcionário de manutenção: a escala publicada.
export async function loadPublishedMaintSchedule() {
  const supabase = await createClient();
  let pub = await loadMaintPublication(supabase);
  const starts = displayWeeks(tomorrowKey()).map((p) => p.start);
  if (!pub || !starts.every((s) => pub!.weeks.some((w) => w.start === s && w.rows.length > 0))) {
    await regenerateMaintSchedule(); // calcula a semana que faltar e publica sozinha se não houver outra pendência
    pub = await loadMaintPublication(createAdminClient());
  }
  const set = new Set(starts);
  return { weeks: (pub?.weeks ?? []).filter((w) => set.has(w.start)), today: todayKey() };
}
