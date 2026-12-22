import { PageHeader } from "@/components/shared/page-header";
import { MaintScheduleTable } from "@/components/shared/maint-schedule-table";
import { loadPublishedMaintSchedule } from "@/lib/maint-schedule/screen";

// Escala de trabalho (somente leitura) da manutenção nas próximas 4 semanas, como publicada pelo admin/gerente.
export default async function EscalaManutencaoFuncionarioPage() {
  const { weeks, today } = await loadPublishedMaintSchedule();
  return (
    <div className="space-y-6">
      <PageHeader title="Escala de trabalho" subtitle="Seus dias de trabalho e suas folgas nas próximas 4 semanas." />
      <MaintScheduleTable weeks={weeks} today={today} />
    </div>
  );
}
