"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/actions/authz";
import { todayKey, yesterdayKey } from "@/lib/date";
import { regenerateWorkSchedule } from "@/lib/work-schedule/generate";
import { departureFor, groupForNewStaff, type DayKind } from "@/lib/work-schedule/rules";

const EDITORS = ["admin", "gerente_operacional"] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function refresh() {
  revalidatePath("/operacional/escala");
  revalidatePath("/escala");
  revalidatePath("/historico");
}

async function afterChange() {
  const r = await regenerateWorkSchedule();
  refresh();
  return r.error ? { error: `Salvo, mas a escala não foi recalculada: ${r.error}` } : { success: true as const };
}

const validDay = (n: number) => Number.isInteger(n) && n >= 0 && n <= 6;

// ------------------------------------------------------------------ camareiras
export async function saveScheduleStaff(input: { id?: string; name: string; offKept: number; offOther: number }) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  const name = input.name.trim().slice(0, 60);
  if (!name) return { error: "Informe o nome." };
  if (!validDay(input.offKept) || !validDay(input.offOther) || input.offKept === input.offOther) {
    return { error: "Escolha dois dias de folga diferentes." };
  }
  const admin = createAdminClient();
  const sundayFixed = input.offKept === 6 || input.offOther === 6;
  const { data: others } = await admin.from("work_staff").select("id, sunday_group, end_date").or(`end_date.is.null,end_date.gte.${todayKey()}`);
  const groups = (others ?? []).filter((o) => o.id !== input.id).map((o) => (o.sunday_group as "A" | "B" | null) ?? null);

  if (input.id) {
    if (!UUID.test(input.id)) return { error: "Camareira inválida." };
    const { data: current } = await admin.from("work_staff").select("sunday_group").eq("id", input.id).maybeSingle();
    if (!current) return { error: "Camareira não encontrada." };
    let group = (current.sunday_group as "A" | "B" | null) ?? null;
    if (sundayFixed) group = null;
    else if (!group) group = groupForNewStaff(groups, todayKey());
    const { error } = await admin
      .from("work_staff")
      .update({ name, off_kept: input.offKept, off_other: input.offOther, sunday_group: group })
      .eq("id", input.id);
    if (error) return { error: error.message };
  } else {
    const { data: last } = await admin.from("work_staff").select("position").order("position", { ascending: false }).limit(1);
    const { error } = await admin.from("work_staff").insert({
      name,
      off_kept: input.offKept,
      off_other: input.offOther,
      sunday_group: sundayFixed ? null : groupForNewStaff(groups, todayKey()),
      start_date: todayKey(),
      position: ((last?.[0]?.position as number | undefined) ?? 0) + 1,
    });
    if (error) return { error: error.message };
  }
  return afterChange();
}

// Tirar da escala: a camareira continua no histórico; sai da escala a partir de amanhã.
export async function removeScheduleStaff(id: string) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (!UUID.test(id)) return { error: "Camareira inválida." };
  const admin = createAdminClient();
  const { error } = await admin.from("work_staff").update({ end_date: todayKey() }).eq("id", id);
  if (error) return { error: error.message };
  // Se ela nunca chegou a trabalhar (cadastrada hoje), some de vez.
  await admin.from("work_staff").update({ end_date: yesterdayKey() }).eq("id", id).gt("start_date", yesterdayKey());
  return afterChange();
}

// ------------------------------------------------------------------ tipos de serviço
export async function saveServiceType(input: { id?: string; name: string; description: string; arrival: string }) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  const name = input.name.trim().slice(0, 60);
  if (!name) return { error: "Informe o nome do serviço." };
  if (!TIME.test(input.arrival)) return { error: "Horário de chegada inválido (use HH:MM)." };
  const description = input.description.trim().slice(0, 300) || null;
  const admin = createAdminClient();
  if (input.id) {
    if (!UUID.test(input.id)) return { error: "Serviço inválido." };
    const { error } = await admin.from("work_service_types").update({ name, description, arrival_time: input.arrival }).eq("id", input.id);
    if (error) return { error: error.message };
  } else {
    const { data: last } = await admin.from("work_service_types").select("position").order("position", { ascending: false }).limit(1);
    const { error } = await admin.from("work_service_types").insert({
      name,
      description,
      arrival_time: input.arrival,
      position: ((last?.[0]?.position as number | undefined) ?? 0) + 1,
    });
    if (error) return { error: error.message };
  }
  return afterChange();
}

// Excluir: o serviço sai das próximas escalas, mas continua no histórico.
export async function removeServiceType(id: string) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (!UUID.test(id)) return { error: "Serviço inválido." };
  const admin = createAdminClient();
  const { count } = await admin.from("work_service_types").select("id", { count: "exact", head: true }).eq("active", true);
  if ((count ?? 0) <= 1) return { error: "A escala precisa de pelo menos um tipo de serviço." };
  const { error } = await admin.from("work_service_types").update({ active: false }).eq("id", id);
  if (error) return { error: error.message };
  return afterChange();
}

