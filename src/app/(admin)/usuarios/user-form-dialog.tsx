"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createUser, updateUser } from "@/lib/actions/users";
import type { Profile, UserRole } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/shared/password-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Plus, Pencil } from "lucide-react";

export type SlotOption = { value: string; label: string };

const EXCLUDED_NAME = "admin-camareira"; // conta de teste: nunca entra na escala
const MAINT_NONE = "none";

export function UserFormDialog({
  user,
  slotOptions,
  currentSlot = null,
  maintSlotOptions,
  currentMaintSlot = null,
}: {
  user?: Profile;
  slotOptions?: SlotOption[]; // posições disponíveis na escala (só camareiras)
  currentSlot?: string | null;
  maintSlotOptions?: SlotOption[]; // posições livres na escala da manutenção (só funcionários de manutenção)
  currentMaintSlot?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [role, setRole] = useState<UserRole>(user?.role ?? "camareira");
  const [name, setName] = useState(user?.name ?? "");
  const [active, setActive] = useState(user?.active ?? true);
  const [slot, setSlot] = useState<string>(currentSlot ?? "");
  const showSlot = role === "camareira" && active && name.trim().toLowerCase() !== EXCLUDED_NAME && !!slotOptions;
  const [maintSlot, setMaintSlot] = useState<string>(currentMaintSlot ?? (user ? MAINT_NONE : ""));
  const showMaintSlot = role === "manutencao" && active && !!maintSlotOptions;
  const maintLabelOf = (v: string) =>
    v === MAINT_NONE ? "Sem posição na escala" : maintSlotOptions?.find((o) => o.value === v)?.label ?? "Escolha a posição";
  const labelOf = (v: string) => slotOptions?.find((o) => o.value === v)?.label ?? "Escolha a posição";
  const router = useRouter();
  const isEdit = !!user;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          isEdit ? (
            <Button variant="ghost" size="icon">
              <Pencil size={16} />
            </Button>
          ) : (
            <Button>
              <Plus size={16} /> Novo usuário
            </Button>
          )
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Editar usuário" : "Novo usuário"}</DialogTitle>
          {!isEdit && (
            <DialogDescription>
              O login será gerado automaticamente a partir do nome; a pessoa usará o
              nome pré-cadastrado e a senha definida aqui para acessar o sistema.
            </DialogDescription>
          )}
        </DialogHeader>
        <form
          action={(formData) => {
            formData.set("role", role);
            if (showSlot) {
              if (!slot) {
                toast.error("Escolha a posição da camareira na escala.");
                return;
              }
              formData.set("slot", slot);
            }
            if (showMaintSlot) {
              if (!maintSlot) {
                toast.error("Escolha a posição do funcionário na escala de manutenção.");
                return;
              }
              formData.set("maint_position", maintSlot);
            }
            startTransition(async () => {
              const result = isEdit
                ? await updateUser(user.id, formData)
                : await createUser(formData);
              if (result?.error) {
                toast.error(result.error);
              } else {
                toast.success(isEdit ? "Usuário atualizado." : "Usuário cadastrado.");
                setOpen(false);
                router.refresh();
              }
            });
          }}
          className="space-y-4"
        >
          {!isEdit && (
            <div className="space-y-2">
              <Label>Papel</Label>
              <Select value={role} onValueChange={(v) => setRole(v as UserRole)}>
                <SelectTrigger>
                  <SelectValue>
                    {(v: string) =>
                      v === "camareira" ? "Camareira" : v === "gerente_operacional" ? "Gerente operacional" : "Funcionário de Manutenção"
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="camareira">Camareira</SelectItem>
                  <SelectItem value="manutencao">Funcionário de Manutenção</SelectItem>
                  <SelectItem value="gerente_operacional">Gerente operacional</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="name">Nome</Label>
            <Input id="name" name="name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">Telefone</Label>
            <Input id="phone" name="phone" defaultValue={user?.phone ?? ""} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">E-mail</Label>
            <Input id="email" name="email" type="email" defaultValue={user?.email ?? ""} />
          </div>
          {!isEdit && (
            <div className="space-y-2">
              <Label htmlFor="password">Senha inicial</Label>
              <PasswordInput id="password" name="password" required minLength={6} />
            </div>
          )}
          {isEdit && (
            <div className="flex items-center gap-2">
              <Switch id="active" name="active" checked={active} onCheckedChange={(v) => setActive(!!v)} />
              <Label htmlFor="active">Ativo</Label>
            </div>
          )}
          {showSlot && (
            <div className="space-y-2">
              <Label>Posição na escala de trabalho</Label>
              {slotOptions!.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma posição disponível.</p>
              ) : (
                <Select value={slot} onValueChange={(v) => setSlot(String(v ?? ""))}>
                  <SelectTrigger>
                    <SelectValue>{(v: string) => (v ? labelOf(v) : "Escolha a posição")}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {slotOptions!.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <p className="text-xs text-muted-foreground">
                A folga fixa é a do nome da posição. Camareira nova entra na escala hoje; a troca de posição de quem já está na
                escala vale a partir da próxima segunda-feira. A mudança só aparece para as camareiras depois de &quot;Atualizar
                escala para as camareiras&quot;, na tela Escala de camareiras.
              </p>
            </div>
          )}
          {showMaintSlot && (
            <div className="space-y-2">
              <Label>Posição na escala de manutenção</Label>
              <Select value={maintSlot} onValueChange={(v) => setMaintSlot(String(v ?? ""))}>
                <SelectTrigger>
                  <SelectValue>{(v: string) => (v ? maintLabelOf(v) : "Escolha a posição")}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {maintSlotOptions!.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                  <SelectItem value={MAINT_NONE}>Sem posição na escala</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Só aparecem as posições livres. As folgas de cada posição ficam na tela Escala de funcionários de manutenção; a
                mudança só aparece para os funcionários depois de &quot;Atualizar escala para os funcionários de manutenção&quot;.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
