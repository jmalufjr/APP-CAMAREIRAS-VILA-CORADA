"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DeleteButton } from "@/components/shared/delete-button";
import { Pencil, Plus, CheckCircle2, Undo2, Ban, RotateCcw, FileText } from "lucide-react";
import {
  payPayableBill,
  undoPayablePayment,
  setPayableBillCancelled,
  updatePayableBill,
  saveTemplate,
  deleteTemplate,
  savePaymentAccount,
  saveProvisionStaff,
  type PayableBill,
  type PayableTemplate,
  type PayablesScreen,
  type PaymentAccount,
  type ProvisionStaff,
} from "@/lib/actions/payables";
import {
  COMPETENCE_RULE_LABELS,
  DUE_STATE_LABELS,
  GROUP_LABELS,
  GROUP_ORDER,
  METHOD_LABELS,
  dueState,
  monthlyProvisions,
  type CompetenceRule,
  type DueState,
  type PayableGroup,
  type PayableMethod,
} from "@/lib/payables";
import { isNationalHoliday } from "@/lib/holidays-br";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dmy = (d: string) => d.split("-").reverse().join("/");
const my = (d: string) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
const num = (s: string) => Number(s.replace(/\./g, "").replace(",", ".")) || 0;
const selectCls = "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm";

const STATE_STYLE: Record<DueState, string> = {
  vencida: "bg-red-600 text-white",
  hoje: "bg-orange-500 text-white",
  proxima: "bg-amber-300 text-amber-950",
  a_vencer: "bg-muted text-foreground",
  paga: "bg-emerald-600 text-white",
  cancelada: "bg-muted text-muted-foreground line-through",
};

// Vencimento em sábado, domingo ou feriado nacional: o pagamento costuma passar para o próximo dia útil.
function nonBusinessDayNote(date: string): string | null {
  const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (wd === 6) return "cai num sábado";
  if (wd === 0) return "cai num domingo";
  if (isNationalHoliday(date)) return "cai num feriado";
  return null;
}

function useAction() {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  function run(fn: () => Promise<{ error?: string }>, ok: string, after?: () => void) {
    startTransition(async () => {
      const r = await fn();
      if (r?.error) toast.error(r.error);
      else {
        toast.success(ok);
        after?.();
        router.refresh();
      }
    });
  }
  return { isPending, run };
}

