"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/actions/authz";
import { todayKey } from "@/lib/date";
import { addDays, weekdayIndex } from "@/lib/work-schedule/rules";
import { regenerateMaintSchedule } from "@/lib/maint-schedule/generate";
import { publishMaintSchedule } from "@/lib/maint-schedule/publication";
import { MAINT_ARRIVAL, maintDeparture, maintEditProblem, positionProblem, type MaintKind } from "@/lib/maint-schedule/rules";

const EDITORS = ["admin", "gerente_operacional"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function refresh() {
  revalidatePath("/operacional/escala-manutencao");
  revalidatePath("/manutencao/escala");
}

async function afterChange(force = false) {
  const r = await regenerateMaintSchedule({ force });
  refresh();
  return r.error ? { error: `Salvo, mas a escala não foi recalculada: ${r.error}` } : { success: true as const };
}

// ------------------------------------------------------------------ posições
export async function saveMaintPosition(input: { id?: string; offA: number; offB: number; offKept: number; sundayOrdinal: number }) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (input.id && !UUID.test(input.id)) return { error: "Posição inválida." };
  const admin = createAdminClient();
  const { data: all } = await admin.from("maint_positions").select("id, number, sunday_ordinal");
  const others = (all ?? []).filter((p) => p.id !== input.id).map((p) => ({ sundayOrdinal: p.sunday_ordinal as number }));
  const problem = positionProblem(input, others);
  if (problem) return { error: problem };
  const values = { off_a: input.offA, off_b: input.offB, off_kept: input.offKept, sunday_ordinal: input.sundayOrdinal };
  if (input.id) {
    const { error } = await admin.from("maint_positions").update(values).eq("id", input.id);
    if (error) return { error: error.message };
  } else {
    const used = new Set((all ?? []).map((p) => p.number as number));
    let number = 1;
    while (used.has(number)) number++;
    const { error } = await admin.from("maint_positions").insert({ ...values, number });
    if (error) return { error: error.message };
  }
  return afterChange();
}

// Excluir uma posição: só quando está vaga (sem usuário). Os dias dela saem da escala.
export async function removeMaintPosition(id: string) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (!UUID.test(id)) return { error: "Posição inválida." };
  const admin = createAdminClient();
  const { data: pos } = await admin.from("maint_positions").select("profile_id").eq("id", id).maybeSingle();
  if (!pos) return { error: "Posição não encontrada." };
  if (pos.profile_id) return { error: "Esta posição tem um funcionário. Troque ou tire a posição dele na tela Usuários antes de excluir." };
  const { error } = await admin.from("maint_positions").delete().eq("id", id);
  if (error) return { error: error.message };
  return afterChange();
}

// ------------------------------------------------------------------ edição da escala
// Um dia de um funcionário: trabalho ou folga. `null` devolve o dia ao cálculo automático.
export async function setMaintDay(input: { date: string; positionId: string; kind: "trabalho" | "folga" | null }) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (!DATE.test(input.date) || !UUID.test(input.positionId)) return { error: "Dados inválidos." };
  if (input.date < todayKey()) return { error: "O passado não pode ser alterado." };
  const admin = createAdminClient();
  const { data: row } = await admin.from("maint_days").select("kind").eq("date", input.date).eq("position_id", input.positionId).maybeSingle();
  if (!row) return { error: "Dia não encontrado na escala." };

  if (input.kind === null) {
    const { error } = await admin.from("maint_days").update({ locked: false }).eq("date", input.date).eq("position_id", input.positionId);
    if (error) return { error: error.message };
    return afterChange();
  }
  if (input.kind !== "trabalho" && input.kind !== "folga") return { error: "Tipo de dia inválido." };
  const kind: MaintKind = input.kind === "folga" && weekdayIndex(input.date) === 6 ? "folga_domingo" : input.kind;

  // A edição à mão não pode quebrar a lei: 2 folgas na semana, no máximo 6 dias seguidos e domingo de folga a cada 7 semanas.
  const { data: around } = await admin
    .from("maint_days")
    .select("date, kind")
    .eq("position_id", input.positionId)
    .gte("date", addDays(input.date, -56))
    .lte("date", addDays(input.date, 56));
  const days = new Map((around ?? []).map((d) => [d.date as string, d.kind as MaintKind]));
  days.set(input.date, kind);
  const problem = maintEditProblem(days, input.date);
  if (problem) return { error: problem };

  const { error } = await admin
    .from("maint_days")
    .update({
      kind,
      arrival_time: kind === "trabalho" ? MAINT_ARRIVAL : null,
      departure_time: kind === "trabalho" ? maintDeparture(input.date) : null,
      locked: true,
      updated_at: new Date().toISOString(),
    })
    .eq("date", input.date)
    .eq("position_id", input.positionId);
  if (error) return { error: error.message };
  return afterChange();
}

// Atualiza a escala agora. Parcial (force = false): preserva as edições à mão. Total (force = true): desfaz as edições
// de hoje em diante e recalcula tudo pela regra.
export async function recalculateMaintSchedule(force: boolean) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  return afterChange(!!force);
}

// Publica para os funcionários de manutenção a escala como está agora.
export async function publishMaintScheduleForStaff() {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const err = await publishMaintSchedule(auth.user?.id ?? null);
  refresh();
  return err ? { error: err } : { success: true as const };
}
