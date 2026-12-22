import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";
import { PageHeader } from "@/components/shared/page-header";
import { UsersTable } from "./users-table";
import { UserFormDialog, type SlotOption } from "./user-form-dialog";
import { availableSlots, slotLabel, slotValue } from "@/lib/work-schedule/rules";
import { isScheduleExcluded, loadOpenSlots } from "@/lib/work-schedule/positions";
import { positionLabel } from "@/lib/maint-schedule/rules";

export default async function UsuariosPage() {
  const supabase = await createClient();
  const { data: users } = await supabase
    .from("profiles")
    .select("*")
    .in("role", ["camareira", "manutencao", "gerente_operacional"])
    .order("role", { ascending: true })
    .order("created_at", { ascending: true });
  const open = await loadOpenSlots(supabase);
  const toOptions = (list: { day: number; rank: number }[]): SlotOption[] =>
    list.map((o) => ({ value: slotValue(o.day, o.rank), label: slotLabel(o.day, o.rank) }));

  // Posição na escala de cada camareira e as posições que ela pode escolher.
  const slots: Record<string, { current: string | null; currentLabel: string | null; options: SlotOption[] }> = {};
  for (const u of (users ?? []) as Profile[]) {
    if (u.role !== "camareira" || isScheduleExcluded(u.name)) continue;
    const own = open.find((o) => o.profileId === u.id) ?? null;
    const others = open.filter((o) => o.profileId !== u.id);
    slots[u.id] = {
      current: own ? slotValue(own.day, own.rank) : null,
      currentLabel: own ? slotLabel(own.day, own.rank) : null,
      options: toOptions(availableSlots(others, own)),
    };
  }
  const newUserOptions = toOptions(availableSlots(open, null));

  // Escala da manutenção: posição de cada funcionário e as posições livres que ele pode escolher.
  const { data: maintPositions } = await supabase.from("maint_positions").select("id, number, profile_id").order("number");
  const maintOption = (p: { id: string; number: number }): SlotOption => ({ value: p.id, label: positionLabel(p.number) });
  const vacant = (maintPositions ?? []).filter((p) => !p.profile_id);
  for (const u of (users ?? []) as Profile[]) {
    if (u.role !== "manutencao") continue;
    const own = (maintPositions ?? []).find((p) => p.profile_id === u.id) ?? null;
    slots[u.id] = {
      current: own ? (own.id as string) : null,
      currentLabel: own ? positionLabel(own.number as number) : null,
      options: [...(own ? [own] : []), ...vacant].map((p) => maintOption({ id: p.id as string, number: p.number as number })),
    };
  }
  const newMaintOptions = vacant.map((p) => maintOption({ id: p.id as string, number: p.number as number }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usuários"
        subtitle="Cadastre camareiras, funcionários de manutenção e gerentes operacionais, e gerencie o acesso ao sistema."
        action={<UserFormDialog slotOptions={newUserOptions} maintSlotOptions={newMaintOptions} />}
      />
      <UsersTable users={(users ?? []) as Profile[]} slots={slots} />
    </div>
  );
}
