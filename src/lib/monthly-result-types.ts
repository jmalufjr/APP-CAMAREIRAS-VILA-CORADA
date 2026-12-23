import type { CenterCode } from "@/lib/expense-model-types";

export interface CategoryLine {
  name: string;
  amount: number;
}

export interface PendingRevenue {
  bill_id: string;
  kind: "bar" | "frigobar";
  amount: number;
  guest: string | null;
  closed_day: string | null;
}

export interface MonthlyResult {
  month: string;
  monthClosed: boolean;
  windowEnd: string;
  windowClosed: boolean;
  lodging: { gross: number; commission: number; net: number; pendingDiff: { gross: number; commission: number } | null };
  bar: { items: number; service: number; total: number; toClose: number };
  frigobar: { total: number; toClose: number };
  byCenter: { center: CenterCode; revenue: number; expenses: number; result: number; categories: CategoryLine[] }[];
  taxes: number;
  totalRevenue: number;
  totalExpenses: number;
  totalBeforeTaxes: number;
  operatingResult: number;
  // Impostos previstos (contas recorrentes ainda não pagas), já somados em taxes.
  taxLines: CategoryLine[];
  // Provisão mensal de 13º e férias (com FGTS), já somada nas despesas dos centros.
  provisions: { thirteenth: number; vacation: number };
  // Contas recorrentes da competência ainda não pagas (valor previsto), já somadas nas despesas.
  forecast: { total: number; count: number; items: { name: string; amount: number; kind: "despesa" | "distribuicao" }[] };
  // Distribuição de lucros: fica abaixo do lucro, não é despesa.
  distributions: { paid: number; forecast: number; total: number };
  resultAfterDistributions: number;
  pendingRevenue: PendingRevenue[];
  lateExpensesCount: number;
  barShare: number;
  // Base do custo do café da manhã: diárias vendidas e hóspedes-diária do mês (Stays).
  breakfast: { paidNights: number; guestNights: number };
}
