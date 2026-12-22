import { BackLink } from "@/components/shared/back-link";
import { PageHeader } from "@/components/shared/page-header";
import { MaintScheduleTable } from "@/components/shared/maint-schedule-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDateTimePt } from "@/lib/date";
import { loadMaintScheduleForEditors } from "@/lib/maint-schedule/screen";
import { hasPendingMaintChanges } from "@/lib/maint-schedule/publication";
import { maintWarnings } from "@/lib/maint-schedule/view";
import { nextSundayOff } from "@/lib/maint-schedule/rules";
import { AutoRefresh } from "../escala/schedule-cards";
import { MaintPositionsCard, MaintPublishButton, MaintRecalculateButtons } from "./maint-controls";

// Escala dos funcionários de manutenção (admin e gerente operacional): posições e folgas, e as próximas 4 semanas.
export default async function EscalaManutencaoPage() {
  const { positions, weeks, pub, today } = await loadMaintScheduleForEditors();
  const pending = hasPendingMaintChanges({ weeks }, pub);
  const warnings = maintWarnings(weeks);

  return (
    <div className="space-y-6">
      <AutoRefresh />
      <BackLink href="/operacional" />
      <PageHeader
        title="Escala de funcionários de manutenção"
        subtitle="Escala 5x2 da manutenção nas próximas 4 semanas: folgas fixas e um domingo de folga por mês."
      />
      <Card className={pending ? "border-amber-500/70" : undefined}>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="min-w-0 text-sm">
            {pending ? (
              <p className="font-medium text-amber-700 dark:text-amber-400">
                Escala pendente de atualização: há mudanças que os funcionários de manutenção ainda não veem.
              </p>
            ) : (
              <p className="font-medium">Os funcionários de manutenção estão vendo esta escala.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Mudanças nas folgas, nos usuários e as edições à mão só aparecem para eles depois deste botão.
              {pub ? ` Última atualização: ${formatDateTimePt(pub.publishedAt)}.` : ""}
            </p>
          </div>
          <MaintPublishButton pending={pending} />
        </CardContent>
      </Card>
      <MaintPositionsCard
        positions={positions.map((p) => ({ ...p, nextSunday: nextSundayOff(positions, p.id, today) }))}
      />
      {warnings.length > 0 && (
        <Card className="border-amber-500/60">
          <CardHeader>
            <CardTitle className="font-heading text-lg">Avisos da escala</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {warnings.map((w) => (
              <p key={w}>
                <Badge variant="secondary" className="mr-2">
                  atenção
                </Badge>
                {w}
              </p>
            ))}
          </CardContent>
        </Card>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Toque num dia para dar ou tirar uma folga; o cadeado e o amarelo marcam o que foi editado à mão.
        </p>
        <MaintRecalculateButtons />
      </div>
      <MaintScheduleTable weeks={weeks} editable today={today} />
    </div>
  );
}
