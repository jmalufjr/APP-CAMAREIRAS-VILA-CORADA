"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setScheduleDay, setWeekService } from "@/lib/actions/work-schedule";
import type { ScheduleCell, ScheduleService, ScheduleWeek } from "@/lib/work-schedule/view";

const DAY_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

function weekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const FOLGA = "__folga__";
const AUTO = "__auto__";
// Célula editada à mão (só admin e gerente veem): mesmo amarelo das mesas editadas no café.
const EDITED = "bg-amber-200 text-amber-950 [&_*]:text-amber-950 rounded-md";

type EditTarget = { date: string; staffId: string; name: string; cell: ScheduleCell };

export function WorkScheduleTable({
  weeks,
  services,
  editable = false,
  today,
}: {
  weeks: ScheduleWeek[];
  services: ScheduleService[];
  editable?: boolean;
  today: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [choice, setChoice] = useState<string>("");
  const svcById = new Map(services.map((s) => [s.id, s]));
  const activeServices = services.filter((s) => s.active);
  const svcName = (id: string | null) => (id ? svcById.get(id)?.name ?? "—" : "—");

  function run(action: () => Promise<{ error?: string } | { success: true }>, ok: string) {
    startTransition(async () => {
      const res = await action();
      if (res && "error" in res && res.error) toast.error(res.error);
      else {
        toast.success(ok);
        setEdit(null);
        router.refresh();
      }
    });
  }

  function openEdit(t: EditTarget) {
    setEdit(t);
    setChoice(t.cell.kind === "trabalho" ? t.cell.serviceId ?? "" : FOLGA);
  }

  return (
    <div className="space-y-6">
      {weeks.map((w) => {
        const futureWeek = w.regime === "5x2" && w.start > today;
        return (
          <Card key={w.start}>
            <CardHeader>
              <CardTitle className="font-heading text-lg">
                Semana de {ddmm(w.start)} a {ddmm(w.end)}
                {w.regime === "antigo" && <span className="ml-2 text-sm font-normal text-muted-foreground">(regra anterior, até 15/12/2026)</span>}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {w.rows.every((r) => Object.keys(r.cells).length === 0) ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="py-1 pr-3 font-medium">Camareira</th>
                        <th className="py-1 pr-3 font-medium">Serviço da semana</th>
                        <th className="py-1 font-medium">Horário</th>
                      </tr>
                    </thead>
                    <tbody>
                      {w.rows.map((r) => (
                        <tr key={r.staffId} className="border-t border-border">
                          <td className="py-1.5 pr-3 font-medium">{r.name}</td>
                          <td className="py-1.5 pr-3">{svcName(r.weekService?.serviceId ?? null)}</td>
                          <td className="py-1.5 tabular-nums">
                            {r.weekService?.arrival ? `${r.weekService.arrival} às ${r.weekService.departure}` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-xs">
                    <thead>
                      <tr className="text-muted-foreground">
                        <th className="py-1 pr-2 text-left font-medium">Camareira</th>
                        <th className="py-1 pr-2 text-left font-medium">Serviço da semana</th>
                        {w.dates.map((d) => (
                          <th key={d} className="py-1 px-1 text-center font-medium">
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
                        <tr key={r.staffId} className="border-t border-border align-top">
                          <td className="py-1.5 pr-2 text-sm font-medium whitespace-nowrap">{r.name}</td>
                          <td
                            className={`py-1.5 pr-2 whitespace-nowrap ${editable && r.weekService?.locked && w.regime === "5x2" ? EDITED : ""}`}
                          >
                            {editable && futureWeek && w.weekId ? (
                              <Select
                                value={r.weekService?.serviceId ?? ""}
                                onValueChange={(v) => {
                                  if (!v) return;
                                  run(() => setWeekService(w.weekId!, r.staffId, v === AUTO ? null : v), "Serviço da semana salvo.");
                                }}
                              >
                                <SelectTrigger className="h-8 w-40 text-xs" aria-label={`Serviço da semana de ${r.name}`}>
                                  <SelectValue>{(v: string) => svcName(v)}</SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                  {activeServices.map((s) => (
                                    <SelectItem key={s.id} value={s.id}>
                                      {s.position}. {s.name}
                                    </SelectItem>
                                  ))}
                                  {r.weekService?.locked && <SelectItem value={AUTO}>Voltar ao automático</SelectItem>}
                                </SelectContent>
                              </Select>
                            ) : (
                              <span>{svcName(r.weekService?.serviceId ?? null)}</span>
                            )}
                            {r.weekService?.locked && w.regime === "5x2" && (
                              <Lock size={12} className="ml-1 inline text-muted-foreground" aria-label="Editado à mão" />
                            )}
                          </td>
                          {w.dates.map((d) => {
                            const c = r.cells[d];
                            const canEdit = editable && !!c && d >= today;
                            const body = !c ? (
                              <span className="text-muted-foreground">—</span>
                            ) : c.kind === "trabalho" ? (
                              <>
                                <div className="font-medium">{svcName(c.serviceId)}</div>
                                {c.arrival && (
                                  <div className="tabular-nums text-muted-foreground">
                                    {c.arrival}–{c.departure}
                                  </div>
                                )}
                                {c.substitute && <div className="text-[10px] text-sky-700 dark:text-sky-300">substituição</div>}
                              </>
                            ) : (
                              <div className="font-medium text-emerald-700 dark:text-emerald-400">
                                Folga{c.kind === "folga_domingo" ? " (domingo)" : ""}
                              </div>
                            );
                            return (
                              <td key={d} className={`px-1 py-1 text-center ${editable && c?.locked ? EDITED : ""}`}>
                                {canEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => openEdit({ date: d, staffId: r.staffId, name: r.name, cell: c })}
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
              )}

              <div className="space-y-0.5 border-t border-border pt-3 text-sm">
                <p className="font-medium">Folgas da semana</p>
                {w.folgas.length === 0 && w.sundayNotes.length > 0 ? (
                  w.sundayNotes.map((n) => <p key={n}>{n}</p>)
                ) : w.folgas.length > 0 ? (
                  w.folgas.map((f) => (
                    <p key={f.name}>
                      <span className="font-medium">{f.name}</span>, {f.text}
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground">—</p>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}

      {editable && (
        <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {edit?.name} · {edit ? `${DAY_SHORT[weekday(edit.date)]} ${ddmm(edit.date)}` : ""}
              </DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Escolha o serviço do dia ou a folga. A alteração fica travada (a sincronização parcial não muda) e as demais
              camareiras do dia são recalculadas.
            </p>
            <Select value={choice} onValueChange={(v) => setChoice(v ?? "")}>
              <SelectTrigger aria-label="Serviço do dia">
                <SelectValue>{(v: string) => (v === FOLGA ? "Folga" : svcName(v))}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {activeServices.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.position}. {s.name} ({s.arrival})
                  </SelectItem>
                ))}
                <SelectItem value={FOLGA}>Folga</SelectItem>
              </SelectContent>
            </Select>
            <DialogFooter className="gap-2">
              {edit?.cell.locked && (
                <Button
                  variant="outline"
                  disabled={isPending}
                  onClick={() => edit && run(() => setScheduleDay({ date: edit.date, staffId: edit.staffId, kind: null }), "Dia voltou ao cálculo automático.")}
                >
                  Voltar ao automático
                </Button>
              )}
              <Button
                disabled={isPending || !choice}
                onClick={() => {
                  if (!edit) return;
                  const sunday = weekday(edit.date) === 6;
                  run(
                    () =>
                      setScheduleDay({
                        date: edit.date,
                        staffId: edit.staffId,
                        kind: choice === FOLGA ? (sunday ? "folga_domingo" : "folga_fixa") : "trabalho",
                        serviceTypeId: choice === FOLGA ? null : choice,
                      }),
                    "Dia salvo."
                  );
                }}
              >
                Salvar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function ScheduleWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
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
  );
}
