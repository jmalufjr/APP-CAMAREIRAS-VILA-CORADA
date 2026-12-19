export type UserRole = "admin" | "camareira" | "manutencao" | "gerente_operacional";
export type ChecklistType = "arrumacao" | "preparacao" | "troca" | "somente_chegada" | "somente_saida" | "limpeza_adicional";
export type TaskStatus =
  | "pendente"
  | "em_andamento"
  | "aguardando_revisao"
  | "em_revisao"
  | "aguardando_correcao"
  | "em_correcao"
  | "concluido"
  | "cancelado";
export type ReviewResult = "completo" | "incompleto";

// Rótulos dos estados do serviço (a execução termina em "Pendente de revisão";
// só "Concluído" encerra o ciclo inteiro — PRD_camareira_revisora.md).
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  pendente: "Pendente",
  em_andamento: "Em andamento",
  aguardando_revisao: "Pendente de revisão",
  em_revisao: "Em revisão",
  aguardando_correcao: "Serviço de correção",
  em_correcao: "Em correção",
  concluido: "Concluído",
  cancelado: "Cancelado",
};

// Rótulo do status de um serviço, com o motivo quando o hóspede não quis o serviço.
export function taskStatusLabel(task: {
  status: TaskStatus;
  guest_declined?: boolean | null;
  declined_restock?: boolean | null;
}): string {
  if (task.status === "cancelado" && task.guest_declined) return "Hóspede não quis o serviço e não houve reposição de frigobar";
  if (task.guest_declined && task.declined_restock) {
    return task.status === "concluido" ? "Não realizado a pedido, com reposição de frigobar" : "Hóspede não quis o serviço — reposição de frigobar em andamento";
  }
  return TASK_STATUS_LABELS[task.status];
}

// O serviço ainda está nas mãos da executora (checklist editável).
export function isTaskInExecution(status: TaskStatus): boolean {
  return status === "pendente" || status === "em_andamento";
}
export type TableShape = "round" | "rect" | "square";
export type TableSize = "pequeno" | "medio" | "grande";
export type OccurrenceStatus = "pendente" | "selecionada" | "resolvida";
export type MaintenanceExecutionType = "nao_tecnico" | "tecnico";
export type MaintenanceItemStatus = "pendente" | "selecionada";
export type RoomBillStatus = "aberta" | "fechada" | "reaberta" | "paga" | "cancelada";
export type PaymentMethod =
  | "pix"
  | "cartao_credito"
  | "cartao_debito"
  | "transferencia_bancaria"
  | "dinheiro"
  | "boleto";
// Forma de pagamento do lado FORNECEDOR (a pousada pagando uma compra/
// despesa) — diferente de PaymentMethod acima, que é do lado HÓSPEDE
// (pagando a própria conta de consumo). Ver PRD_compras&contabil.md
// seção 22.3 item 12.
export type SupplierPaymentMethod =
  | "banco_pix"
  | "dinheiro"
  | "cartao_debito"
  | "cartao_credito"
  | "a_prazo"
  | "cartao_corporativo"; // legado: só compras antigas
export type ExpensePaymentStatus = "pago" | "pendente";
export type InventoryMovementType = "compra" | "baixa_manual" | "baixa_consumo_hospede" | "ajuste_contagem";
export type InventoryCountStatus = "em_andamento" | "concluida";
export type PurchaseRequestStatus = "pendente" | "atendido" | "cancelado";
// 'unica' cobre o dia normal (1 conta por suíte, como sempre foi); os
// outros dois só existem num dia de Saída com Chegada em que a conta do
// hóspede que sai ainda não foi paga quando o hóspede novo chega.
export type RoomBillGuestSlot = "unica" | "saida_hoje" | "chegada_hoje";
export type ComandaStatus = "original" | "cancelada" | "editada";

export interface Profile {
  id: string;
  role: UserRole;
  name: string;
  phone: string | null;
  email: string | null;
  active: boolean;
  created_at: string;
  // Nota de qualidade do serviço (comissão de serviços nas suítes e no
  // café) — único valor contínuo por camareira, 0 a 10, padrão 10.
  service_quality_score: number;
}

export interface Room {
  id: string;
  number: string;
  name: string | null;
  active: boolean;
  position: number;
  created_at: string;
  stays_listing_id: string | null;
}

export interface ChecklistItem {
  id: string;
  type: ChecklistType;
  label: string;
  description: string | null;
  position: number;
  active: boolean;
  created_at: string;
}

export interface RoomChecklistItem {
  room_id: string;
  checklist_item_id: string;
  position: number;
}

export interface OccurrenceCategory {
  id: string;
  name: string;
  active: boolean;
  position: number;
  created_at: string;
}

