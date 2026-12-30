"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/actions/authz";
import { addDaysKey, todayKey } from "@/lib/date";
import { ensurePayableBills } from "@/lib/payables-generate";
import { signExpenseReceiptUrl, uploadExpenseReceipt } from "@/lib/expense-receipts";
import {
  METHOD_LABELS,
  dueDateFor,
  lastDayOfMonth,
  type CompetenceRule,
  type PayableGroup,
  type PayableMethod,
  type ResultKind,
} from "@/lib/payables";

type Result = { error?: string; success?: boolean };

export interface PayableTemplate {
  id: string;
  name: string;
  group_code: PayableGroup;
  category_id: string | null;
  category_name: string | null;
  expected_amount: number;
  due_day: number;
  due_month: number | null;
  competence_rule: CompetenceRule;
  result_kind: ResultKind;
  beneficiary_document: string | null;
  pix_key: string | null;
  notes: string | null;
  active: boolean;
}

export interface PayableBill {
  id: string;
  template_id: string;
  name: string;
  group_code: PayableGroup;
  competence_month: string;
  competence_rule: CompetenceRule;
  due_date: string;
  expected_amount: number;
  status: "aberta" | "paga" | "cancelada";
  paid_on: string | null;
  paid_amount: number | null;
  payment_method: PayableMethod | null;
  payment_account_name: string | null;
  receipt_url: string | null;
  barcode: string | null;
  pix_copy_paste: string | null;
  notes: string | null;
}

export interface PaymentAccount {
  id: string;
  name: string;
  kind: "banco" | "caixa" | "cartao";
  active: boolean;
}

export interface ProvisionStaff {
  id: string;
  name: string;
  salary: number;
  active: boolean;
}

export interface PayablesScreen {
  month: string;
  bills: PayableBill[]; // contas que vencem no mês escolhido
  overdue: PayableBill[]; // abertas e vencidas de meses anteriores
  templates: PayableTemplate[];
  accounts: PaymentAccount[];
  staff: ProvisionStaff[];
  categories: { id: string; name: string }[];
}

const READ_ROLES = ["admin", "gerente_operacional"] as const;
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

function revalidate() {
  revalidatePath("/contabil", "layout");
}

const BILL_SELECT =
  "id, template_id, competence_month, due_date, expected_amount, status, paid_on, paid_amount, payment_method, receipt_storage_path, barcode, pix_copy_paste, notes, payable_templates(name, group_code, competence_rule), payment_accounts(name)";

type BillRow = {
  id: string;
  template_id: string;
  competence_month: string;
  due_date: string;
  expected_amount: number | string;
  status: PayableBill["status"];
  paid_on: string | null;
  paid_amount: number | string | null;
  payment_method: PayableMethod | null;
  receipt_storage_path: string | null;
  barcode: string | null;
  pix_copy_paste: string | null;
  notes: string | null;
  payable_templates: { name: string; group_code: PayableGroup; competence_rule: CompetenceRule } | { name: string; group_code: PayableGroup; competence_rule: CompetenceRule }[] | null;
  payment_accounts: { name: string } | { name: string }[] | null;
};

async function toBill(r: BillRow, isAdmin: boolean): Promise<PayableBill> {
  const t = one(r.payable_templates);
  return {
    id: r.id,
    template_id: r.template_id,
    name: t?.name ?? "",
    group_code: t?.group_code ?? "consumo",
    competence_month: r.competence_month,
    competence_rule: t?.competence_rule ?? "mes_anterior",
    due_date: r.due_date,
    expected_amount: Number(r.expected_amount),
    status: r.status,
    paid_on: r.paid_on,
    paid_amount: r.paid_amount === null ? null : Number(r.paid_amount),
    payment_method: r.payment_method,
    payment_account_name: one(r.payment_accounts)?.name ?? null,
    receipt_url: r.receipt_storage_path ? await signExpenseReceiptUrl(r.receipt_storage_path) : null,
    barcode: isAdmin ? r.barcode : null,
    pix_copy_paste: isAdmin ? r.pix_copy_paste : null,
    notes: r.notes,
  };
}