function PayDialog({ bill, accounts }: { bill: PayableBill; accounts: PaymentAccount[] }) {
  const [open, setOpen] = useState(false);
  const { isPending, run } = useAction();
  const [paidOn, setPaidOn] = useState(new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }));
  const [amount, setAmount] = useState(String(bill.expected_amount).replace(".", ","));
  const [method, setMethod] = useState<PayableMethod | "">(bill.barcode ? "boleto" : "");
  const [accountId, setAccountId] = useState(accounts.find((a) => a.active)?.id ?? "");
  const [notes, setNotes] = useState(bill.notes ?? "");
  const [file, setFile] = useState<File | null>(null);
  const diff = Math.round((num(amount) - bill.expected_amount) * 100) / 100;

  function save() {
    const fd = new FormData();
    fd.set("billId", bill.id);
    fd.set("paidOn", paidOn);
    fd.set("amount", String(num(amount)));
    fd.set("method", method);
    fd.set("accountId", accountId);
    fd.set("notes", notes);
    if (file) fd.set("receipt", file);
    run(() => payPayableBill(fd), "Pagamento registrado.", () => setOpen(false));
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm">
            <CheckCircle2 size={14} /> Registrar pagamento
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Registrar pagamento — {bill.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Vencimento {dmy(bill.due_date)} · competência {my(bill.competence_month)}. A despesa entra no Resultado mensal da competência.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Data do pagamento</Label>
              <Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Valor pago (R$)</Label>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
          </div>
          {diff !== 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {diff > 0 ? `${brl(diff)} a mais que o previsto (juros, multa ou reajuste?)` : `${brl(-diff)} a menos que o previsto (desconto?)`}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Forma de pagamento</Label>
              <select className={selectCls} value={method} onChange={(e) => setMethod(e.target.value as PayableMethod)}>
                <option value="">Escolha…</option>
                {(Object.keys(METHOD_LABELS) as PayableMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>De onde saiu o dinheiro</Label>
              <select className={selectCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">—</option>
                {accounts
                  .filter((a) => a.active)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Comprovante (foto ou PDF, opcional)</Label>
            <Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="space-y-1.5">
            <Label>Observação</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={save} disabled={isPending || !method}>
            {isPending ? "Salvando…" : "Confirmar pagamento"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditBillDialog({ bill }: { bill: PayableBill }) {
  const [open, setOpen] = useState(false);
  const { isPending, run } = useAction();
  const [dueDate, setDueDate] = useState(bill.due_date);
  const [amount, setAmount] = useState(String(bill.expected_amount).replace(".", ","));
  const [barcode, setBarcode] = useState(bill.barcode ?? "");
  const [pix, setPix] = useState(bill.pix_copy_paste ?? "");
  const [notes, setNotes] = useState(bill.notes ?? "");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="icon-sm" title="Ajustar vencimento, valor previsto ou código de pagamento">
            <Pencil size={14} />
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ajustar conta deste mês — {bill.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Vencimento</Label>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Valor previsto (R$)</Label>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Código de barras / linha digitável do boleto (opcional)</Label>
            <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Pix copia e cola (opcional)</Label>
            <Input value={pix} onChange={(e) => setPix(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Observação</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={isPending}
            onClick={() =>
              run(
                () => updatePayableBill({ billId: bill.id, dueDate, expectedAmount: num(amount), barcode, pixCopyPaste: pix, notes }),
                "Conta ajustada.",
                () => setOpen(false)
              )
            }
          >
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BillRow({ bill, today, canEdit, accounts, showGroup }: { bill: PayableBill; today: string; canEdit: boolean; accounts: PaymentAccount[]; showGroup: boolean }) {
  const { isPending, run } = useAction();
  const state = dueState(bill, today);
  const holidayNote = bill.status === "aberta" ? nonBusinessDayNote(bill.due_date) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2">
      <div className="w-14 shrink-0 text-sm font-semibold tabular-nums">{dm(bill.due_date)}</div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{bill.name}</p>
        <p className="text-xs text-muted-foreground">
          {showGroup && `${GROUP_LABELS[bill.group_code]} · `}
          {bill.competence_rule === "rateio_12" ? `rateada no ano de ${bill.competence_month.slice(0, 4)}` : `competência ${my(bill.competence_month)}`}
          {holidayNote && ` · vencimento ${holidayNote}: costuma passar para o próximo dia útil`}
          {bill.status === "paga" &&
            ` · paga em ${dmy(bill.paid_on!)}${bill.payment_method ? ` por ${METHOD_LABELS[bill.payment_method]}` : ""}${bill.payment_account_name ? ` (${bill.payment_account_name})` : ""}`}
        </p>
      </div>
      <div className="text-right text-sm tabular-nums">
        {bill.status === "paga" ? brl(bill.paid_amount ?? 0) : brl(bill.expected_amount)}
        {bill.status !== "paga" && <span className="block text-[11px] text-muted-foreground">previsto</span>}
      </div>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATE_STYLE[state]}`}>{DUE_STATE_LABELS[state]}</span>
      {bill.receipt_url && (
        <a href={bill.receipt_url} target="_blank" rel="noreferrer" className="text-xs underline inline-flex items-center gap-1">
          <FileText size={12} /> comprovante
        </a>
      )}
      {canEdit && (
        <div className="flex items-center gap-1">
          {bill.status === "aberta" && (
            <>
              <PayDialog bill={bill} accounts={accounts} />
              <EditBillDialog bill={bill} />
              <Button
                variant="ghost"
                size="icon-sm"
                title="Não haverá esta conta neste mês"
                disabled={isPending}
                onClick={() => {
                  if (confirm("Marcar que não haverá esta conta neste mês? A previsão sai do Resultado mensal.")) run(() => setPayableBillCancelled(bill.id, true), "Conta marcada.");
                }}
              >
                <Ban size={14} />
              </Button>
            </>
          )}
          {bill.status === "cancelada" && (
            <Button variant="ghost" size="sm" disabled={isPending} onClick={() => run(() => setPayableBillCancelled(bill.id, false), "Conta reativada.")}>
              <RotateCcw size={14} /> Reativar
            </Button>
          )}
          {bill.status === "paga" && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isPending}
              onClick={() => {
                if (confirm("Desfazer este pagamento? A despesa gerada no Relatório de despesas será apagada.")) run(() => undoPayablePayment(bill.id), "Pagamento desfeito.");
              }}
            >
              <Undo2 size={14} /> Desfazer
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function Summary({ bills, overdue, today }: { bills: PayableBill[]; overdue: PayableBill[]; today: string }) {
  const all = [...overdue, ...bills];
  const open = all.filter((b) => b.status === "aberta");
  const sum = (list: PayableBill[]) => list.reduce((s, b) => s + b.expected_amount, 0);
  const late = open.filter((b) => b.due_date < today);
  const todays = open.filter((b) => b.due_date === today);
  const [y, m, d] = today.split("-").map(Number);
  const week = new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
  const next7 = open.filter((b) => b.due_date > today && b.due_date <= week);
  const paid = bills.filter((b) => b.status === "paga");
  const cards = [
    { label: "Vencidas", count: late.length, value: sum(late), cls: late.length ? "border-red-500 text-red-700 dark:text-red-300" : "" },
    { label: "Vencem hoje", count: todays.length, value: sum(todays), cls: todays.length ? "border-orange-500 text-orange-700 dark:text-orange-300" : "" },
    { label: "Próximos 7 dias", count: next7.length, value: sum(next7), cls: "" },
    { label: "A pagar no mês", count: bills.filter((b) => b.status === "aberta").length, value: sum(bills.filter((b) => b.status === "aberta")), cls: "" },
    { label: "Pago no mês", count: paid.length, value: paid.reduce((s, b) => s + (b.paid_amount ?? 0), 0), cls: "text-emerald-700 dark:text-emerald-300" },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {cards.map((c) => (
        <div key={c.label} className={`rounded-lg border bg-card p-3 ${c.cls}`}>
          <p className="text-xs font-semibold">{c.label}</p>
          <p className="text-base font-medium tabular-nums">{brl(c.value)}</p>
          <p className="text-[11px] text-muted-foreground">{c.count} conta(s)</p>
        </div>
      ))}
    </div>
  );
}

function TemplateDialog({ tpl, categories }: { tpl?: PayableTemplate; categories: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const { isPending, run } = useAction();
  const [name, setName] = useState(tpl?.name ?? "");
  const [group, setGroup] = useState<PayableGroup>(tpl?.group_code ?? "consumo");
  const [categoryId, setCategoryId] = useState(tpl?.category_id ?? "");
  const [amount, setAmount] = useState(tpl ? String(tpl.expected_amount).replace(".", ",") : "");
  const [dueDay, setDueDay] = useState(String(tpl?.due_day ?? 10));
  const [dueMonth, setDueMonth] = useState(tpl?.due_month ? String(tpl.due_month) : "");
  const [rule, setRule] = useState<CompetenceRule>(tpl?.competence_rule ?? "mes_anterior");
  const [doc, setDoc] = useState(tpl?.beneficiary_document ?? "");
  const [pix, setPix] = useState(tpl?.pix_key ?? "");
  const [notes, setNotes] = useState(tpl?.notes ?? "");
  const [active, setActive] = useState(tpl?.active ?? true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          tpl ? (
            <Button variant="ghost" size="icon-sm">
              <Pencil size={14} />
            </Button>
          ) : (
            <Button size="sm">
              <Plus size={14} /> Nova conta recorrente
            </Button>
          )
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tpl ? "Editar conta recorrente" : "Nova conta recorrente"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <Label>Nome</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Grupo</Label>
              <select className={selectCls} value={group} onChange={(e) => setGroup(e.target.value as PayableGroup)}>
                {GROUP_ORDER.map((g) => (
                  <option key={g} value={g}>
                    {GROUP_LABELS[g]}
                  </option>
                ))}
              </select>
            </div>
            {group !== "distribuicao" && (
              <div className="space-y-1.5">
                <Label>Categoria de despesa</Label>
                <select className={selectCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">Escolha…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>Valor previsto (R$)</Label>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Dia do vencimento</Label>
              <Input type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Mês (só se for anual)</Label>
              <select className={selectCls} value={dueMonth} onChange={(e) => setDueMonth(e.target.value)}>
                <option value="">Todo mês</option>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={String(i + 1)}>
                    {String(i + 1).padStart(2, "0")}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Competência (mês do resultado)</Label>
            <select className={selectCls} value={rule} onChange={(e) => setRule(e.target.value as CompetenceRule)}>
              {(Object.keys(COMPETENCE_RULE_LABELS) as CompetenceRule[]).map((r) => (
                <option key={r} value={r}>
                  {COMPETENCE_RULE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>CPF/CNPJ de quem recebe (opcional)</Label>
              <Input value={doc} onChange={(e) => setDoc(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Chave Pix (opcional)</Label>
              <Input value={pix} onChange={(e) => setPix(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Observação</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} /> Ativa (gera a conta todo mês)
          </label>
        </div>
        <DialogFooter>
          <Button
            disabled={isPending}
            onClick={() =>
              run(
                () =>
                  saveTemplate({
                    id: tpl?.id,
                    name,
                    groupCode: group,
                    categoryId: categoryId || null,
                    expectedAmount: num(amount),
                    dueDay: Number(dueDay),
                    dueMonth: dueMonth ? Number(dueMonth) : null,
                    competenceRule: rule,
                    beneficiaryDocument: doc,
                    pixKey: pix,
                    notes,
                    active,
                  }),
                "Conta recorrente salva.",
                () => setOpen(false)
              )
            }
          >
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccountDialog({ acc }: { acc?: PaymentAccount }) {
  const [open, setOpen] = useState(false);
  const { isPending, run } = useAction();
  const [name, setName] = useState(acc?.name ?? "");
  const [kind, setKind] = useState<PaymentAccount["kind"]>(acc?.kind ?? "banco");
  const [active, setActive] = useState(acc?.active ?? true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          acc ? (
            <Button variant="ghost" size="icon-sm">
              <Pencil size={14} />
            </Button>
          ) : (
            <Button size="sm" variant="outline">
              <Plus size={14} /> Nova
            </Button>
          )
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{acc ? "Editar conta de pagamento" : "Nova conta de pagamento"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Nome (ex.: Banco do Brasil, Inter, Caixa da pousada)</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Tipo</Label>
            <select className={selectCls} value={kind} onChange={(e) => setKind(e.target.value as PaymentAccount["kind"])}>
              <option value="banco">Conta bancária</option>
              <option value="caixa">Dinheiro (caixa)</option>
              <option value="cartao">Cartão de crédito</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} /> Ativa
          </label>
        </div>
        <DialogFooter>
          <Button disabled={isPending} onClick={() => run(() => savePaymentAccount({ id: acc?.id, name, kind, active }), "Salvo.", () => setOpen(false))}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StaffDialog({ person }: { person?: ProvisionStaff }) {
  const [open, setOpen] = useState(false);
  const { isPending, run } = useAction();
  const [name, setName] = useState(person?.name ?? "");
  const [salary, setSalary] = useState(person ? String(person.salary).replace(".", ",") : "");
  const [active, setActive] = useState(person?.active ?? true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          person ? (
            <Button variant="ghost" size="icon-sm">
              <Pencil size={14} />
            </Button>
          ) : (
            <Button size="sm" variant="outline">
              <Plus size={14} /> Novo funcionário
            </Button>
          )
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{person ? "Editar salário" : "Novo funcionário"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Nome</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Salário mensal cheio (R$)</Label>
            <Input inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} /> Entra na provisão (funcionário ativo)
          </label>
        </div>
        <DialogFooter>
          <Button disabled={isPending} onClick={() => run(() => saveProvisionStaff({ id: person?.id, name, salary: num(salary), active }), "Salvo.", () => setOpen(false))}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PayablesPanel({ screen, today, canEdit }: { screen: PayablesScreen; today: string; canEdit: boolean }) {
  const [view, setView] = useState<"data" | "grupo">("data");
  const { bills, overdue, templates, accounts, staff, categories } = screen;
  const salaryTotal = staff.filter((s) => s.active).reduce((s, p) => s + p.salary, 0);
  const prov = monthlyProvisions("2027-01", salaryTotal);

  return (
    <div className="space-y-6">
      <Summary bills={bills} overdue={overdue} today={today} />

      {overdue.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-heading text-lg text-red-700 dark:text-red-300">Vencidas de meses anteriores</h3>
          {overdue.map((b) => (
            <BillRow key={b.id} bill={b} today={today} canEdit={canEdit} accounts={accounts} showGroup />
          ))}
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-heading text-lg mr-auto">Contas do mês</h3>
          <Button size="sm" variant={view === "data" ? "default" : "outline"} onClick={() => setView("data")}>
            Por data
          </Button>
          <Button size="sm" variant={view === "grupo" ? "default" : "outline"} onClick={() => setView("grupo")}>
            Por grupo
          </Button>
        </div>
        {bills.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma conta com vencimento neste mês.</p>}
        {view === "data"
          ? bills.map((b) => <BillRow key={b.id} bill={b} today={today} canEdit={canEdit} accounts={accounts} showGroup />)
          : GROUP_ORDER.map((g) => {
              const list = bills.filter((b) => b.group_code === g);
              if (list.length === 0) return null;
              const total = list.reduce((s, b) => s + (b.status === "paga" ? (b.paid_amount ?? 0) : b.status === "aberta" ? b.expected_amount : 0), 0);
              return (
                <div key={g} className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex justify-between text-sm font-semibold">
                    <span>{GROUP_LABELS[g]}</span>
                    <span className="tabular-nums">{brl(total)}</span>
                  </div>
                  {list.map((b) => (
                    <BillRow key={b.id} bill={b} today={today} canEdit={canEdit} accounts={accounts} showGroup={false} />
                  ))}
                </div>
              );
            })}
      </section>

      <section className="space-y-2 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-heading text-lg mr-auto">Contas cadastradas</h3>
          {canEdit && <TemplateDialog categories={categories} />}
        </div>
        <p className="text-xs text-muted-foreground">
          Cada conta cadastrada gera sozinha a conta de cada mês (mês corrente e o seguinte), com o valor previsto — que passa a ser o último valor pago.
        </p>
        {GROUP_ORDER.map((g) => {
          const list = templates.filter((t) => t.group_code === g);
          if (list.length === 0) return null;
          return (
            <div key={g} className="pt-2">
              <p className="text-sm font-semibold">{GROUP_LABELS[g]}</p>
              {list.map((t) => (
                <div key={t.id} className={`flex items-center gap-2 border-b border-border/60 py-1.5 text-sm ${t.active ? "" : "opacity-50"}`}>
                  <div className="min-w-0 flex-1">
                    <p>{t.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {brl(t.expected_amount)} · todo dia {t.due_day}
                      {t.due_month ? ` do mês ${String(t.due_month).padStart(2, "0")}` : ""} · {COMPETENCE_RULE_LABELS[t.competence_rule].toLowerCase()}
                      {t.category_name ? ` · ${t.category_name}` : ""}
                      {!t.active && " · desativada"}
                      {t.notes ? ` · ${t.notes}` : ""}
                    </p>
                  </div>
                  {canEdit && (
                    <>
                      <TemplateDialog tpl={t} categories={categories} />
                      <DeleteButton action={() => deleteTemplate(t.id)} />
                    </>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-2">
            <h3 className="font-heading text-lg mr-auto">De onde sai o dinheiro</h3>
            {canEdit && <AccountDialog />}
          </div>
          {accounts.map((a) => (
            <div key={a.id} className={`flex items-center gap-2 text-sm ${a.active ? "" : "opacity-50"}`}>
              <span className="flex-1">
                {a.name} <span className="text-xs text-muted-foreground">({a.kind === "banco" ? "banco" : a.kind === "caixa" ? "dinheiro" : "cartão"})</span>
              </span>
              {canEdit && <AccountDialog acc={a} />}
            </div>
          ))}
        </section>

        {canEdit ? (
        <section className="space-y-2 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-2">
            <h3 className="font-heading text-lg mr-auto">Salários para provisão de 13º e férias</h3>
            {canEdit && <StaffDialog />}
          </div>
          <p className="text-xs text-muted-foreground">
            Todo mês o resultado reconhece 1/12 do 13º (desde nov/2026) e 1/12 das férias com 1/3 (desde jan/2027), com FGTS de 8%, sobre a soma destes salários.
            Hoje: 13º {brl(prov.thirteenth)} e férias {brl(prov.vacation)} por mês.
          </p>
          {staff.map((s) => (
            <div key={s.id} className={`flex items-center gap-2 text-sm ${s.active ? "" : "opacity-50"}`}>
              <span className="flex-1">{s.name}</span>
              <span className="tabular-nums">{brl(s.salary)}</span>
              {canEdit && <StaffDialog person={s} />}
            </div>
          ))}
        </section>
        ) : (
          <p className="text-xs text-muted-foreground">
            Salários, encargos de pessoal e distribuição de lucros aparecem só para o administrador.
          </p>
        )}
      </div>
    </div>
  );
}