export interface BreakfastTable {
  id: string;
  label: string;
  shape: TableShape;
  size: TableSize;
  seats: number;
  pos_x: number;
  pos_y: number;
  width: number;
  height: number;
  active: boolean;
  created_at: string;
}

export interface CommissionSettings {
  id: number;
  value_per_table: number;
  updated_at: string;
}

export interface DailyBreakfastRoomAssignment {
  id: string;
  date: string;
  table_id: string;
  room_id: string;
  guest_count: number;
  created_at: string;
  stays_locked: boolean;
}

export interface DailyBreakfastSettings {
  date: string;
  notes: string | null;
  // "Cafés servidos" (Módulo Contábil Leva 5) — null = usa o total de
  // hóspedes hospedados calculado; um valor aqui é um teto que só pode
  // ser reduzido, nunca aumentado (ver setBreakfastGuestsServed).
  guests_served: number | null;
  updated_at: string;
}

export interface ReceiptSettings {
  id: number;
  accounting_email: string | null;
  updated_at: string;
}

export interface DailyRoomTask {
  id: string;
  date: string;
  room_id: string;
  task_type: ChecklistType;
  assigned_to: string | null;
  status: TaskStatus;
  started_at: string | null;
  finished_at: string | null;
  released_at: string | null;
  notes: string | null;
  created_at: string;
  created_by: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  stays_locked: boolean;
  // Hóspede não quis o serviço (arrumação/troca): o serviço fica cancelado com este motivo.
  guest_declined: boolean;
  declined_restock: boolean;
  // Arrumação em que houve troca de roupa de cama e banho a pedido do hóspede.
  bedlinen_changed: boolean;
  // Revisão habilitada pelo admin/gerente no Planejamento diário (padrão: dispensada).
  review_required: boolean;
  // Admin/gerente incluiu ou excluiu a limpeza adicional: a sincronização parcial respeita.
  extra_cleaning_locked: boolean;
  // Limpeza adicional (PRD_limpeza_adicional.md): acréscimo ao serviço base, feito por duas camareiras.
  extra_cleaning: boolean;
  second_assigned_to: string | null;
  second_claimed_at: string | null;
  // Revisão e correção (camareira revisora).
  claimed_at: string | null;
  reviewed_by: string | null;
  review_claimed_at: string | null;
  review_finished_at: string | null;
  review_notes: string | null;
  review_minibar_result: ReviewResult | null;
  review_waived_by: string | null;
  review_waived_at: string | null;
  correction_started_at: string | null;
  correction_finished_at: string | null;
  correction_minibar_done: boolean;
  completed_at: string | null;
}

export interface DailyRoomTaskCheck {
  id: string;
  daily_room_task_id: string;
  checklist_item_id: string;
  checked: boolean;
  checked_at: string | null;
  review_result: ReviewResult | null;
  corrected: boolean;
}

