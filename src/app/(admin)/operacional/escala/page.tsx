import { BackLink } from "@/components/shared/back-link";
import { PageHeader } from "@/components/shared/page-header";
import { ScheduleWarnings, WorkScheduleTable } from "@/components/shared/work-schedule-table";
import { loadDisplayedSchedule } from "@/lib/work-schedule/screen";
import { scheduleWarnings, sundayGroupLabel } from "@/lib/work-schedule/view";
import { workMinutes } from "@/lib/work-schedule/rules";
import { AutoRefresh, ServiceTypesCard, StaffCard } from "./schedule-cards";
import { RecalculateButton } from "./recalculate-button";

// Escala de Trabalho (admin e gerente operacional): camareiras e folgas, tipos de serviço e as próximas 4 semanas.
export default async function EscalaTrabalhoPage() {
  const { services, staff, weeks, today } = await loadDisplayedSchedule();
  const current = staff.filter((s) => !s.endDate || s.endDate >= today);
  const groupLabels = Object.fromEntries(current.map((s) => [s.id, sundayGroupLabel(s.sundayGroup, today)]));

  return (
    <div className="space-y-6">
      <AutoRefresh />
      <BackLink href="/operacional" />
      <PageHeader
        title="Escala de Trabalho"
        subtitle="Escala 5x2 das camareiras nas próximas 4 semanas: rodízio semanal entre os serviços, folgas fixas e folga quinzenal no domingo."
      />
      <StaffCard staff={current} groupLabels={groupLabels} />
      <ServiceTypesCard services={services} workMinutes={workMinutes(today)} />
      <ScheduleWarnings warnings={scheduleWarnings(weeks)} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Toque num dia para trocar o serviço ou dar folga; o cadeado e o amarelo marcam o que foi editado à mão (a sincronização parcial
          preserva; a total recalcula). Nas semanas que ainda não começaram, dá para trocar o serviço da semana.
        </p>
        <RecalculateButton />
      </div>
      <WorkScheduleTable weeks={weeks} services={services} editable today={today} />
    </div>
  );
}