export async function getPayablesScreen(month: string): Promise<PayablesScreen | { error: string }> {
  const denied = await requireRole([...READ_ROLES]);
  if (denied) return { error: denied.error };
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Mês inválido." };
  const isAdmin = !(await requireRole(["admin"]));
  const db = createAdminClient(); // acesso já conferido acima
  await ensurePayableBills(db);

  const first = `${month}-01`;
  const last = `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}`;
  const [billsRes, overdueRes, tplRes, accRes, staffRes, catRes] = await Promise.all([
    db.from("payable_bills").select(BILL_SELECT).gte("due_date", first).lte("due_date", last).order("due_date"),
    db.from("payable_bills").select(BILL_SELECT).eq("status", "aberta").lt("due_date", first).order("due_date"),
    db
      .from("payable_templates")
      .select("id, name, group_code, category_id, expected_amount, due_day, due_month, competence_rule, result_kind, beneficiary_document, pix_key, notes, active, expense_categories(name)")
      .order("name"),
    db.from("payment_accounts").select("id, name, kind, active").order("name"),
    db.from("payroll_provision_staff").select("id, name, salary, active").order("name"),
    db.from("expense_categories").select("id, name, position").order("position"),
  ]);

  // O gerente não vê salários nem distribuição de lucros (pedido do proprietário): filtrado aqui, no servidor.
  const visible = (g: PayableGroup | undefined) => isAdmin || (g !== "pessoal" && g !== "distribuicao");
  const billRows = ((billsRes.data ?? []) as unknown as BillRow[]).filter((r) => visible(one(r.payable_templates)?.group_code));
  const overdueRows = ((overdueRes.data ?? []) as unknown as BillRow[]).filter((r) => visible(one(r.payable_templates)?.group_code));
  return {
    month,
    bills: await Promise.all(billRows.map((r) => toBill(r, isAdmin))),
    overdue: await Promise.all(overdueRows.map((r) => toBill(r, isAdmin))),
    templates: (tplRes.data ?? []).filter((t) => visible(t.group_code as PayableGroup)).map((t) => ({
      id: t.id as string,
      name: t.name as string,
      group_code: t.group_code as PayableGroup,
      category_id: (t.category_id as string | null) ?? null,
      category_name: one(t.expense_categories as { name: string } | { name: string }[] | null)?.name ?? null,
      expected_amount: Number(t.expected_amount),
      due_day: Number(t.due_day),
      due_month: (t.due_month as number | null) ?? null,
      competence_rule: t.competence_rule as CompetenceRule,
      result_kind: t.result_kind as ResultKind,
      beneficiary_document: isAdmin ? ((t.beneficiary_document as string | null) ?? null) : null,
      pix_key: isAdmin ? ((t.pix_key as string | null) ?? null) : null,
      notes: (t.notes as string | null) ?? null,
      active: !!t.active,
    })),
    accounts: (accRes.data ?? []) as PaymentAccount[],
    staff: (isAdmin ? staffRes.data ?? [] : []).map((s) => ({ id: s.id as string, name: s.name as string, salary: Number(s.salary), active: !!s.active })),
    categories: (catRes.data ?? []).map((c) => ({ id: c.id as string, name: c.name as string })),
  };
}

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

const METHODS = Object.keys(METHOD_LABELS) as PayableMethod[];

// Registra o pagamento: a conta fica paga e nasce a despesa (data = pagamento; competência = mês da conta).
export async function payPayableBill(form: FormData): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const billId = String(form.get("billId") ?? "");
  const paidOn = String(form.get("paidOn") ?? "");
  const amount = Math.round(Number(String(form.get("amount") ?? "").replace(",", ".")) * 100) / 100;
  const method = String(form.get("method") ?? "") as PayableMethod;
  const accountId = String(form.get("accountId") ?? "") || null;
  const notes = String(form.get("notes") ?? "").trim() || null;
  const file = form.get("receipt");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return { error: "Informe a data do pagamento." };
  if (paidOn > todayKey()) return { error: "A data do pagamento não pode ser no futuro." };
  if (!(amount >= 0) || !Number.isFinite(amount)) return { error: "Valor pago inválido." };
  if (!METHODS.includes(method)) return { error: "Escolha a forma de pagamento." };

  const db = createAdminClient();
  const { data: bill } = await db
    .from("payable_bills")
    .select("id, status, competence_month, due_date, template_id, payable_templates(name, category_id, competence_rule, result_kind)")
    .eq("id", billId)
    .maybeSingle();
  if (!bill) return { error: "Conta não encontrada." };
  if (bill.status !== "aberta") return { error: "Esta conta não está em aberto." };
  const t = one(bill.payable_templates as unknown as { name: string; category_id: string | null; competence_rule: CompetenceRule; result_kind: ResultKind } | null);
  if (!t) return { error: "Molde da conta não encontrado." };

  const userId = await currentUserId();
  const comp = bill.competence_month as string;
  const compLabel = `${comp.slice(5, 7)}/${comp.slice(0, 4)}`;
  const { data: p, error: pErr } = await db
    .from("purchases")
    .insert({
      date: paidOn,
      supplier_name: t.name,
      total_amount: amount,
      payment_method: METHOD_LABELS[method],
      source: "conta_recorrente",
      notes,
      created_by: userId,
    })
    .select("id")
    .single();
  if (pErr || !p) return { error: pErr?.message ?? "Não foi possível registrar a despesa." };

  const isRateio = t.competence_rule === "rateio_12";
  const { error: lErr } = await db.from("purchase_lines").insert({
    purchase_id: p.id,
    category_id: t.category_id,
    description: isRateio ? `${t.name} (rateado no ano de ${comp.slice(0, 4)})` : `${t.name} (competência ${compLabel})`,
    quantity: 1,
    amount,
    competence_date: isRateio ? `${comp.slice(0, 4)}-01-01` : comp,
    competence_months: isRateio ? 12 : 1,
    result_kind: t.result_kind,
    payable_template_id: bill.template_id,
  });
  if (lErr) {
    await db.from("purchases").delete().eq("id", p.id);
    return { error: lErr.message };
  }

  let receiptPath: string | null = null;
  if (file instanceof File && file.size > 0) {
    try {
      receiptPath = await uploadExpenseReceipt(`payables/${billId}`, file);
      await db.from("purchases").update({ receipt_storage_path: receiptPath }).eq("id", p.id);
    } catch {
      receiptPath = null; // o pagamento continua registrado; o comprovante pode ser anexado depois
    }
  }

  const { data: claimed, error: bErr } = await db
    .from("payable_bills")
    .update({
      status: "paga",
      paid_on: paidOn,
      paid_amount: amount,
      payment_method: method,
      payment_account_id: accountId,
      receipt_storage_path: receiptPath,
      notes,
      purchase_id: p.id,
      paid_by: userId,
      paid_at: new Date().toISOString(),
    })
    .eq("id", billId)
    .eq("status", "aberta")
    .select("id");
  if (bErr || !claimed?.length) {
    await db.from("purchases").delete().eq("id", p.id);
    return { error: bErr?.message ?? "Esta conta já foi paga ou alterada por outra pessoa. Recarregue a tela." };
  }

  // O valor pago vira o previsto das próximas contas deste molde (contas de consumo mudam todo mês).
  await db.from("payable_templates").update({ expected_amount: amount }).eq("id", bill.template_id);
  await db
    .from("payable_bills")
    .update({ expected_amount: amount })
    .eq("template_id", bill.template_id)
    .eq("status", "aberta")
    .gt("due_date", bill.due_date as string);

  revalidate();
  return { success: true };
}

