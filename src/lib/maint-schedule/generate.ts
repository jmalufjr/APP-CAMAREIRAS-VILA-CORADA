// Grava a Escala dos funcionários de manutenção das semanas exibidas (a que contém amanhã e as 3 seguintes).
// Nunca muda o passado (só preenche dia passado que ainda não existe). Dia editado à mão (locked) só é recalculado com
// `force` (atualização total).
import { createAdminClient } from "@/lib/supabase/admin";
import { todayKey, tomorrowKey } from "@/lib/date";
import { autoPublishNewMaintWeeks } from "@/lib/maint-schedule/publication";
import { loadMaintPositions } from "@/lib/maint-schedule/view";
import { MAINT_ARRIVAL, displayWeeks, expectedDays, maintDeparture, type MaintKind, type MaintPosition } from "@/lib/maint-schedule/rules";

export async function regenerateMaintSchedule(options?: { force?: boolean }): Promise<{ error?: string; days?: number }> {
  try {
    const admin = createAdminClient();
    const positions: MaintPosition[] = await loadMaintPositions(admin);
    const weeks = displayWeeks(tomorrowKey());
    const from = weeks[0].start;
    const to = weeks[weeks.length - 1].end;
    const today = todayKey();
    const expected = expectedDays(positions, from, to);
    const { data: existing, error: readErr } = await admin
      .from("maint_days")
      .select("position_id, date, kind, locked")
      .gte("date", from)
      .lte("date", to);
    if (readErr) return { error: readErr.message };
    const known = new Map((existing ?? []).map((r) => [`${r.position_id}|${r.date}`, r as { kind: MaintKind; locked: boolean }]));

    const rows: { position_id: string; date: string; kind: MaintKind; arrival_time: string | null; departure_time: string | null; locked: boolean; updated_at: string }[] = [];
    const now = new Date().toISOString();
    for (const p of positions) {
      for (const [date, kind] of expected.get(p.id)!) {
        const cur = known.get(`${p.id}|${date}`);
        if (date < today && cur) continue; // passado: nunca muda
        if (cur?.locked && !options?.force) continue; // edição à mão preservada
        if (cur && !cur.locked && cur.kind === kind) continue; // já está certo
        rows.push({
          position_id: p.id,
          date,
          kind,
          arrival_time: kind === "trabalho" ? MAINT_ARRIVAL : null,
          departure_time: kind === "trabalho" ? maintDeparture(date) : null,
          locked: false,
          updated_at: now,
        });
      }
    }
    if (rows.length > 0) {
      const { error } = await admin.from("maint_days").upsert(rows, { onConflict: "position_id,date" });
      if (error) return { error: error.message };
    }
    await autoPublishNewMaintWeeks();
    return { days: rows.length };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
