"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { publishMaintScheduleForStaff, recalculateMaintSchedule, removeMaintPosition, saveMaintPosition } from "@/lib/actions/maint-schedule";

const DAYS = ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const ORDINALS = ["1º domingo", "2º domingo", "3º domingo", "4º domingo"];

export type PositionView = {
  id: string;
  number: number;
  offA: number;
  offB: number;
  offKept: number;
  sundayOrdinal: number;
  personName: string | null;
  nextSunday: string | null;
};

function useAction() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const run = (action: () => Promise<{ error?: string } | { success: true }>, ok: string, after?: () => void) =>
    startTransition(async () => {
      const res = await action();
      if (res && "error" in res && res.error) toast.error(res.error);
      else {
        toast.success(ok);
        after?.();
        router.refresh();
      }
    });
  return { isPending, run };
}

export function MaintPublishButton({ pending }: { pending: boolean }) {
  const { isPending, run } = useAction();
  return (
    <Button
      size="sm"
      variant={pending ? "default" : "outline"}
      className="gap-1.5"
      disabled={isPending}
      onClick={() => run(publishMaintScheduleForStaff, "Escala atualizada para os funcionários de manutenção.")}
    >
      <Send size={14} /> Atualizar escala para os funcionários de manutenção
    </Button>
  );
}

export function MaintRecalculateButtons() {
  const { isPending, run } = useAction();
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        className="gap-1.5"
        disabled={isPending}
        onClick={() => run(() => recalculateMaintSchedule(false), "Escala atualizada (edições preservadas).")}
      >
        <RefreshCw size={14} /> Atualizar escala (preserva edições)
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="gap-1.5"
        disabled={isPending}
        onClick={() => {
          if (!confirm("Desfazer todas as edições à mão de hoje em diante e recalcular a escala pela regra?")) return;
          run(() => recalculateMaintSchedule(true), "Escala recalculada pela regra (edições desfeitas).");
        }}
      >
        <RefreshCw size={14} /> Atualizar escala (desfaz edições)
      </Button>
    </div>
  );
}

type Draft = { id?: string; offA: number; offB: number; offKept: number; sundayOrdinal: number };

function DaySelect({ value, onChange, options, label }: { value: number; onChange: (v: number) => void; options: number[]; label: string }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
        <SelectTrigger>
          <SelectValue>{(v: string) => DAYS[Number(v)] ?? "—"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((d) => (
            <SelectItem key={d} value={String(d)}>
              {DAYS[d]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function MaintPositionsCard({ positions }: { positions: PositionView[] }) {
  const { isPending, run } = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const usedOrdinals = new Set(positions.filter((p) => p.id !== draft?.id).map((p) => p.sundayOrdinal));
  const freeOrdinal = [1, 2, 3, 4].find((o) => !positions.some((p) => p.sundayOrdinal === o));
  const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="font-heading text-lg">Funcionários de manutenção e folgas fixas (5x2)</CardTitle>
        <Button
          size="sm"
          className="gap-1.5"
          disabled={!freeOrdinal}
          onClick={() => freeOrdinal && setDraft({ offA: 0, offB: 1, offKept: 0, sundayOrdinal: freeOrdinal })}
        >
          <Plus size={14} /> Adicionar funcionário
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs text-muted-foreground">
          Cada funcionário tem 2 folgas fixas por semana. Uma vez por mês ele folga no domingo; nessa semana folga no domingo e numa
          das folgas fixas, e trabalha na outra. Dois funcionários nunca folgam no mesmo domingo. Domingo de feriado ou de Carnaval
          não é folga: a folga passa para o domingo vizinho do mesmo mês. As folgas de domingo começam em janeiro de 2027. Horário:
          chegada às 07:00, 8h24 de trabalho e 1 hora de almoço. Quem ocupa cada posição é escolhido na tela Usuários.
        </p>
        {positions.map((p) => (
          <div key={p.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-medium">
                Funcionário de manutenção {p.number}:{" "}
                {p.personName ?? <span className="text-amber-700 dark:text-amber-400">vaga</span>}
              </p>
              <p className="text-muted-foreground">
                Folgas fixas: {DAYS[Math.min(p.offA, p.offB)].toLowerCase()} e {DAYS[Math.max(p.offA, p.offB)].toLowerCase()}. Na semana do
                domingo de folga: {DAYS[p.offKept].toLowerCase()} e domingo.
              </p>
              <p className="text-xs text-muted-foreground">
                Domingo de folga: {p.sundayOrdinal}º domingo do mês{p.nextSunday ? ` (próximo: ${ddmm(p.nextSunday)})` : ""}.
              </p>
            </div>
            <div className="flex gap-1">
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Editar funcionário ${p.number}`}
                onClick={() => setDraft({ id: p.id, offA: p.offA, offB: p.offB, offKept: p.offKept, sundayOrdinal: p.sundayOrdinal })}
              >
                <Pencil size={16} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Excluir funcionário ${p.number}`}
                disabled={isPending}
                onClick={() => {
                  if (!confirm(`Excluir a posição "Funcionário de manutenção ${p.number}" da escala?`)) return;
                  run(() => removeMaintPosition(p.id), "Posição excluída.");
                }}
              >
                <Trash2 size={16} />
              </Button>
            </div>
          </div>
        ))}
        {!freeOrdinal && (
          <p className="text-xs text-muted-foreground">
            Os 4 domingos do mês já têm um funcionário de folga; para adicionar outro, mude o domingo de um dos atuais.
          </p>
        )}
      </CardContent>

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar folgas do funcionário" : "Adicionar funcionário de manutenção"}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <DaySelect
                  label="1ª folga fixa"
                  value={draft.offA}
                  options={[0, 1, 2, 3, 4, 5].filter((d) => d !== draft.offB)}
                  onChange={(v) => setDraft({ ...draft, offA: v, offKept: draft.offKept === draft.offA ? v : draft.offKept })}
                />
                <DaySelect
                  label="2ª folga fixa"
                  value={draft.offB}
                  options={[0, 1, 2, 3, 4, 5].filter((d) => d !== draft.offA)}
                  onChange={(v) => setDraft({ ...draft, offB: v, offKept: draft.offKept === draft.offB ? v : draft.offKept })}
                />
              </div>
              <DaySelect
                label="Folga que fica na semana do domingo de folga"
                value={draft.offKept}
                options={[draft.offA, draft.offB].sort()}
                onChange={(v) => setDraft({ ...draft, offKept: v })}
              />
              <div className="space-y-1">
                <Label>Domingo de folga no mês</Label>
                <Select value={String(draft.sundayOrdinal)} onValueChange={(v) => setDraft({ ...draft, sundayOrdinal: Number(v) })}>
                  <SelectTrigger>
                    <SelectValue>{(v: string) => ORDINALS[Number(v) - 1] ?? "—"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4]
                      .filter((o) => !usedOrdinals.has(o))
                      .map((o) => (
                        <SelectItem key={o} value={String(o)}>
                          {ORDINALS[o - 1]}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground">
                A mudança vale de hoje em diante (os dias editados à mão continuam como estão) e só aparece para os funcionários depois
                de &quot;Atualizar escala para os funcionários de manutenção&quot;.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button disabled={isPending} onClick={() => draft && run(() => saveMaintPosition(draft), "Folgas salvas.", () => setDraft(null))}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
