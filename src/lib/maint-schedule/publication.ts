// Escala publicada: o que os funcionários de manutenção veem. Mudanças nas posições, nos usuários e as edições à mão só
// aparecem para eles quando o admin/gerente aperta "Atualizar escala para os funcionários de manutenção". A semana nova
// (a 4ª à frente) é publicada sozinha quando não há outra mudança pendente.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayKey, tomorrowKey } from "@/lib/date";
import { displayWeeks } from "@/lib/maint-schedule/rules";
import { loadMaintPositions, loadMaintWeeks, type MaintWeek } from "@/lib/maint-schedule/view";

export type MaintPublication = { weeks: MaintWeek[]; publishedAt: string };

export async function loadMaintDraft(supabase: SupabaseClient) {
  const positions = await loadMaintPositions(supabase);
  const weeks = await loadMaintWeeks(supabase, displayWeeks(tomorrowKey()), positions);
  return { positions, weeks };
}

export async function loadMaintPublication(supabase: SupabaseClient): Promise<MaintPublication | null> {
  const { data } = await supabase.from("maint_schedule_publication").select("weeks, published_at").eq("id", 1).maybeSingle();
  if (!data) return null;
  return { weeks: data.weeks as MaintWeek[], publishedAt: data.published_at as string };
}

function forStaff(weeks: MaintWeek[]): MaintWeek[] {
  return weeks.map((w) => ({
    ...w,
    rows: w.rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).map(([d, c]) => [d, { ...c, locked: false }])) })),
  }));
}

// Assinatura do que o funcionário enxerga, de hoje em diante, nas semanas indicadas.
function signature(weeks: MaintWeek[], starts: Set<string>, today: string): string {
  return JSON.stringify(
    weeks
      .filter((w) => starts.has(w.start))
      .map((w) => ({
        start: w.start,
        rows: w.rows
          .map((r) => ({
            id: r.positionId,
            label: r.label,
            cells: Object.entries(r.cells)
              .filter(([d]) => d >= today)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([d, c]) => [d, c.kind, c.arrival, c.departure].join("|")),
          }))
          .filter((r) => r.cells.length > 0)
          .sort((a, b) => a.id.localeCompare(b.id)),
      }))
      .sort((a, b) => a.start.localeCompare(b.start))
  );
}

export function hasPendingMaintChanges(draft: { weeks: MaintWeek[] }, pub: MaintPublication | null): boolean {
  if (!pub) return false;
  const today = todayKey();
  const common = new Set(draft.weeks.map((w) => w.start).filter((s) => pub.weeks.some((p) => p.start === s)));
  return signature(draft.weeks, common, today) !== signature(pub.weeks, common, today);
}

export async function publishMaintSchedule(publishedBy: string | null): Promise<string | null> {
  const admin = createAdminClient();
  const draft = await loadMaintDraft(admin);
  const { error } = await admin.from("maint_schedule_publication").upsert({
    id: 1,
    weeks: forStaff(draft.weeks),
    published_at: new Date().toISOString(),
    published_by: publishedBy,
  });
  return error?.message ?? null;
}

// Semana nova sem outra mudança pendente (ou nada publicado ainda): publica sozinho.
export async function autoPublishNewMaintWeeks(): Promise<void> {
  const admin = createAdminClient();
  const [draft, pub] = await Promise.all([loadMaintDraft(admin), loadMaintPublication(admin)]);
  if (!pub) {
    await publishMaintSchedule(null);
    return;
  }
  const newWeek = draft.weeks.some((w) => w.rows.length > 0 && !pub.weeks.some((p) => p.start === w.start && p.rows.length > 0));
  if (newWeek && !hasPendingMaintChanges(draft, pub)) await publishMaintSchedule(null);
}
