"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import type { UserRole } from "@/lib/types";
import { requireRole } from "@/lib/actions/authz";
import { todayKey } from "@/lib/date";
import { availableSlots, parseSlot, slotLabel } from "@/lib/work-schedule/rules";
import { closeSlot, isScheduleExcluded, loadOpenSlots, moveSlot, openSlot } from "@/lib/work-schedule/positions";
import { regenerateWorkSchedule } from "@/lib/work-schedule/generate";

type Admin = ReturnType<typeof createAdminClient>;

// Confere se a posição escolhida está disponível para esta camareira.
async function checkSlot(admin: Admin, slotValue: string, profileId: string | null) {
  const slot = parseSlot(slotValue);
  if (!slot) return { error: "Escolha a posição da camareira na escala (camareira da segunda, da terça...)." };
  const open = await loadOpenSlots(admin);
  const own = open.find((o) => profileId && o.profileId === profileId) ?? null;
  const occupied = open.filter((o) => !profileId || o.profileId !== profileId);
  const ok = availableSlots(occupied, own).some((o) => o.day === slot.day && o.rank === slot.rank);
  if (!ok) return { error: `A posição "${slotLabel(slot.day, slot.rank)}" não está disponível.` };
  return { slot, own };
}

async function afterScheduleChange() {
  await regenerateWorkSchedule();
  revalidatePath("/operacional/escala");
  revalidatePath("/escala");
}

// Tira da escala (desativada ou excluída): trabalha hoje e sai a partir de amanhã.
async function leaveSchedule(admin: Admin, profileId: string) {
  const open = (await loadOpenSlots(admin)).filter((o) => o.profileId === profileId);
  for (const row of open) {
    const err = await closeSlot(admin, row);
    if (err) return err;
  }
  return null;
}

function slugify(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/(^\.|\.$)/g, "");
}

export async function createUser(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const email = String(formData.get("email") ?? "").trim() || null;
  const password = String(formData.get("password") ?? "").trim();
  const role = String(formData.get("role") ?? "camareira") as UserRole;

  if (!name || !password) return { error: "Nome e senha são obrigatórios." };
  if (password.length < 6) return { error: "A senha deve ter ao menos 6 caracteres." };
  if (role !== "camareira" && role !== "manutencao" && role !== "gerente_operacional") return { error: "Papel inválido." };
  const denied = await requireRole(["admin"]);
  if (denied) return { error: denied.error };

  const admin = createAdminClient();
  const inSchedule = role === "camareira" && !isScheduleExcluded(name);
  let slot: { day: number; rank: number } | null = null;
  if (inSchedule) {
    const checked = await checkSlot(admin, String(formData.get("slot") ?? ""), null);
    if ("error" in checked) return { error: checked.error };
    slot = checked.slot;
  }
  const loginEmail = `${slugify(name)}@camareiras.vilacorada.app`;

  const { data: authUser, error: authError } = await admin.auth.admin.createUser({
    email: loginEmail,
    password,
    email_confirm: true,
  });

  if (authError || !authUser.user) {
    return { error: authError?.message ?? "Erro ao criar usuário." };
  }

  const { error: profileError } = await admin.from("profiles").insert({
    id: authUser.user.id,
    role,
    name,
    phone,
    email,
    login_email: loginEmail,
  });

  if (profileError) {
    await admin.auth.admin.deleteUser(authUser.user.id);
    return { error: profileError.message };
  }

  revalidatePath("/usuarios");
  if (slot) {
    const err = await openSlot(admin, { profileId: authUser.user.id, name, day: slot.day, rank: slot.rank, start: todayKey() });
    if (err) return { error: `Usuário criado, mas não entrou na escala: ${err}` };
    await afterScheduleChange();
  }
  return { success: true };
}

export async function updateUser(id: string, formData: FormData) {
  const denied = await requireRole(["admin"]);
  if (denied) return { error: denied.error };
  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const email = String(formData.get("email") ?? "").trim() || null;
  const active = formData.get("active") === "on";
  if (!name) return { error: "Informe o nome." };

  const admin = createAdminClient();
  const { data: current } = await admin.from("profiles").select("role").eq("id", id).maybeSingle();
  const inSchedule = current?.role === "camareira" && active && !isScheduleExcluded(name);
  let checked: Awaited<ReturnType<typeof checkSlot>> | null = null;
  if (inSchedule) {
    checked = await checkSlot(admin, String(formData.get("slot") ?? ""), id);
    if ("error" in checked) return { error: checked.error };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ name, phone, email, active })
    .eq("id", id);

  if (error) return { error: error.message };
  revalidatePath("/usuarios");

  if (current?.role === "camareira") {
    // Nome na escala acompanha o nome do usuário (inclusive no histórico: é a mesma pessoa).
    await admin.from("work_staff").update({ name }).eq("profile_id", id);
    let err: string | null = null;
    if (!inSchedule) err = await leaveSchedule(admin, id);
    else if (checked && !("error" in checked)) {
      const { slot, own } = checked;
      if (!own) err = await openSlot(admin, { profileId: id, name, day: slot.day, rank: slot.rank, start: todayKey() });
      else if (own.day !== slot.day || own.rank !== slot.rank) err = await moveSlot(admin, own, slot.day, slot.rank, name);
    }
    if (err) return { error: `Usuário salvo, mas a escala não foi ajustada: ${err}` };
    await afterScheduleChange();
  }
  return { success: true };
}

export async function resetUserPassword(id: string, newPassword: string) {
  const denied = await requireRole(["admin"]);
  if (denied) return { error: denied.error };
  if (newPassword.length < 6) return { error: "A senha deve ter ao menos 6 caracteres." };
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(id, { password: newPassword });
  if (error) return { error: error.message };
  return { success: true };
}

export async function deleteUser(id: string) {
  const denied = await requireRole(["admin"]);
  if (denied) return { error: denied.error };
  const admin = createAdminClient();
  const leaveErr = await leaveSchedule(admin, id);
  if (leaveErr) return { error: leaveErr };
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error) return { error: error.message };
  revalidatePath("/usuarios");
  await afterScheduleChange();
  return { success: true };
}
