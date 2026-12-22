"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { setMaintDay } from "@/lib/actions/maint-schedule";
import type { MaintCell, MaintWeek } from "@/lib/maint-schedule/view";

const DAY_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
function weekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
// Célula editada à mão (só admin e gerente veem): mesmo amarelo da escala das camareiras.
const EDITED = "bg-amber-200 text-amber-950 [&_*]:text-amber-950 rounded-md";

type EditTarget = { date: string; positionId: string; label: string; cell: MaintCell };

export function MaintScheduleTable({ weeks, editable = false, today }: { weeks: MaintWeek[]; editable?: boolean; today: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [edit, setEdit] = useState<EditTarget | null>(null);

  function run(kind: "trabalho" | "folga" | null, ok: string) {
    if (!edit) return;
    const target = edit;
    startTransition(async () => {
      const res = await setMaintDay({ date: target.date, positionId: target.positionId, kind });
      if (res && "error" in res && res.error) toast.error(res.error);
      else {
        toast.success(ok);
        setEdit(null);
        router.refresh();
      }
    });
  }

  if (weeks.length === 0) {
    return <p className="text-sm text-muted-foreground">A escala ainda não foi publicada.</p>;
  }

  return (
    <div className="space-y-6">
      {weeks.map((w) => (
        <Card key={w.start}>
          <CardHeader>
            <CardTitle className="font-heading text-lg">
              Semana de {ddmm(w.start)} a {ddmm(w.end)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-xs">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="py-1 pr-2 text-left font-medium">Funcionário</th>
                    {w.dates.map((d) => (
                      <th key={d} className="px-1 py-1 text-center font-medium">
                        <div>
                          {DAY_SHORT[weekday(d)]} {ddmm(d)}
                        </div>
                        {w.holidays[d] && <div className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">{w.holidays[d]}</div>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {w.rows.map((r) => (
                    <tr key={r.positionId} className="border-t border-border align-top">
                      <td className="py-1.5 pr-2 text-sm font-medium">{r.label}</td>
                      {w.dates.map((d) => {
                        const c = r.cells[d];
                        const canEdit = editable && !!c && d >= today;
                        const body = !c ? (
                          <span className="text-muted-foreground">—</span>
                        ) : c.kind === "trabalho" ? (
                          <>
                            <div className="font-medium">Trabalho</div>
                            {c.arrival && (
                              <div className="tabular-nums text-muted-foreground">
                                {c.arrival}–{c.departure}
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="font-medium text-emerald-700 dark:text-emerald-400">Folga{c.kind === "folga_domingo" ? " (domingo)" : ""}</div>
                        );
                        return (
                          <td key={d} className={`px-1 py-1 text-center ${editable && c?.locked ? EDITED : ""}`}>
                            {canEdit ? (
                              <button
                                type="button"
                                onClick={() => setEdit({ date: d, positionId: r.positionId, label: r.label, cell: c })}
                                className="w-full rounded-md border border-transparent px-1 py-1 hover:border-border hover:bg-accent"
                              >
                                {body}
                                {c.locked && <Lock size={10} className="mx-auto mt-0.5 text-muted-foreground" />}
                              </button>
                            ) : (
                              <div className="px-1 py-1">{body}</div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-0.5 border-t border-border pt-3 text-sm">
              <p className="font-medium">Folgas da semana</p>
              {w.folgas.length > 0 ? (
                w.folgas.map((f) => (
                  <p key={f.label}>
                    <span className="font-medium">{f.label}</span>: {f.text}
                  </p>
                ))
              ) : (
                <p className="text-muted-foreground">—</p>
              )}
            </div>
          </CardContent>
        </Card>
      ))}

      {editable && (
        <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {edit?.label} · {edit ? `${DAY_SHORT[weekday(edit.date)]} ${ddmm(edit.date)}` : ""}
              </DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Escolha se o funcionário trabalha ou folga neste dia. A alteração fica travada (a atualização parcial não muda) e só
              aparece para os funcionários depois de &quot;Atualizar escala para os funcionários de manutenção&quot;.
            </p>
            <DialogFooter className="flex-wrap gap-2">
              {edit?.cell.locked && (
                <Button variant="outline" disabled={isPending} onClick={() => run(null, "Dia voltou ao cálculo automático.")}>
                  Voltar ao automático
                </Button>
              )}
              <Button variant="outline" disabled={isPending || edit?.cell.kind === "trabalho"} onClick={() => run("trabalho", "Dia de trabalho salvo.")}>
                Trabalho
              </Button>
              <Button disabled={isPending || (edit?.cell.kind ?? "trabalho") !== "trabalho"} onClick={() => run("folga", "Folga salva.")}>
                Folga
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
