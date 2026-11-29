import { PageHeader } from "@/components/shared/page-header";
import { WorkScheduleTable } from "@/components/shared/work-schedule-table";
import { loadDisplayedSchedule } from "@/lib/work-schedule/screen";

// Escala de Trabalho (somente leitura) das próximas 4 semanas.
export default async function EscalaCamareiraPage() {
  const { services, weeks, today } = await loadDisplayedSchedule();
  return (
    <div className="space-y-6">
      <PageHeader title="Escala de Trabalho" subtitle="Seu serviço e suas folgas nas próximas 4 semanas." />
      <WorkScheduleTable weeks={weeks} services={services} today={today} />
    </div>
  );
}