// Desfaz um pagamento registrado por engano (apaga a despesa gerada), até 30 dias depois do fim do mês do pagamento.
export async function undoPayablePayment(billId: string): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const db = createAdminClient();
  const { data: bill } = await db.from("payable_bills").select("id, status, paid_on, purchase_id").eq("id", billId).maybeSingle();
  if (!bill || bill.status !== "paga") return { error: "Esta conta não está paga." };
  const { data: settings } = await db.from("expense_settings").select("late_window_days").eq("id", true).maybeSingle();
  const paidMonth = (bill.paid_on as string).slice(0, 7);
  const limit = addDaysKey(`${paidMonth}-${String(lastDayOfMonth(paidMonth)).padStart(2, "0")}`, settings?.late_window_days ?? 30);
  if (todayKey() > limit) return { error: "O prazo para desfazer este pagamento já passou." };
  if (bill.purchase_id) {
    const { error } = await db.from("purchases").delete().eq("id", bill.purchase_id as string);
    if (error) return { error: error.message };
  }
  const { error } = await db
    .from("payable_bills")
    .update({
      status: "aberta",
      paid_on: null,
      paid_amount: null,
      payment_method: null,
      payment_account_id: null,
      receipt_storage_path: null,
      purchase_id: null,
      paid_by: null,
      paid_at: null,
    })
    .eq("id", billId);
  if (error) return { error: error.message };
  revalidate();
  return { success: true };
}

// "Não haverá esta conta neste mês" (tira a previsão do resultado) — e o contrário.
export async function setPayableBillCancelled(billId: string, cancelled: boolean): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const db = createAdminClient();
  const { error } = await db
    .from("payable_bills")
    .update({ status: cancelled ? "cancelada" : "aberta" })
    .eq("id", billId)
    .eq("status", cancelled ? "aberta" : "cancelada");
  if (error) return { error: error.message };
  revalidate();
  return { success: true };
}

// Ajusta a conta do mês antes de pagar: vencimento, valor previsto, código do boleto/Pix, observação.
export async function updatePayableBill(input: {
  billId: string;
  dueDate: string;
  expectedAmount: number;
  barcode: string;
  pixCopyPaste: string;
  notes: string;
}): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) return { error: "Data de vencimento inválida." };
  if (!(input.expectedAmount >= 0)) return { error: "Valor previsto inválido." };
  const db = createAdminClient();
  const { error } = await db
    .from("payable_bills")
    .update({
      due_date: input.dueDate,
      expected_amount: Math.round(input.expectedAmount * 100) / 100,
      barcode: input.barcode.trim() || null,
      pix_copy_paste: input.pixCopyPaste.trim() || null,
      notes: input.notes.trim() || null,
    })
    .eq("id", input.billId)
    .eq("status", "aberta");
  if (error) return { error: error.message };
  revalidate();
  return { success: true };
}