export interface DailyRoomTaskOccurrence {
  id: string;
  daily_room_task_id: string;
  occurrence_category_id: string;
  description: string | null;
  status: OccurrenceStatus;
  selected_by: string | null;
  selected_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface DailyRoomTaskOccurrencePhoto {
  id: string;
  occurrence_id: string;
  storage_path: string;
  uploaded_by: string | null;
  created_at: string;
}

// Foto já resolvida pra exibição: url é a URL assinada gerada na hora pelo
// servidor (null só se a assinatura falhar por algum motivo).
export interface OccurrencePhotoView {
  id: string;
  url: string | null;
}

export interface DailyBreakfast {
  id: string;
  date: string;
  table_id: string;
  guest_count: number;
  notes: string | null;
  value_per_table_snapshot: number;
  created_at: string;
  stays_locked: boolean;
}

export interface DailyArrival {
  id: string;
  date: string;
  room_id: string;
  guest_name: string;
  expected_time: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  nights: number | null;
  guest_count: number | null;
  stays_locked: boolean;
}

export interface DailyDeparture {
  id: string;
  date: string;
  room_id: string;
  guest_name: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  stays_locked: boolean;
}

export interface MaintenanceCategory {
  id: string;
  name: string;
  active: boolean;
  position: number;
  start_date: string | null;
  created_at: string;
}

export interface MaintenanceItem {
  id: string;
  category_id: string;
  label: string;
  description: string | null;
  execution_type: MaintenanceExecutionType;
  periodicity_days: number;
  next_due_date: string;
  status: MaintenanceItemStatus;
  selected_by: string | null;
  selected_at: string | null;
  active: boolean;
  position: number;
  follows_category_start_date: boolean;
  start_date: string | null;
  created_at: string;
}

export interface MaintenanceCompletion {
  id: string;
  item_id: string;
  due_date: string;
  completed_by: string | null;
  completed_at: string;
  external_technician_name: string | null;
  created_at: string;
}

export interface MinibarItem {
  id: string;
  name: string;
  price: number;
  active: boolean;
  position: number;
  created_at: string;
}

export interface PoolbarItem {
  id: string;
  category: string | null;
  name: string;
  price: number;
  active: boolean;
  position: number;
  created_at: string;
}

export interface RoomBill {
  id: string;
  // null = conta avulsa (ex-hóspede, sem suíte).
  room_id: string | null;
  is_walkin: boolean;
  status: RoomBillStatus;
  guest_slot: RoomBillGuestSlot;
  guest_name_hint: string | null;
  opened_at: string;
  closed_at: string | null;
  closed_by: string | null;
  reopened_at: string | null;
  reopened_by: string | null;
  paid_at: string | null;
  paid_by: string | null;
  receipt_email_sent: boolean;
  service_charge_waived: boolean;
}

export interface RoomBillMinibarItem {
  id: string;
  bill_id: string;
  minibar_item_id: string;
  quantity: number;
  price_snapshot: number;
  updated_at: string;
}

export interface BarComanda {
  id: string;
  room_id: string;
  bill_id: string;
  sequence_number: number;
  monthly_number: number | null;
  status: ComandaStatus;
  created_by: string | null;
  created_at: string;
  last_action_by: string | null;
  last_action_at: string;
}

export interface BarComandaItem {
  id: string;
  comanda_id: string;
  poolbar_item_id: string;
  quantity: number;
  price_snapshot: number;
}

// ---------- Compras, despesas e estoque (PRD_compras.md) ----------

// Plano de Contas (Parte 21, subcentros removidos no Módulo Contábil
// Leva 1 — PRD_compras&contabil.md seção 22.3 item 2): centro de custo
// → item de custo, direto, com rateio percentual quando um item
// pertence a mais de um centro. Substitui por completo o antigo modelo
// de "categoria de gasto".
export interface CostCenter {
  id: string;
  name: string;
  // "Dias entre uma contagem física e outra" (aviso de contagem
  // devida) — migrou do antigo subcentro direto pro centro.
  count_frequency_days: number | null;
  active: boolean;
  position: number;
  created_at: string;
}

// Item de custo: a conta mais analítica — pode ou não representar
// estoque (is_inventory), ligado a um item de estoque já existente
// quando representa (cadastro separado, nunca a mesma linha).
export interface CostItem {
  id: string;
  name: string;
  is_inventory: boolean;
  inventory_item_id: string | null;
  // Conta do plano de contas CONTÁBIL (ledger_accounts.code) que o
  // gasto deste item posta — null usa um padrão genérico (Módulo
  // Contábil Leva 2).
  ledger_account_code: string | null;
  // Cadastro de produtos (PRD 5.1): produto = item de custo + item de
  // estoque ligado, quando controla estoque.
  is_product: boolean;
  sku: string | null;
  description: string | null;
  category_id: string | null;
  product_type: ProductType | null;
  active: boolean;
  position: number;
  created_at: string;
}

export type ProductType =
  | "revenda"
  | "ingrediente_receita"
  | "material_consumo"
  | "material_limpeza"
  | "embalagem"
  | "outro";

export interface ProductCategory {
  id: string;
  name: string;
  active: boolean;
  position: number;
  created_at: string;
}

export interface UnitConversion {
  unit_name: string;
  factor: number;
}

export interface CostItemCenterLink {
  cost_item_id: string;
  center_id: string;
  alloc_pct: number;
}

// ---------- Módulo Contábil (PRD_compras&contabil.md): plano de contas
// contábil + partidas dobradas — dimensão "que TIPO de movimento é
// isso" (Ativo/Passivo/Receita/Custo/Despesa), nunca confundir com
// centro de custo ("de qual PARTE da pousada é isso"), acima.
export type LedgerAccountGroup = "ativo" | "passivo" | "receita" | "custo" | "despesa";
export type LedgerEntryStatus = "confirmado" | "estornado";
export type LedgerEntryDirection = "debito" | "credito";

export interface LedgerAccount {
  id: string;
  code: string;
  display_code: string | null;
  name: string;
  account_group: LedgerAccountGroup;
  requires_cost_center: boolean;
  active: boolean;
  position: number;
  created_at: string;
}

export interface LedgerEntry {
  id: string;
  entry_date: string;
  document_date: string | null;
  cash_date: string | null;
  description: string;
  origin: string;
  source_type: string | null;
  source_id: string | null;
  status: LedgerEntryStatus;
  reverses_entry_id: string | null;
  created_by: string | null;
  created_at: string;
}

export interface LedgerEntryLine {
  id: string;
  entry_id: string;
  account_id: string;
  cost_center_id: string | null;
  direction: LedgerEntryDirection;
  amount: number;
  created_at: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  unit: string;
  barcode: string | null;
  reorder_point: number;
  // "Dias de folga" — substitui o antigo grupo de giro (Parte 21): direto
  // no item, sempre presente (padrão 7), editável.
  coverage_days: number;
  portion_weight_kg: number | null;
  active: boolean;
  position: number;
  created_at: string;
  quebra_maxima_admitida_pct: number;
  indice_relativo_maximo_pct: number;
  cost_report_group: string | null;
  // Módulo Contábil Leva 5 — decide como o item entra no custo do café da
  // manhã: perecível = 100% do comprado no período; não perecível = o
  // que foi baixado manualmente, valorizado pelo custo médio.
  is_perishable: boolean;
  shelf_life_days: number | null;
  expiry_alert_days: number;
}

// Ficha técnica: qual(is) produto(s) do cardápio (frigobar OU bar da
// piscina, nunca os dois) consomem este ingrediente. Total consumido por
// pedido = portions_count (quantas porções do ingrediente vão no prato) ×
// amount_per_portion (quanto, na unidade própria do ingrediente, tem 1
// porção) — ver PRD_compras.md seção 19.
export interface InventoryItemRecipe {
  id: string;
  inventory_item_id: string;
  minibar_item_id: string | null;
  poolbar_item_id: string | null;
  portions_count: number;
  amount_per_portion: number;
  created_at: string;
}

// Dispensa, pelo admin, da sugestão calculada de um item — só vale
// enquanto o saldo do item não mudar de novo (ver PurchaseListRow).
export interface InventorySuggestionDismissal {
  inventory_item_id: string;
  dismissed_balance: number;
  dismissed_by: string | null;
  dismissed_at: string;
}

export interface PurchaseRequest {
  id: string;
  inventory_item_id: string;
  requested_qty: number;
  notes: string | null;
  status: PurchaseRequestStatus;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
}

// ---------- Ativo permanente (PRD_compras.md seção 8) ----------

export interface AssetCategory {
  id: string;
  name: string;
  active: boolean;
  position: number;
  created_at: string;
}

export interface FixedAsset {
  id: string;
  category_id: string;
  catalog_item_id: string | null;
  name: string;
  brand: string | null;
  model: string | null;
  purchase_date: string | null;
  purchase_value: number | null;
  warranty_until: string | null;
  supplier_id: string | null;
  location: string | null;
  notes: string | null;
  active: boolean;
  created_by: string | null;
  created_at: string;
}

// Catálogo de "tipos" de ativo permanente (ex.: "Televisores") — só um
// nome reaproveitável, sem saldo nem quantidade (ver "Plano de Contas",
// PRD_compras.md seção 21).
export interface FixedAssetCatalogItem {
  id: string;
  name: string;
  category_id: string;
  active: boolean;
  position: number;
  created_at: string;
}

// Fornecedor — cadastro de verdade (Módulo Contábil Leva 2), substitui
// os antigos campos de texto livre `expenses.supplier_name`/
// `fixed_assets.supplier_name`, que nem batiam entre si.
export interface Supplier {
  id: string;
  name: string;
  cpf_cnpj: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  active: boolean;
  created_at: string;
}

export interface InventoryMovement {
  id: string;
  inventory_item_id: string;
  movement_type: InventoryMovementType;
  quantity: number;
  reference_expense_item_id: string | null;
  reference_room_bill_id: string | null;
  reference_count_line_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface InventoryCountSession {
  id: string;
  count_group_name: string | null;
  status: InventoryCountStatus;
  created_by: string | null;
  created_at: string;
  closed_at: string | null;
}

export interface InventoryCountLine {
  id: string;
  session_id: string;
  inventory_item_id: string;
  theoretical_qty: number;
  counted_qty: number | null;
  quebra_pct: number | null;
  quebra_12m_pct: number | null;
  indice_relativo_pct: number | null;
  created_at: string;
}

// Uma linha da view inventory_count_line_history — uma contagem FECHADA,
// já com nome do item/categoria e a data da contagem anterior via LAG().
export interface InventoryCountLineHistory {
  id: string;
  session_id: string;
  inventory_item_id: string;
  item_name: string;
  unit: string;
  category_name: string;
  theoretical_qty: number;
  counted_qty: number;
  diferenca: number;
  quebra_pct: number | null;
  quebra_12m_pct: number | null;
  indice_relativo_pct: number | null;
  quebra_maxima_admitida_pct: number;
  indice_relativo_maximo_pct: number;
  closed_at: string;
  previous_count_date: string | null;
}

// Minimal Database type placeholder so @supabase/ssr generics compile.
// Replace with `supabase gen types typescript` output for full type-safety.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = any;
