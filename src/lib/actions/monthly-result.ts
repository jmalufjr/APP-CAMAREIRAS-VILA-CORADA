"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/actions/authz";
import { addDaysKey, dateKeyInBrazil, nextDayBrasiliaUtcBoundary, startOfDayBrasiliaUtc, todayKey } from "@/lib/date";
import { SERVICE_CHARGE_RATE } from "@/lib/room-bills";
import { barShareFromQuantities, splitAmountByCenters } from "@/lib/expense-allocation";
import { linePortionForMonth, lineFirstMonth, monthlyProvisions } from "@/lib/payables";
import { isBeverageCategory } from "@/lib/poolbar-categories";
import type { CategoryRule, CenterCode } from "@/lib/expense-model-types";
import type { MonthlyResult, PendingRevenue, CategoryLine } from "@/lib/monthly-result-types";

type Result = { error?: string; success?: boolean };

const round2 = (v: number) => Math.round(v * 100) / 100;
// O gerente operacional só LÊ o resultado (aprovar receita/correção continua só do admin).
const READ_ROLES = ["admin", "gerente_operacional"] as const;

function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(last).padStart(2, "0")}` };
}

// O mês fecha no último dia; lançamentos valem automaticamente até a janela
// (padrão 30 dias). Depois disso, receita nova fica pendente de aprovação.
function windowEnd(last: string, windowDays: number) {
  return addDaysKey(last, windowDays);
}

interface BillInfo {
  id: string;
  status: string;
  closed_at: string | null;
  paid_at: string | null;
  service_charge_waived: boolean;
  guest_name_hint: string | null;
  room_id: string;
  cancelled_at: string | null;
  cancellation_reason: string | null;
}

export async function getMonthlyResult(month: string): Promise<MonthlyResult | { error: string }> {
  const denied = await requireRole([...READ_ROLES]);
  if (denied) return { error: denied.error };
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Mês inválido." };
  // O gerente vê só os totais: a lista de contas previstas (salários, distribuição de lucros…) é do admin.
  const isAdmin = !(await requireRole(["admin"]));

  // Acesso já conferido acima (admin ou gerente): as leituras usam o cliente do sistema, porque
  // algumas tabelas (como os indicadores da Stays) só o admin lê pelas regras do banco.
  const admin = createAdminClient();
  const supabase = admin;
  const { first, last } = monthBounds(month);
  const monthDate = first;
  const today = todayKey();

  const { data: settings } = await supabase.from("expense_settings").select("late_window_days, start_date").eq("id", true).single();
  const win = settings?.late_window_days ?? 30;
  const startDate = settings?.start_date ?? "2026-11-01";
  const limit = windowEnd(last, win);
  const windowClosed = today > limit;
  const monthClosed = today > last;

  // ---------- Hospedagem (Stays) ----------
  const { data: lodgingRows } = await supabase
    .from("indicator_month_channels")
    .select("revenue, commission_actual, paid_nights, paid_guest_nights")
    .eq("month", monthDate);
  const paidNights = (lodgingRows ?? []).reduce((s, r) => s + Number(r.paid_nights ?? 0), 0);
  const guestNights = (lodgingRows ?? []).reduce((s, r) => s + Number(r.paid_guest_nights ?? 0), 0);
  const liveGross = round2((lodgingRows ?? []).reduce((s, r) => s + Number(r.revenue), 0));
  const liveCommission = round2((lodgingRows ?? []).reduce((s, r) => s + Number(r.commission_actual), 0));

  let lodgingGross = liveGross;
  let lodgingCommission = liveCommission;
  let lodgingPending: { gross: number; commission: number } | null = null;
  if (windowClosed) {
    const { data: frozen } = await admin.from("lodging_month_freeze").select("gross, commission").eq("month", monthDate).maybeSingle();
    if (frozen) {
      lodgingGross = Number(frozen.gross);
      lodgingCommission = Number(frozen.commission);
      if (Math.abs(liveGross - lodgingGross) > 0.005 || Math.abs(liveCommission - lodgingCommission) > 0.005) {
        lodgingPending = { gross: round2(liveGross - lodgingGross), commission: round2(liveCommission - lodgingCommission) };
      }
    } else if ((lodgingRows ?? []).length > 0) {
      await admin.from("lodging_month_freeze").insert({ month: monthDate, gross: liveGross, commission: liveCommission });
    }
  }

  // ---------- Bar e frigobar (por data de lançamento) ----------
  const { data: approvals } = await supabase.from("revenue_approvals").select("bill_id, decision").eq("month", monthDate);
  const approvalByBill = new Map((approvals ?? []).map((a) => [a.bill_id as string, a.decision as string]));

  const fromTs = startOfDayBrasiliaUtc(first);
  const toTs = nextDayBrasiliaUtcBoundary(last);

  const { data: comandas } = await supabase
    .from("bar_comandas")
    .select(
      "id, bill_id, status, room_bills(id, room_id, status, closed_at, paid_at, service_charge_waived, guest_name_hint, cancelled_at, cancellation_reason), bar_comanda_items(quantity, price_snapshot, poolbar_items(category))"
    )
    .gte("created_at", fromTs)
    .lt("created_at", toTs)
    .neq("status", "cancelada");

  const { data: launches } = await supabase
    .from("minibar_launches")
    .select("bill_id, delta, unit_price, source, room_bills(id, room_id, status, closed_at, paid_at, service_charge_waived, guest_name_hint, cancelled_at, cancellation_reason)")
    .gte("launched_on", first)
    .lte("launched_on", last);

  // Contas canceladas como cortesia: as comandas ficaram canceladas (sem receita), mas o que foi consumido
  // continua valendo para a divisão bar × frigobar. As quantidades vêm do retrato guardado no cancelamento.
  const [{ data: courtesyBills }, { data: poolbarCats }] = await Promise.all([
    supabase.from("room_bills").select("cancellation_snapshot").eq("cancellation_reason", "cortesia"),
    supabase.from("poolbar_items").select("name, category"),
  ]);
  const categoryByName = new Map((poolbarCats ?? []).map((p) => [p.name as string, (p.category as string | null) ?? ""]));

  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

  // Situação da conta em relação ao mês: contada, a fechar, pendente de aprovação ou cancelada.
  function classify(bill: BillInfo | null): "contada" | "a_fechar" | "pendente" | "cancelada" {
    if (!bill) return "a_fechar";
    if (bill.status === "cancelada") return "cancelada";
    if (bill.status !== "fechada" && bill.status !== "paga") return "a_fechar";
    const closedAt = bill.closed_at ?? bill.paid_at;
    const closedDay = closedAt ? dateKeyInBrazil(closedAt) : today;
    if (closedDay <= limit) return "contada";
    const d = approvalByBill.get(bill.id);
    if (d === "aprovada") return "contada";
    if (d === "cancelada") return "cancelada";
    return "pendente";
  }

  const bar = { items: 0, service: 0, toClose: 0 };
  const frigobar = { total: 0, toClose: 0 };
  const pendingMap = new Map<string, PendingRevenue>();
  let barBeverageQty = 0;
  let minibarQty = 0;

  function addPending(bill: BillInfo, kind: "bar" | "frigobar", amount: number) {
    const key = `${bill.id}:${kind}`;
    const cur = pendingMap.get(key);
    if (cur) cur.amount = round2(cur.amount + amount);
    else
      pendingMap.set(key, {
        bill_id: bill.id,
        kind,
        amount: round2(amount),
        guest: bill.guest_name_hint,
        closed_day: bill.closed_at ? dateKeyInBrazil(bill.closed_at) : null,
      });
  }

  type ComandaRow = {
    bill_id: string;
    room_bills: BillInfo | BillInfo[] | null;
    bar_comanda_items: { quantity: number; price_snapshot: number | string; poolbar_items: { category: string | null } | { category: string | null }[] | null }[];
  };
  for (const c of (comandas ?? []) as unknown as ComandaRow[]) {
    const bill = one(c.room_bills);
    let sub = 0;
    for (const it of c.bar_comanda_items) {
      const v = it.quantity * Number(it.price_snapshot);
      sub += v;
      const cat = one(it.poolbar_items)?.category ?? "";
      if (isBeverageCategory(cat)) barBeverageQty += it.quantity;
    }
    const service = bill?.service_charge_waived ? 0 : sub * SERVICE_CHARGE_RATE;
    const state = classify(bill);
    if (state === "contada") {
      bar.items += sub;
      bar.service += service;
    } else if (state === "a_fechar") bar.toClose += sub + service;
    else if (state === "pendente" && bill) addPending(bill, "bar", sub + service);
  }

  type SnapComanda = { created_at: string | null; items: { item: string; quantity: number | string }[] };
  for (const b of (courtesyBills ?? []) as { cancellation_snapshot: { comandas?: SnapComanda[] } | null }[]) {
    for (const c of b.cancellation_snapshot?.comandas ?? []) {
      if (!c.created_at || c.created_at < fromTs || c.created_at >= toTs) continue;
      for (const it of c.items) if (isBeverageCategory(categoryByName.get(it.item) ?? "")) barBeverageQty += Number(it.quantity);
    }
  }

  type LaunchRow = { delta: number; unit_price: number | string; source: string | null; room_bills: BillInfo | BillInfo[] | null };
  for (const l of (launches ?? []) as unknown as LaunchRow[]) {
    const bill = one(l.room_bills);
    // Conta cancelada: nunca é receita. Na cortesia o consumo aconteceu (vale para a divisão bar × frigobar);
    // quando o hóspede não consumiu, nada dela conta.
    if (bill?.cancelled_at) {
      if (bill.cancellation_reason === "cortesia" && l.source !== "cancelamento") minibarQty += l.delta;
      continue;
    }
    const v = l.delta * Number(l.unit_price);
    minibarQty += l.delta;
    const state = classify(bill);
    if (state === "contada") frigobar.total += v;
    else if (state === "a_fechar") frigobar.toClose += v;
    else if (state === "pendente" && bill) addPending(bill, "frigobar", v);
  }

  // ---------- Despesas (rateio no tempo e entre centros) ----------
  const [{ data: cats }, { data: catCenters }, { data: ingredients }] = await Promise.all([
    supabase.from("expense_categories").select("id, name, consumption_days, rule"),
    supabase.from("expense_category_centers").select("category_id, center_code, pct"),
    supabase.from("ingredients").select("id, bar_pct, split_mode, consumption_days"),
  ]);
  const catMap = new Map((cats ?? []).map((c) => [c.id as string, c]));
  const ingMap = new Map((ingredients ?? []).map((i) => [i.id as string, Number(i.bar_pct)]));
  const ingDays = new Map((ingredients ?? []).map((i) => [i.id as string, Number(i.consumption_days)]));
  const ingBarFrigobar = new Set((ingredients ?? []).filter((i) => i.split_mode === "bar_frigobar").map((i) => i.id as string));

  // Regime de competência: uma conta paga depois do fim do mês (ex.: salário de dezembro pago em 05/01)
  // ainda pertence ao mês de competência — por isso não há limite superior na data do pagamento.
  const { data: lines } = await supabase
    .from("purchase_lines")
    .select("category_id, ingredient_id, amount, is_asset, competence_date, competence_months, result_kind, payable_template_id, purchases!inner(date, status)")
    .eq("is_asset", false)
    .eq("purchases.status", "registrada")
    .gte("purchases.date", startDate);

  const barShare = barShareFromQuantities(barBeverageQty, Math.max(0, minibarQty));
  const centers: CenterCode[] = ["hospedagem", "bar", "cafe", "frigobar"];
  const expByCenter: Record<CenterCode, number> = { hospedagem: 0, bar: 0, cafe: 0, frigobar: 0 };
  const catByCenter: Record<CenterCode, Map<string, number>> = {
    hospedagem: new Map(),
    bar: new Map(),
    cafe: new Map(),
    frigobar: new Map(),
  };
  let taxes = 0;

  type CatRow = { id: string; name: string; consumption_days: number; rule: string };
  // Soma uma parcela de despesa nos centros (ou nos impostos), pelo rateio da categoria.
  function addExpense(cat: CatRow, portion: number, label: string, ingredientId: string | null, taxLabel?: string) {
    const rule = cat.rule as CategoryRule;
    if (rule === "nao_alocavel") {
      taxes += portion;
      if (taxLabel) taxLines.set(taxLabel, (taxLines.get(taxLabel) ?? 0) + portion);
      return;
    }
    const split = splitAmountByCenters(
      {
        amount: portion,
        rule,
        fixedCenters: (catCenters ?? [])
          .filter((x) => x.category_id === cat.id)
          .map((x) => ({ center_code: x.center_code as CenterCode, pct: Number(x.pct) })),
        ingredientBarPct: ingredientId ? (ingMap.get(ingredientId) ?? null) : null,
        ingredientBarFrigobar: !!ingredientId && ingBarFrigobar.has(ingredientId),
      },
      barShare
    );
    for (const c of centers) {
      const v = split[c] ?? 0;
      if (!v) continue;
      expByCenter[c] += v;
      catByCenter[c].set(label, (catByCenter[c].get(label) ?? 0) + v);
    }
  }

  const taxLines = new Map<string, number>();
  let distributionsPaid = 0;
  const startMonth = startDate.slice(0, 7);

  type LineRow = {
    category_id: string | null;
    ingredient_id: string | null;
    amount: number | string;
    competence_date: string | null;
    competence_months: number | null;
    result_kind: string | null;
    purchases: { date: string } | { date: string }[];
  };
  for (const l of (lines ?? []) as unknown as LineRow[]) {
    const kind = l.result_kind ?? "despesa";
    // Pagamento de 13º/férias: já entrou no resultado mês a mês pela provisão.
    if (kind === "provisao_13" || kind === "provisao_ferias") continue;
    const purchaseDate = one(l.purchases)!.date;
    if (lineFirstMonth({ competence_date: l.competence_date, purchaseDate }) < startMonth) continue;
    const cat = l.category_id ? (catMap.get(l.category_id) as CatRow | undefined) : undefined;
    // Alimentos ligados a um item cadastrado usam o prazo de consumo do próprio item.
    const days = !cat ? 1 : cat.rule === "alimentos" && l.ingredient_id ? (ingDays.get(l.ingredient_id) ?? cat.consumption_days) : cat.consumption_days;
    const portion = linePortionForMonth(
      { amount: Number(l.amount), competence_date: l.competence_date, competence_months: l.competence_months, purchaseDate, consumptionDays: days },
      month
    );
    if (!portion) continue;
    if (kind === "distribuicao") {
      distributionsPaid += portion;
      continue;
    }
    if (!cat) continue;
    addExpense(cat, portion, cat.name, l.ingredient_id);
  }

  // ---------- Provisão de 13º e férias (com FGTS), pelos salários cadastrados ----------
  const { data: staff } = await supabase.from("payroll_provision_staff").select("salary").eq("active", true);
  const salaryTotal = (staff ?? []).reduce((s, r) => s + Number(r.salary), 0);
  const provisions = monthlyProvisions(month, salaryTotal);
  const payrollCat = (cats ?? []).find((c) => c.name === "Despesas de pessoal operacional") as CatRow | undefined;
  if (payrollCat) {
    if (provisions.thirteenth > 0) addExpense(payrollCat, provisions.thirteenth, "Provisão de 13º salário (com FGTS)", null);
    if (provisions.vacation > 0) addExpense(payrollCat, provisions.vacation, "Provisão de férias (com FGTS)", null);
  }

  // ---------- Previsão das contas recorrentes ainda não pagas ----------
  // Enquanto a conta da competência não foi paga, o resultado do mês usa o valor previsto.
  const forecastItems: { name: string; amount: number; kind: "despesa" | "distribuicao" }[] = [];
  let distributionsForecast = 0;
  if (month <= today.slice(0, 7)) {
    const [{ data: templates }, { data: covered }, { data: monthBills }] = await Promise.all([
      supabase
        .from("payable_templates")
        .select("id, name, category_id, expected_amount, competence_rule, result_kind, forecast_from, active")
        .eq("active", true),
      supabase
        .from("purchase_lines")
        .select("payable_template_id, purchases!inner(status)")
        .not("payable_template_id", "is", null)
        .eq("competence_date", first)
        .neq("purchases.status", "cancelada"),
      supabase.from("payable_bills").select("template_id, status, expected_amount").eq("competence_month", first),
    ]);
    const coveredIds = new Set((covered ?? []).map((c) => c.payable_template_id as string));
    const billByTemplate = new Map((monthBills ?? []).map((b) => [b.template_id as string, b]));
    for (const t of templates ?? []) {
      if (t.competence_rule === "rateio_12") continue;
      if (t.result_kind !== "despesa" && t.result_kind !== "distribuicao") continue;
      if ((t.forecast_from as string).slice(0, 7) > month) continue;
      if (coveredIds.has(t.id as string)) continue;
      const bill = billByTemplate.get(t.id as string);
      if (bill && bill.status !== "aberta") continue; // paga (já está nas despesas) ou "não haverá neste mês"
      const amount = round2(Number(bill?.expected_amount ?? t.expected_amount));
      if (amount <= 0) continue;
      if (t.result_kind === "distribuicao") {
        distributionsForecast += amount;
        forecastItems.push({ name: t.name as string, amount, kind: "distribuicao" });
        continue;
      }
      const cat = t.category_id ? (catMap.get(t.category_id as string) as CatRow | undefined) : undefined;
      if (!cat) continue;
      forecastItems.push({ name: t.name as string, amount, kind: "despesa" });
      addExpense(cat, amount, `${cat.name} (previsto)`, null, `${cat.name} (previsto)`);
    }
  }

  const revenueByCenter: Record<CenterCode, number> = {
    hospedagem: round2(lodgingGross - lodgingCommission),
    bar: round2(bar.items + bar.service),
    cafe: 0,
    frigobar: round2(frigobar.total),
  };

  const byCenter = centers.map((c) => {
    const expenses = round2(expByCenter[c]);
    const categories: CategoryLine[] = [...catByCenter[c].entries()]
      .map(([name, amount]) => ({ name, amount: round2(amount) }))
      .sort((a, b) => b.amount - a.amount);
    return { center: c, revenue: revenueByCenter[c], expenses, result: round2(revenueByCenter[c] - expenses), categories };
  });

  const totalRevenue = round2(byCenter.reduce((s, c) => s + c.revenue, 0));
  const totalExpenses = round2(byCenter.reduce((s, c) => s + c.expenses, 0));

  const lateCount = await supabase
    .from("purchases")
    .select("id", { count: "exact", head: true })
    .gte("date", first)
    .lte("date", last)
    .eq("posted_after_close", true)
    .eq("status", "registrada");

  return {
    month,
    monthClosed,
    windowEnd: limit,
    windowClosed,
    lodging: {
      gross: lodgingGross,
      commission: lodgingCommission,
      net: round2(lodgingGross - lodgingCommission),
      pendingDiff: lodgingPending,
    },
    bar: { items: round2(bar.items), service: round2(bar.service), total: round2(bar.items + bar.service), toClose: round2(bar.toClose) },
    frigobar: { total: round2(frigobar.total), toClose: round2(frigobar.toClose) },
    byCenter,
    taxes: round2(taxes),
    totalRevenue,
    totalExpenses,
    totalBeforeTaxes: round2(totalRevenue - totalExpenses),
    operatingResult: round2(totalRevenue - totalExpenses - taxes),
    taxLines: [...taxLines.entries()].map(([name, amount]) => ({ name, amount: round2(amount) })),
    provisions,
    forecast: {
      total: round2(forecastItems.reduce((s, i) => s + i.amount, 0)),
      count: forecastItems.length,
      items: isAdmin ? forecastItems.sort((a, b) => b.amount - a.amount) : [],
    },
    distributions: {
      paid: round2(distributionsPaid),
      forecast: round2(distributionsForecast),
      total: round2(distributionsPaid + distributionsForecast),
    },
    resultAfterDistributions: round2(totalRevenue - totalExpenses - taxes - distributionsPaid - distributionsForecast),
    pendingRevenue: [...pendingMap.values()],
    lateExpensesCount: lateCount.count ?? 0,
    barShare,
    breakfast: { paidNights, guestNights },
  };
}

// Admin aprova ou cancela uma receita que chegou depois da janela de 30 dias.
export async function decideLateRevenue(billId: string, month: string, decision: "aprovada" | "cancelada"): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Mês inválido." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("revenue_approvals")
    .upsert({ bill_id: billId, month: `${month}-01`, decision, decided_by: user?.id ?? null, decided_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/contabil", "layout");
  return { success: true };
}

// Admin aceita a correção da Stays recebida depois da janela: atualiza o valor congelado.
export async function approveLodgingDifference(month: string): Promise<Result> {
  const denied = await requireRole(["admin"]);
  if (denied) return denied;
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Mês inválido." };
  const supabase = await createClient();
  const monthDate = `${month}-01`;
  const { data: rows } = await supabase.from("indicator_month_channels").select("revenue, commission_actual").eq("month", monthDate);
  const gross = round2((rows ?? []).reduce((s, r) => s + Number(r.revenue), 0));
  const commission = round2((rows ?? []).reduce((s, r) => s + Number(r.commission_actual), 0));
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("lodging_month_freeze")
    .upsert({ month: monthDate, gross, commission, frozen_at: new Date().toISOString(), approved_by: user?.id ?? null });
  if (error) return { error: error.message };
  revalidatePath("/contabil", "layout");
  return { success: true };
}
