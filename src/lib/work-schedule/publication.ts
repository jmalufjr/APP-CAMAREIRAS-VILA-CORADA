// Escala publicada: o que as camareiras veem. Mudanças no cadastro, nos tipos de serviço e as edições à mão só
// aparecem para elas quando o admin/gerente aperta "Atualizar escala para as camareiras". A semana nova que o sistema
// cria sozinho (a 4ª semana à frente) é publicada automaticamente quando não há outra mudança pendente.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayKey, tomorrowKey } from "@/lib/date";
import { displayPeriods, type WeekRow } from "@/lib/work-schedule/generate";
import { loadScheduleBase, loadScheduleWeeks, type ScheduleService, type ScheduleWeek } from "@/lib/work-schedule/view";

export type Publication = { weeks: ScheduleWeek[]; services: ScheduleService[]; publishedAt: string };

// A escala como está agora (a que o admin/gerente vê), para as semanas exibidas.
export async function loadDraft(supabase: SupabaseClient) {
  const base = await loadScheduleBase(supabase);
  const { data: weekRows } = await supabase.from("work_weeks").select("id, start_date, end_date, regime").order("start_date");
  const shown = displayPeriods((weekRows ?? []) as WeekRow[], tomorrowKey());
  const weeks = await loadScheduleWeeks(supabase, shown[0].start, shown[shown.length - 1].end, base.staff);
  return { ...base, shown, weeks };
}

export async function loadPublication(supabase: SupabaseClient): Promise<Publication | null> {
  const { data } = await supabase.from("work_schedule_publication").select("weeks, services, published_at").eq("id", 1).maybeSingle();
  if (!data) return null;
  return { weeks: data.weeks as ScheduleWeek[], services: data.services as ScheduleService[], publishedAt: data.published_at as string };
}

// O que as camareiras veem não mostra as marcas de edição à mão.
function forStaff(weeks: ScheduleWeek[]): ScheduleWeek[] {
  return weeks.map((w) => ({
    ...w,
    rows: w.rows.map((r) => ({
      ...r,
      weekService: r.weekService ? { ...r.weekService, locked: false } : null,
      cells: Object.fromEntries(Object.entries(r.cells).map(([d, c]) => [d, { ...c, locked: false }])),
    })),
  }));
}

// Assinatura do que a camareira enxerga, de hoje em diante, nas semanas indicadas.
function signature(weeks: ScheduleWeek[], services: ScheduleService[], starts: Set<string>, today: string): string {
  const svc = services
    .filter((s) => s.active)
    .map((s) => [s.id, s.position, s.name, s.description, s.arrival].join("|"))
    .sort();
  const rows = weeks
    .filter((w) => starts.has(w.start))
    .map((w) => ({
      start: w.start,
      rows: w.rows
        .map((r) => ({
          id: r.staffId,
          name: r.name,
          svc: w.start > today ? r.weekService?.serviceId ?? null : null,
          cells: Object.entries(r.cells)
            .filter(([d]) => d >= today)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([d, c]) => [d, c.kind, c.serviceId, c.arrival, c.departure].join("|")),
        }))
        .filter((r) => r.cells.length > 0)
        .sort((a, b) => a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => a.start.localeCompare(b.start));
  return JSON.stringify({ svc, rows });
}

// Há mudança que as camareiras ainda não veem? (Compara só as semanas presentes nas duas, de hoje em diante.)
export function hasPendingChanges(draft: { weeks: ScheduleWeek[]; services: ScheduleService[] }, pub: Publication | null): boolean {
  if (!pub) return false;
  const today = todayKey();
  const common = new Set(draft.weeks.map((w) => w.start).filter((s) => pub.weeks.some((p) => p.start === s)));
  return signature(draft.weeks, draft.services, common, today) !== signature(pub.weeks, pub.services, common, today);
}

export async function publishSchedule(publishedBy: string | null): Promise<string | null> {
  const admin = createAdminClient();
  const draft = await loadDraft(admin);
  const { error } = await admin.from("work_schedule_publication").upsert({
    id: 1,
    weeks: forStaff(draft.weeks),
    services: draft.services,
    published_at: new Date().toISOString(),
    published_by: publishedBy,
  });
  return error?.message ?? null;
}

// Primeira vez: publica a escala que já está gravada (antes de qualquer recálculo), para as camareiras não perderem a
// escala que já viam.
export async function ensurePublication(): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin.from("work_schedule_publication").select("id").eq("id", 1).maybeSingle();
  if (!data) await publishSchedule(null);
}

// Semana nova sem outra mudança pendente: publica sozinho.
export async function autoPublishNewWeeks(): Promise<void> {
  const admin = createAdminClient();
  const [draft, pub] = await Promise.all([loadDraft(admin), loadPublication(admin)]);
  if (!pub) {
    await publishSchedule(null);
    return;
  }
  const newWeek = draft.weeks.some((w) => w.rows.length > 0 && !pub.weeks.some((p) => p.start === w.start));
  if (newWeek && !hasPendingChanges(draft, pub)) await publishSchedule(null);
}
