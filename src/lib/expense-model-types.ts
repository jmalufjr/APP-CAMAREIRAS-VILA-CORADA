// Tipos do modelo contábil simplificado (PRD_modelo_simplificado.md).

export type CenterCode = "hospedagem" | "bar" | "cafe" | "frigobar";
export type CategoryRule = "fixo" | "alimentos" | "bebidas" | "nao_alocavel";

export const CENTER_LABELS: Record<CenterCode, string> = {
  hospedagem: "Hospedagem",
  bar: "Bar",
  cafe: "Café da manhã",
  frigobar: "Frigobar",
};

export const RULE_LABELS: Record<CategoryRule, string> = {
  fixo: "Percentuais fixos entre os centros",
  alimentos: "Ingrediente de bar segue o rateio dele; o resto vai 100% ao Café",
  bebidas: "Bar × Frigobar calculado no mês, pelas quantidades vendidas",
  nao_alocavel: "Não entra nos centros (aparece só no final)",
};

export interface ExpenseCategory {
  id: string;
  name: string;
  consumption_days: number;
  rule: CategoryRule;
  allows_ingredient: boolean;
  active: boolean;
  position: number;
  centers: { center_code: CenterCode; pct: number }[];
}

export type IngredientKind = "alimento" | "bebida_quente" | "demais_bebidas";

export const INGREDIENT_KIND_LABELS: Record<IngredientKind, string> = {
  alimento: "Alimento (inclui cafés)",
  bebida_quente: "Bebida quente (destilados, vinhos…)",
  demais_bebidas: "Demais bebidas (cervejas, águas, refrigerantes)",
};

// Que tipo de ingrediente cada categoria de despesa aceita (null = sem restrição).
export function ingredientKindForCategory(cat: { name: string; rule: string } | null | undefined): IngredientKind | null {
  if (!cat) return null;
  if (cat.rule === "alimentos") return "alimento";
  if (cat.rule === "bebidas") return "demais_bebidas";
  if (cat.name.trim().toLowerCase() === "bebidas quentes") return "bebida_quente";
  return null;
}

export interface Ingredient {
  id: string;
  name: string;
  bar_pct: number;
  split_mode: "bar_cafe" | "bar_frigobar";
  consumption_days: number;
  kind: IngredientKind;
  active: boolean;
}

export interface ExpenseSettings {
  asset_threshold: number;
  asset_min_life_months: number;
  late_window_days: number;
  start_date: string;
}

export interface RecurringExpense {
  id: string;
  name: string;
  category_id: string;
  amount: number;
  day_of_month: number;
  active: boolean;
}

export interface PurchaseLineRecord {
  id: string;
  description: string;
  quantity: number;
  amount: number;
  is_asset: boolean;
  useful_life_months: number | null;
  category_id: string | null;
  ingredient_id: string | null;
  // Regime de competência: mês a que a despesa pertence (vazio = data da compra) e em quantos meses se divide.
  competence_date: string | null;
  competence_months: number;
  // despesa | distribuicao (abaixo do lucro) | provisao_13 / provisao_ferias (pago contra a provisão)
  result_kind: "despesa" | "distribuicao" | "provisao_13" | "provisao_ferias";
  category_name: string | null;
  ingredient_name: string | null;
  destination: string;
}

export interface PurchaseRecord {
  id: string;
  date: string;
  supplier_name: string | null;
  document_number: string | null;
  total_amount: number;
  payment_method: string | null;
  notes: string | null;
  source: "manual" | "whatsapp" | "recorrente" | "conta_recorrente";
  status: "registrada" | "pendente_aprovacao" | "cancelada";
  posted_after_close: boolean;
  created_at: string;
  lines: PurchaseLineRecord[];
}