export interface TemplateInput {
  id?: string;
  name: string;
  groupCode: PayableGroup;
  categoryId: string | null;
  expectedAmount: number;
  dueDay: number;
  dueMonth: number | null;
  competenceRule: CompetenceRule;
  beneficiaryDocument: string;
  pixKey: string;
  notes: string;
  active: boolean;
}

export async function saveTemplate(input: TemplateInput): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const name = input.name.trim();
  if (!name) return { error: "Informe o nome da conta." };
  if (!(input.dueDay >= 1 && input.dueDay <= 31)) return { error: "Dia de vencimento inválido." };
  if (input.dueMonth !== null && !(input.dueMonth >= 1 && input.dueMonth <= 12)) return { error: "Mês de vencimento inválido." };
  const isDistribution = input.groupCode === "distribuicao";
  if (!isDistribution && !input.categoryId) return { error: "Escolha a categoria de despesa (ela define o rateio no resultado)." };
  const row = {
    name,
    group_code: input.groupCode,
    category_id: isDistribution ? null : input.categoryId,
    expected_amount: Math.max(0, Math.round(input.expectedAmount * 100) / 100),
    due_day: input.dueDay,
    due_month: input.dueMonth,
    competence_rule: input.competenceRule,
    result_kind: isDistribution ? "distribuicao" : "despesa",
    beneficiary_document: input.beneficiaryDocument.trim() || null,
    pix_key: input.pixKey.trim() || null,
    notes: input.notes.trim() || null,
    active: input.active,
  };
  const db = createAdminClient();
  let previousDueDay: number | null = null;
  if (input.id) {
    const { data: prev, error: prevErr } = await db.from("payable_templates").select("due_day").eq("id", input.id).maybeSingle();
    if (prevErr) return { error: prevErr.message };
    previousDueDay = prev ? Number(prev.due_day) : null;
  }
  const { error } = input.id
    ? await db.from("payable_templates").update(row).eq("id", input.id)
    : await db.from("payable_templates").insert({ ...row, forecast_from: `${todayKey().slice(0, 7)}-01` });
  if (error) return { error: error.message };
  if (input.id) {
    // Contas ainda em aberto acompanham o novo valor previsto e, se o dia mudou, o novo dia de vencimento
    // (no mesmo mês em que já vencem).
    const dueDayChanged = previousDueDay !== null && previousDueDay !== input.dueDay;
    const { data: openBills, error: openErr } = await db
      .from("payable_bills")
      .select("id, due_date")
      .eq("template_id", input.id)
      .eq("status", "aberta");
    if (openErr) return { error: openErr.message };
    for (const b of openBills ?? []) {
      const patch: { expected_amount: number; due_date?: string } = { expected_amount: row.expected_amount };
      if (dueDayChanged) patch.due_date = dueDateFor(String(b.due_date).slice(0, 7), input.dueDay);
      const { error: upErr } = await db.from("payable_bills").update(patch).eq("id", b.id);
      if (upErr) return { error: upErr.message };
    }
  }
  await ensurePayableBills(db);
  revalidate();
  return { success: true };
}

// Excluir só é possível se o molde nunca teve conta paga; senão, desative.
export async function deleteTemplate(id: string): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const db = createAdminClient();
  const { count } = await db.from("payable_bills").select("id", { count: "exact", head: true }).eq("template_id", id).eq("status", "paga");
  if ((count ?? 0) > 0) return { error: "Esta conta já tem pagamentos registrados: desative em vez de excluir." };
  const { error } = await db.from("payable_templates").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidate();
  return { success: true };
}

export async function savePaymentAccount(input: { id?: string; name: string; kind: PaymentAccount["kind"]; active: boolean }): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const name = input.name.trim();
  if (!name) return { error: "Informe o nome." };
  const db = createAdminClient();
  const row = { name, kind: input.kind, active: input.active };
  const { error } = input.id ? await db.from("payment_accounts").update(row).eq("id", input.id) : await db.from("payment_accounts").insert(row);
  if (error) return { error: error.message };
  revalidate();
  return { success: true };
}

export async function saveProvisionStaff(input: { id?: string; name: string; salary: number; active: boolean }): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  const name = input.name.trim();
  if (!name) return { error: "Informe o nome." };
  if (!(input.salary >= 0)) return { error: "Salário inválido." };
  const db = createAdminClient();
  const row = { name, salary: Math.round(input.salary * 100) / 100, active: input.active };
  const { error } = input.id
    ? await db.from("payroll_provision_staff").update(row).eq("id", input.id)
    : await db.from("payroll_provision_staff").insert(row);
  if (error) return { error: error.message };
  revalidate();
  return { success: true };
}
