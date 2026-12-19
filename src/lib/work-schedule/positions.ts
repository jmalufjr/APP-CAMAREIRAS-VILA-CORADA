// Posições da Escala de Trabalho ("camareira da segunda" ... "camareira do sábado") ligadas aos usuários camareira.
// Usado pelas ações da tela Usuários (não é Server Action: recebe o client do banco).
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, mondayOf, slotRule, type SundayGroup } from "@/lib/work-schedule/rules";
import { todayKey, yesterdayKey } from "@/lib/date";
import { EXCLUDED_CAMAREIRA_NAME } from "@/lib/commission-math";

export type OpenSlotRow = {
  id: string;
  profileId: string | null;
  name: string;
  day: number;
  rank: number;
  startDate: string;
};

// A conta de teste "admin-camareira" nunca entra na escala.
export function isScheduleExcluded(name: string): boolean {
  return name.trim().toLowerCase() === EXCLUDED_CAMAREIRA_NAME;
}

// Posições ocupadas (camareiras na escala sem data de saída).
export async function loadOpenSlots(supabase: SupabaseClient): Promise<OpenSlotRow[]> {
  const { data } = await supabase
    .from("work_staff")
    .select("id, profile_id, name, slot_day, slot_rank, start_date")
    .is("end_date", null)
    .not("slot_day", "is", null);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    profileId: (r.profile_id as string | null) ?? null,
    name: r.name as string,
    day: r.slot_day as number,
    rank: r.slot_rank as number,
    startDate: r.start_date as string,
  }));
}

function staffFields(day: number, rank: number) {
  const rule = slotRule(day);
  return {
    slot_day: day,
    slot_rank: rank,
    off_kept: rule.offKept,
    off_other: rule.offOther,
    sunday_group: rule.sundayGroup as SundayGroup,
    position: day * 2 + rank,
  };
}

// Tira a camareira da escala: trabalha hoje e sai a partir de amanhã (se ainda não começou, some de vez).
// Se ela era a 1ª do dia e existe a 2ª daquele dia, a 2ª passa a ser a 1ª.
export async function closeSlot(supabase: SupabaseClient, row: OpenSlotRow): Promise<string | null> {
  const end = row.startDate > todayKey() ? addDays(row.startDate, -1) : row.startDate > yesterdayKey() ? yesterdayKey() : todayKey();
  const { error } = await supabase.from("work_staff").update({ end_date: end }).eq("id", row.id);
  if (error) return error.message;
  if (row.rank === 1) {
    const { error: e2 } = await supabase
      .from("work_staff")
      .update({ slot_rank: 1, position: row.day * 2 + 1 })
      .is("end_date", null)
      .eq("slot_day", row.day)
      .eq("slot_rank", 2);
    if (e2) return e2.message;
  }
  return null;
}

// Coloca a camareira (usuário) numa posição a partir de `start`.
export async function openSlot(
  supabase: SupabaseClient,
  input: { profileId: string; name: string; day: number; rank: number; start: string }
): Promise<string | null> {
  const { error } = await supabase.from("work_staff").insert({
    name: input.name,
    profile_id: input.profileId,
    start_date: input.start,
    ...staffFields(input.day, input.rank),
  });
  return error?.message ?? null;
}

// Muda a posição de quem já está na escala: vale a partir da segunda-feira seguinte (se ela ainda não começou, muda já).
export async function moveSlot(supabase: SupabaseClient, row: OpenSlotRow, day: number, rank: number, name: string): Promise<string | null> {
  const nextMonday = addDays(mondayOf(todayKey()), 7);
  if (row.startDate >= nextMonday || row.startDate > todayKey()) {
    const { error } = await supabase.from("work_staff").update(staffFields(day, rank)).eq("id", row.id);
    return error?.message ?? null;
  }
  const { error } = await supabase.from("work_staff").update({ end_date: addDays(nextMonday, -1) }).eq("id", row.id);
  if (error) return error.message;
  if (row.rank === 1) {
    await supabase
      .from("work_staff")
      .update({ slot_rank: 1, position: row.day * 2 + 1 })
      .is("end_date", null)
      .eq("slot_day", row.day)
      .eq("slot_rank", 2);
  }
  return openSlot(supabase, { profileId: row.profileId!, name, day, rank, start: nextMonday });
}
