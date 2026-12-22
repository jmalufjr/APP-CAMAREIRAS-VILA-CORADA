import { BackLink } from "@/components/shared/back-link";
import { PageHeader } from "@/components/shared/page-header";
import { ScheduleWarnings, WorkScheduleTable } from "@/components/shared/work-schedule-table";
import { loadDisplayedSchedule } from "@/lib/work-schedule/screen";
import { scheduleWarnings, sundayGroupLabel } from "@/lib/work-schedule/view";
import { SLOT_DAYS, WEEKDAY_NAMES, slotLabel, slotRule, workMinutes } from "@/lib/work-schedule/rules";
import { hasPendingChanges, loadPublication } from "@/lib/work-schedule/publication";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimePt } from "@/lib/date";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AutoRefresh, ServiceTypesCard } from "./schedule-cards";
import { RecalculateButton } from "./recalculate-button";
import { PublishButton } from "./publish-button";

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

// Escala de Trabalho (admin e gerente operacional): camareiras e folgas, tipos de serviço e as próximas 4 semanas.
export default async function EscalaTrabalhoPage() {
  const { services, weeks, today } = await loadDisplayedSchedule();
  const supabase = await createClient();
  const [pub, { data: staffRows }] = await Promise.all([
    loadPublication(supabase),
    supabase
      .from("work_staff")
      .select("name, slot_day, slot_rank, start_date, end_date")
      .not("slot_day", "is", null)
      .or(`end_date.is.null,end_date.gte.${today}`)
      .order("start_date"),
  ]);
  const pending = hasPendingChanges({ weeks, services }, pub);
  const rows = (staffRows ?? []).map((r) => ({
    name: r.name as string,
    day: r.slot_day as number,
    rank: r.slot_rank as number,
    start: r.start_date as string,
    end: (r.end_date as string | null) ?? null,
  }));

  return (
    <div className="space-y-6">
      <AutoRefresh />
      <BackLink href="/operacional" />
      <PageHeader
        title="Escala de camareiras"
        subtitle="Escala 5x2 das camareiras nas próximas 4 semanas: rodízio semanal entre os serviços, folgas fixas e folga quinzenal no domingo."
      />
      <Card className={pending ? "border-amber-500/70" : undefined}>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="min-w-0 text-sm">
            {pending ? (
              <p className="font-medium text-amber-700 dark:text-amber-400">
                Escala pendente de atualização: há mudanças que as camareiras ainda não veem.
              </p>
            ) : (
              <p className="font-medium">As camareiras estão vendo esta escala.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Mudanças no cadastro das camareiras, nos tipos de serviço e as edições à mão só aparecem para elas depois deste botão.
              {pub ? ` Última atualização: ${formatDateTimePt(pub.publishedAt)}.` : ""}
            </p>
          </div>
          <PublishButton pending={pending} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-lg">Camareiras e folgas fixas (5x2)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Cada posição tem uma folga fixa, a do próprio nome, e folga 2 dias por semana. Os grupos A e B revezam o domingo: na
            semana em que o grupo folga no domingo, a camareira folga no domingo e no dia fixo; na outra, no dia fixo e na 2ª folga.
            Ninguém folga mais de 2 dias seguidos nem trabalha mais de 6 dias seguidos. Por dia folgam: 1 camareira na segunda, na
            sexta e no sábado, 2 na terça, na quarta e na quinta, e 3 no domingo. A posição de cada camareira é escolhida na tela
            Usuários; a partir da 7ª camareira existe a &quot;segunda camareira&quot; de cada dia, com as mesmas folgas da primeira.
            Exceção: na semana do Carnaval, folgas de segunda a quarta passam para quinta a sábado, para ter mais gente nos dias de
            Carnaval.
          </p>
          {SLOT_DAYS.map((day) => {
            const rule = slotRule(day);
            const people = rows.filter((r) => r.day === day).sort((a, b) => a.rank - b.rank || a.start.localeCompare(b.start));
            const open = people.filter((p) => !p.end);
            return (
              <div key={day} className="rounded-lg border border-border px-3 py-2 text-sm">
                <p className="font-medium">
                  {slotLabel(day, 1)}:{" "}
                  {open.filter((p) => p.rank === 1).map((p) => p.name + (p.start > today ? ` (a partir de ${ddmm(p.start)})` : "")).join(", ") || (
                    <span className="text-amber-700 dark:text-amber-400">vaga</span>
                  )}
                </p>
                {open
                  .filter((p) => p.rank === 2)
                  .map((p) => (
                    <p key={p.name} className="font-medium">
                      {slotLabel(day, 2)}: {p.name}
                      {p.start > today ? ` (a partir de ${ddmm(p.start)})` : ""}
                    </p>
                  ))}
                {people
                  .filter((p) => p.end)
                  .map((p) => (
                    <p key={`${p.name}-${p.end}`} className="text-xs text-muted-foreground">
                      {p.name} fica nesta posição até {ddmm(p.end!)}.
                    </p>
                  ))}
                <p className="text-muted-foreground">
                  Na semana do domingo de folga: {WEEKDAY_NAMES[rule.offKept]} e domingo. Na outra semana: {WEEKDAY_NAMES[rule.offKept]} e{" "}
                  {WEEKDAY_NAMES[rule.offOther]}.
                </p>
                <p className="text-xs text-muted-foreground">Domingo: {sundayGroupLabel(rule.sundayGroup, today)}</p>
              </div>
            );
          })}
        </CardContent>
      </Card>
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
