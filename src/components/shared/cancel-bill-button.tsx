"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cancelRoomBill, verifyAdminPasswordForCancel, type BillCancellationReason } from "@/lib/actions/room-bills";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const REASONS: { value: BillCancellationReason; label: string; hint: string }[] = [
  { value: "nao_consumiu", label: "Erro, hóspede não consumiu", hint: "O consumo foi lançado por engano: os produtos voltam ao estoque." },
  { value: "cortesia", label: "Cortesia", hint: "Os produtos foram consumidos e não voltam ao estoque." },
];

// Só o administrador: cancela a conta (todas as comandas canceladas e frigobar zerado). Pede a senha e depois o motivo.
export function CancelBillButton({ billId, label, total }: { billId: string; label: string; total: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"password" | "reason">("password");
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState<BillCancellationReason | null>(null);
  const [isPending, startTransition] = useTransition();

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setStep("password");
      setPassword("");
      setReason(null);
    }
  }

  function handlePassword() {
    startTransition(async () => {
      const r = await verifyAdminPasswordForCancel(password);
      if ("error" in r) toast.error(r.error);
      else setStep("reason");
    });
  }

  function handleCancel() {
    if (!reason) return;
    startTransition(async () => {
      const r = await cancelRoomBill(billId, reason, password);
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success("Conta cancelada.");
      reset(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button size="sm" variant="outline" className="border-destructive/50 text-destructive hover:bg-destructive/10" onClick={() => setOpen(true)}>
        Cancelar a conta
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar a conta — {label}</DialogTitle>
            <DialogDescription>
              Todos os lançamentos desta conta serão desfeitos: as comandas do bar ficam canceladas e o frigobar é zerado
              (total atual R$ {total.toFixed(2)}). Não é possível desfazer o cancelamento.
            </DialogDescription>
          </DialogHeader>

          {step === "password" ? (
            <div className="space-y-2">
              <Label htmlFor={`cancel-pass-${billId}`}>Confirme com a sua senha</Label>
              <Input
                id={`cancel-pass-${billId}`}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && password && !isPending) handlePassword();
                }}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm font-medium">Motivo do cancelamento</p>
              {REASONS.map((r) => (
                <label
                  key={r.value}
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${reason === r.value ? "border-primary bg-primary/5" : "border-border"}`}
                >
                  <input
                    type="radio"
                    name={`cancel-reason-${billId}`}
                    className="mt-1"
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                  />
                  <span>
                    <span className="font-medium">{r.label}</span>
                    <span className="block text-xs text-muted-foreground">{r.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" disabled={isPending} onClick={() => reset(false)}>
              Voltar
            </Button>
            {step === "password" ? (
              <Button disabled={!password || isPending} onClick={handlePassword}>
                Continuar
              </Button>
            ) : (
              <Button variant="destructive" disabled={!reason || isPending} onClick={handleCancel}>
                Cancelar a conta
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
