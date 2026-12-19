"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { moveServiceType, removeServiceType, saveServiceType } from "@/lib/actions/work-schedule";
import type { ScheduleService } from "@/lib/work-schedule/view";

function addMinutes(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const t = h * 60 + m + minutes;
  return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

// A edição feita por um (admin ou gerente) aparece sozinha na tela do outro: a página se atualiza a cada 20 s e ao voltar para ela.
export function AutoRefresh({ seconds = 20 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    const onFocus = () => router.refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [router, seconds]);
  return null;
}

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

type ServiceDraft = { id?: string; name: string; description: string; arrival: string };

export function ServiceTypesCard({ services, workMinutes }: { services: ScheduleService[]; workMinutes: number }) {
  const { isPending, run } = useAction();
  const [draft, setDraft] = useState<ServiceDraft | null>(null);
  const active = services.filter((s) => s.active);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="font-heading text-lg">Tipos de serviço (em ordem de preferência)</CardTitle>
        <Button size="sm" className="gap-1.5" onClick={() => setDraft({ name: "", description: "", arrival: "07:30" })}>
          <Plus size={14} /> Adicionar serviço
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs text-muted-foreground">
          O nº 1 é o mais importante: nos dias com menos camareiras que serviços, são feitos os primeiros da lista. A saída é
          calculada pela chegada + jornada do dia ({workMinutes === 504 ? "8h24" : "8h"}) + 1 hora de almoço.
        </p>
        {active.map((s, i) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <div className="min-w-0 text-sm">
              <p className="font-medium">
                {i + 1}. {s.name} · chegada {s.arrival}, saída {addMinutes(s.arrival, workMinutes + 60)}
              </p>
              {s.description && <p className="text-muted-foreground">{s.description}</p>}
            </div>
            <div className="flex gap-1">
              <Button size="icon" variant="ghost" aria-label="Subir" disabled={isPending || i === 0} onClick={() => run(() => moveServiceType(s.id, "up"), "Ordem alterada.")}>
                <ArrowUp size={16} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Descer"
                disabled={isPending || i === active.length - 1}
                onClick={() => run(() => moveServiceType(s.id, "down"), "Ordem alterada.")}
              >
                <ArrowDown size={16} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Editar ${s.name}`}
                onClick={() => setDraft({ id: s.id, name: s.name, description: s.description ?? "", arrival: s.arrival })}
              >
                <Pencil size={16} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Excluir ${s.name}`}
                disabled={isPending}
                onClick={() => {
                  if (!confirm(`Excluir o serviço "${s.name}" das próximas escalas? Ele continua no histórico.`)) return;
                  run(() => removeServiceType(s.id), "Serviço excluído.");
                }}
              >
                <Trash2 size={16} />
              </Button>
            </div>
          </div>
        ))}
      </CardContent>

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar serviço" : "Adicionar serviço"}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="svc-name">Nome</Label>
                <Input id="svc-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="svc-desc">Descrição</Label>
                <Input id="svc-desc" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="svc-arrival">Horário de chegada</Label>
                <Input id="svc-arrival" type="time" className="w-32" value={draft.arrival} onChange={(e) => setDraft({ ...draft, arrival: e.target.value })} />
                <p className="text-xs text-muted-foreground">Saída: {draft.arrival ? addMinutes(draft.arrival, workMinutes + 60) : "—"}</p>
              </div>
              {!draft.id && <p className="text-xs text-muted-foreground">O serviço novo entra no fim da lista; use as setas para mudar a ordem.</p>}
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={isPending || !draft?.name.trim() || !draft?.arrival}
              onClick={() => draft && run(() => saveServiceType(draft), "Serviço salvo.", () => setDraft(null))}
            >
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
