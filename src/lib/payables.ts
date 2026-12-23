// Contas recorrentes a pagar e regime de competência — regras puras (sem banco).

import { distributeByDays } from "@/lib/expense-allocation";

export type PayableGroup = "consumo" | "pessoal" | "administrativas" | "impostos" | "distribuicao";
export type CompetenceRule = "mes_anterior" | "mesmo_mes" | "rateio_12";
export type ResultKind = "despesa" | "distribuicao" | "provisao_13" | "provisao_ferias";
export type PayableMethod = "pix" | "boleto" | "debito_automatico" | "transferencia" | "cartao_credito" | "dinheiro";

export const PAYABLES_START_MONTH = "2027-01"; // primeiro mês de vencimento controlado na tela nova
export const THIRTEENTH_PROVISION_FROM = "2026-11"; // provisão do 13º: só nov e dez de 2026 em diante
export const VACATION_PROVISION_FROM = "2027-01"; // provisão de férias começa em janeiro/2027
export const FGTS_RATE = 0.08;

export const GROUP_LABELS: Record<PayableGroup, string> = {
  consumo: "Contas de consumo",
  pessoal: "Despesas de pessoal",
  administrativas: "Despesas administrativas",
  impostos: "Impostos e taxas",
  distribuicao: "Distribuição de lucros",
};
export const GROUP_ORDER: PayableGroup[] = ["consumo", "pessoal", "administrativas", "impostos", "distribuicao"];

export const COMPETENCE_RULE_LABELS: Record<CompetenceRule, string> = {
  mes_anterior: "Mês anterior ao vencimento",
  mesmo_mes: "Mesmo mês do vencimento",
  rateio_12: "Rateada nos 12 meses do ano",
};

export const RESULT_KIND_LABELS: Record<ResultKind, string> = {
  despesa: "Despesa normal",
  distribuicao: "Distribuição de lucros (abaixo do lucro)",
  provisao_13: "Pagamento de 13º (já provisionado)",
  provisao_ferias: "Pagamento de férias (já provisionado)",
};

export const METHOD_LABELS: Record<PayableMethod, string> = {
  pix: "Pix",
  boleto: "Boleto",
  debito_automatico: "Débito automático",
  transferencia: "Transferência",
  cartao_credito: "Cartão de crédito",
  dinheiro: "Dinheiro",
};

const pad = (n: number) => String(n).padStart(2, "0");

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function lastDayOfMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// Vencimento no mês dado; dia 31 vira o último dia em meses mais curtos.
export function dueDateFor(month: string, dueDay: number): string {
  return `${month}-${pad(Math.min(dueDay, lastDayOfMonth(month)))}`;
}

// Mês de competência de uma conta que vence em dueMonth.
export function competenceFor(dueMonth: string, rule: CompetenceRule): { start: string; months: number } {
  if (rule === "mesmo_mes") return { start: dueMonth, months: 1 };
  if (rule === "rateio_12") return { start: `${dueMonth.slice(0, 4)}-01`, months: 12 };
  return { start: shiftMonth(dueMonth, -1), months: 1 };
}

// Divide o valor igualmente por N meses a partir de startMonth (centavo que sobra no último).
export function spreadByMonths(startMonth: string, amount: number, months: number): Record<string, number> {
  const out: Record<string, number> = {};
  const n = Math.max(1, months);
  const each = Math.round((amount / n) * 100) / 100;
  let used = 0;
  for (let i = 0; i < n; i++) {
    const k = shiftMonth(startMonth, i);
    out[k] = i === n - 1 ? Math.round((amount - used) * 100) / 100 : each;
    used += out[k];
  }
  return out;
}

// Parte da linha que cabe no mês. Com competência: o valor fica no(s) mês(es) de competência.
// Sem competência (compras comuns): como antes, espalhado pelo prazo de consumo a partir da data da compra.
export function linePortionForMonth(
  line: { amount: number; competence_date: string | null; competence_months: number | null; purchaseDate: string; consumptionDays: number },
  month: string
): number {
  if (line.competence_date) {
    return spreadByMonths(line.competence_date.slice(0, 7), line.amount, line.competence_months ?? 1)[month] ?? 0;
  }
  return distributeByDays(line.purchaseDate, line.amount, line.consumptionDays)[month] ?? 0;
}

// Primeiro mês em que a linha conta (para recortar o que é anterior ao início do modelo).
export function lineFirstMonth(line: { competence_date: string | null; purchaseDate: string }): string {
  return (line.competence_date ?? line.purchaseDate).slice(0, 7);
}

// Provisões mensais (13º e férias) a partir da soma dos salários, com FGTS.
export function monthlyProvisions(month: string, salaryTotal: number): { thirteenth: number; vacation: number } {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const thirteenth = month >= THIRTEENTH_PROVISION_FROM ? r2((salaryTotal / 12) * (1 + FGTS_RATE)) : 0;
  const vacation = month >= VACATION_PROVISION_FROM ? r2(((salaryTotal * 4) / 3 / 12) * (1 + FGTS_RATE)) : 0;
  return { thirteenth, vacation };
}

export type DueState = "paga" | "cancelada" | "vencida" | "hoje" | "proxima" | "a_vencer";

// Aviso de vencimento: vencida, vence hoje, vence em até 3 dias, a vencer.
export function dueState(bill: { status: string; due_date: string }, today: string): DueState {
  if (bill.status === "paga") return "paga";
  if (bill.status === "cancelada") return "cancelada";
  if (bill.due_date < today) return "vencida";
  if (bill.due_date === today) return "hoje";
  const [y, m, d] = today.split("-").map(Number);
  const limit = new Date(Date.UTC(y, m - 1, d + 3)).toISOString().slice(0, 10);
  return bill.due_date <= limit ? "proxima" : "a_vencer";
}

export const DUE_STATE_LABELS: Record<DueState, string> = {
  paga: "Paga",
  cancelada: "Não haverá neste mês",
  vencida: "Vencida",
  hoje: "Vence hoje",
  proxima: "Vence em até 3 dias",
  a_vencer: "A vencer",
};

// Sugestão automática do tratamento de uma linha de compra pela descrição.
export function guessResultKind(description: string): ResultKind {
  if (/13\s*[ºo°]?\s*sal[aá]rio|d[eé]cimo\s+terceiro/i.test(description)) return "provisao_13";
  if (/f[eé]rias/i.test(description) && /pagamento|sal[aá]rio|1\/3|ter[cç]o/i.test(description)) return "provisao_ferias";
  if (/distribui[cç][aã]o\s+de\s+lucro/i.test(description)) return "distribuicao";
  return "despesa";
}
