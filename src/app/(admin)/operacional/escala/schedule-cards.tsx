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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  moveServiceType,
  removeScheduleStaff,
  removeServiceType,
  saveScheduleStaff,
  saveServiceType,
} from "@/lib/actions/work-schedule";
import type { ScheduleService, ScheduleStaff } from "@/lib/work-schedule/view";

const DAYS = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"];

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

function DaySelect({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select value={String(value)} onValueChange={(v) => onChange(Number(v ?? value))}>
        <SelectTrigger className="w-44" aria-label={label}>
          <SelectValue>{(v: string) => DAYS[Number(v)] ?? v}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {DAYS.map((d, i) => (
            <SelectItem key={d} value={String(i)}>
              {d}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type StaffDraft = { id?: string; name: string; offKept: number; offOther: number };

export function StaffCard({ staff, groupLabels }: { staff: ScheduleStaff[]; groupLabels: Record<string, string> }) {
  const { isPending, run } = useAction();
  const [draft, setDraft] = useState<StaffDraft | null>(null);

  const describe = (s: ScheduleStaff) => {
    if (s.offKept === 6 || s.offOther === 6) return `${DAYS[s.offKept]} e ${DAYS[s.offOther]} (folga fixa no domingo: fora do revezamento)`;
    return `${DAYS[s.offKept]} e ${DAYS[s.offOther]}; na semana do domingo de folga: domingo e ${DAYS[s.offKept]}`;
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="font-heading text-lg">Camareiras e folgas fixas (5x2)</CardTitle>
        <Button size="sm" className="gap-1.5" onClick={() => setDraft({ name: "", offKept: 0, offOther: 1 })}>
          <Plus size={14} /> Adicionar camareira
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs text-muted-foreground">
          Cada camareira folga 2 dias por semana. Na semana em que o grupo dela folga no domingo (folga quinzenal), o domingo
          substitui a segunda folga e ela folga no domingo e no primeiro dia. Quem tem o domingo como folga fixa fica fora do
          revezamento.
        </p>
        {staff.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma camareira na escala.</p>}
        {staff.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <div className="min-w-0 text-sm">
              <p className="font-medium">{s.name}</p>
              <p className="text-muted-foreground">Folgas: {describe(s)}</p>
              <p className="text-xs text-muted-foreground">Domingo: {groupLabels[s.id]}</p>
            </div>
            <div className="flex gap-1">
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Editar ${s.name}`}
                onClick={() => setDraft({ id: s.id, name: s.name, offKept: s.offKept, offOther: s.offOther })}
              >
                <Pencil size={16} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Excluir ${s.name}`}
                disabled={isPending}
                onClick={() => {
                  if (!confirm(`Tirar ${s.name} da escala a partir de amanhã? Ela continua no histórico.`)) return;
                  run(() => removeScheduleStaff(s.id), `${s.name} saiu da escala.`);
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
            <DialogTitle>{draft?.id ? "Editar camareira" : "Adicionar camareira"}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="staff-name">Nome</Label>
                <Input id="staff-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div className="flex flex-wrap gap-3">
                <DaySelect label="1ª folga (fica também na semana do domingo)" value={draft.offKept} onChange={(v) => setDraft({ ...draft, offKept: v })} />
                <DaySelect label="2ª folga (vira domingo na semana do domingo)" value={draft.offOther} onChange={(v) => setDraft({ ...draft, offOther: v })} />
              </div>
              {!draft.id && (
                <p className="text-xs text-muted-foreground">
                  Camareira nova entra no domingo com menos camareiras folgando; se os dois estiverem iguais, começa a folgar no
                  segundo domingo seguinte.
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={isPending || !draft?.name.trim() || draft?.offKept === draft?.offOther}
              onClick={() => draft && run(() => saveScheduleStaff(draft), "Camareira salva.", () => setDraft(null))}
            >
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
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
