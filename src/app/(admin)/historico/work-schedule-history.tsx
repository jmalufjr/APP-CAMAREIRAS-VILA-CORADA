import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { loadScheduleBase, loadScheduleWeeks } from "@/lib/work-schedule/view";
import { WEEKDAY_SHORT, weekdayIndex } from "@/lib/work-schedule/rules";

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

// Escala de Trabalho registrada no período (desde a primeira semana cadastrada): dia a dia no regime 5x2 e, antes de
// 16/12/2026, o serviço de cada camareira na semana.
export async function WorkScheduleHistoryCard({ from, to }: { from: string; to: string }) {
  const supabase = await createClient();
  const { services, staff } = await loadScheduleBase(supabase);
  const weeks = await loadScheduleWeeks(supabase, from, to, staff);
  const svcName = new Map(services.map((s) => [s.id, s.name]));

  type Row = { key: string; when: string; name: string; what: string; hours: string; note: string };
  const rows: Row[] = [];
  for (const w of weeks) {
    if (w.rows.every((r) => Object.keys(r.cells).length === 0)) {
      for (const r of w.rows) {
        rows.push({
          key: `${w.start}-${r.staffId}`,
          when: `Semana ${ddmm(w.start)} a ${ddmm(w.end)}`,
          name: r.name,
          what: r.weekService ? svcName.get(r.weekService.serviceId) ?? "—" : "—",
          hours: r.weekService?.arrival ? `${r.weekService.arrival} às ${r.weekService.departure}` : "—",
          note: "regra anterior",
        });
      }
      continue;
    }
    for (const d of w.dates) {
      if (d < from || d > to) continue;
      for (const r of w.rows) {
        const c = r.cells[d];
        if (!c) continue;
        rows.push({
          key: `${d}-${r.staffId}`,
          when: `${WEEKDAY_SHORT[weekdayIndex(d)]} ${ddmm(d)}`,
          name: r.name,
          what: c.kind === "trabalho" ? svcName.get(c.serviceId ?? "") ?? "—" : c.kind === "folga_domingo" ? "Folga (domingo)" : "Folga",
          hours: c.kind === "trabalho" && c.arrival ? `${c.arrival} às ${c.departure}` : "—",
          note: [w.regime === "antigo" ? "regra anterior" : "", c.substitute ? "substituição" : "", c.locked ? "editado à mão" : ""].filter(Boolean).join(", "),
        });
      }
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-lg">Escala de trabalho no período · {rows.length} registro(s)</CardTitle>
        <p className="text-xs text-muted-foreground">
          Dia a dia: até 15/12/2026 pela regra anterior (6x1) e, a partir de 16/12/2026, pela jornada 5x2.
        </p>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma escala registrada no período.</p>
        ) : (
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card">
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 pr-3 font-medium">Dia</th>
                  <th className="py-1 pr-3 font-medium">Camareira</th>
                  <th className="py-1 pr-3 font-medium">Serviço</th>
                  <th className="py-1 pr-3 font-medium">Horário</th>
                  <th className="py-1 font-medium">Obs.</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-border">
                    <td className="py-1 pr-3 whitespace-nowrap">{r.when}</td>
                    <td className="py-1 pr-3">{r.name}</td>
                    <td className="py-1 pr-3">{r.what}</td>
                    <td className="py-1 pr-3 tabular-nums whitespace-nowrap">{r.hours}</td>
                    <td className="py-1 text-muted-foreground">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