// Muda a ordem de preferência (sobe ou desce uma posição).
export async function moveServiceType(id: string, direction: "up" | "down") {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  const admin = createAdminClient();
  const { data: list } = await admin.from("work_service_types").select("id, position").eq("active", true).order("position");
  const items = list ?? [];
  const i = items.findIndex((s) => s.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= items.length) return { success: true as const };
  const a = items[i];
  const b = items[j];
  const r1 = await admin.from("work_service_types").update({ position: b.position }).eq("id", a.id);
  const r2 = await admin.from("work_service_types").update({ position: a.position }).eq("id", b.id);
  if (r1.error || r2.error) return { error: (r1.error ?? r2.error)!.message };
  return afterChange();
}

// ------------------------------------------------------------------ edição da escala
// Serviço da semana de uma camareira (conta para o rodízio). Fica travado: as sincronizações parciais respeitam.
export async function setWeekService(weekId: string, staffId: string, serviceTypeId: string | null) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (!UUID.test(weekId) || !UUID.test(staffId) || (serviceTypeId && !UUID.test(serviceTypeId))) return { error: "Dados inválidos." };
  const admin = createAdminClient();
  const { data: week } = await admin.from("work_weeks").select("start_date, end_date, regime").eq("id", weekId).maybeSingle();
  if (!week || week.regime !== "5x2") return { error: "Só as semanas a partir de 16/12/2026 podem ser editadas." };
  if ((week.start_date as string) <= todayKey()) return { error: "Esta semana já começou: altere os dias, um a um." };
  const { error } = serviceTypeId
    ? await admin
        .from("work_week_assignments")
        .upsert({ week_id: weekId, staff_id: staffId, service_type_id: serviceTypeId, locked: true, updated_at: new Date().toISOString() }, { onConflict: "week_id,staff_id" })
    : await admin.from("work_week_assignments").update({ locked: false }).eq("week_id", weekId).eq("staff_id", staffId);
  if (error) return { error: error.message };
  return afterChange();
}

// Um dia de uma camareira: trabalho num serviço, ou folga. `null` devolve o dia ao cálculo automático.
export async function setScheduleDay(input: { date: string; staffId: string; kind: DayKind | null; serviceTypeId?: string | null }) {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  if (!DATE.test(input.date) || !UUID.test(input.staffId)) return { error: "Dados inválidos." };
  if (input.date < todayKey()) return { error: "O passado não pode ser alterado." };
  const admin = createAdminClient();
  const { data: row } = await admin.from("work_days").select("id").eq("date", input.date).eq("staff_id", input.staffId).maybeSingle();
  if (!row) return { error: "Dia não encontrado na escala." };

  if (input.kind === null) {
    const { error } = await admin.from("work_days").update({ locked: false }).eq("id", row.id);
    if (error) return { error: error.message };
    return afterChange();
  }
  if (!["trabalho", "folga_fixa", "folga_domingo"].includes(input.kind)) return { error: "Tipo de dia inválido." };
  const { data: assign } = await admin.from("work_days").select("week_id, work_weeks(regime)").eq("id", row.id).single();
  const regime = (assign?.work_weeks as unknown as { regime: string } | null)?.regime;
  let arrival: string | null = null;
  let departure: string | null = null;
  let serviceId: string | null = null;
  if (input.kind === "trabalho") {
    if (!input.serviceTypeId || !UUID.test(input.serviceTypeId)) return { error: "Escolha o serviço." };
    const { data: svc } = await admin.from("work_service_types").select("arrival_time").eq("id", input.serviceTypeId).maybeSingle();
    if (!svc) return { error: "Serviço não encontrado." };
    serviceId = input.serviceTypeId;
    if (regime === "antigo") {
      // Regra antiga (até 15/12/2026): horário antigo daquele serviço na semana (ex.: Ajuda geral 8:00–16:20).
      const { data: old } = await admin
        .from("work_week_assignments")
        .select("arrival_time, departure_time")
        .eq("week_id", assign!.week_id)
        .eq("service_type_id", serviceId)
        .not("arrival_time", "is", null)
        .limit(1)
        .maybeSingle();
      arrival = old ? (old.arrival_time as string).slice(0, 5) : null;
      departure = old ? (old.departure_time as string).slice(0, 5) : null;
    } else {
      arrival = (svc.arrival_time as string).slice(0, 5);
      departure = departureFor(arrival, input.date);
    }
  }
  const { data: home } = await admin
    .from("work_week_assignments")
    .select("service_type_id")
    .eq("week_id", assign!.week_id)
    .eq("staff_id", input.staffId)
    .maybeSingle();
  const { error } = await admin
    .from("work_days")
    .update({
      kind: input.kind,
      service_type_id: serviceId,
      substitute: input.kind === "trabalho" && home?.service_type_id !== serviceId,
      arrival_time: arrival,
      departure_time: departure,
      locked: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  if (error) return { error: error.message };
  return afterChange();
}

// Recalcula agora (mesma coisa que a sincronização parcial faz com a escala).
export async function recalculateSchedule() {
  const denied = await requireRole([...EDITORS]);
  if (denied) return denied;
  return afterChange();
}
