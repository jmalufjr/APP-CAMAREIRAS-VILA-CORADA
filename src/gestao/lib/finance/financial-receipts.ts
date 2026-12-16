import { gestaoPath } from "@/gestao/lib/base-path";
export const financialReceiptMethods = {
  bank_transfer: "Transferência bancária",
  pix: "Pix",
  cash: "Dinheiro",
  erika_account: "Conta da Érika",
  other: "Outro",
} as const;

export const financialReceiptStatuses = {
  unmatched: "Pendente de conciliação",
  partially_allocated: "Pendente (legado parcial)",
  allocated: "Pendente (legado)",
  reconciled: "Conciliada",
  cancelled: "Cancelado",
  divergent: "Divergente",
} as const;

export type FinancialReceiptMethod = keyof typeof financialReceiptMethods;
/** Formas que não caem na conta bancária da pousada: já nascem conciliadas, sem esperar extrato (migrações 17 e 19). */
export const isOffBankMethod = (method: string) => method === "cash" || method === "erika_account";
export type FinancialReceiptStatus = keyof typeof financialReceiptStatuses;

export type FinancialReceipt = {
  id: string;
  receiptCode: string;
  effectiveDate: string;
  amountCents: number;
  method: FinancialReceiptMethod;
  financialAccount: string;
  externalReference: string | null;
  description: string | null;
  source: "manual";
  status: FinancialReceiptStatus;
  reconciliationNote: string | null;
  reconciledAt: string | null;
  reopenedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  distributedCents?: number;
  distributionVersion?: number;
  /** Lote de repasse que gerou esta entrada. */
  batchId?: string;
  batchTitle?: string;
  reservationDistributedCents?: number;
};

export type FinancialReceiptInput = {
  requestId?: string;
  effectiveDate: string;
  amountCents: number;
  method: FinancialReceiptMethod;
  financialAccount: string;
  externalReference: string | null;
  description: string | null;
  reason: string;
};

export type ReceiptTransitionInput = {
  action: "reconcile" | "reopen" | "cancel";
  reason: string;
};

export function currentFortalezaDate(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function registeredReceiptHref(receiptId: string) {
  return gestaoPath(`/financeiro/transacoes?receiptId=${encodeURIComponent(receiptId)}&registered=1`);
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const optionalText = (value: unknown, limit: number) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= limit ? normalized : undefined;
};

export function parseFinancialReceiptInput(payload: unknown): FinancialReceiptInput | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const item = payload as Record<string, unknown>;
  const effectiveDate = item.effectiveDate;
  const amountCents = item.amountCents;
  const method = item.method;
  const financialAccount = typeof item.financialAccount === "string" ? item.financialAccount.trim() : "";
  const externalReference = optionalText(item.externalReference, 160);
  const description = optionalText(item.description, 200);
  const reason = typeof item.reason === "string" ? item.reason.trim() : "";
  if (item.requestId !== undefined && (typeof item.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.requestId))) return null;
  if (typeof effectiveDate !== "string" || !datePattern.test(effectiveDate) || !Number.isSafeInteger(amountCents) || Number(amountCents) <= 0
    || typeof method !== "string" || !(method in financialReceiptMethods) || financialAccount.length < 2 || financialAccount.length > 120
    || externalReference === undefined || description === undefined || reason.length < 3 || reason.length > 300) return null;
  return { effectiveDate, amountCents: Number(amountCents), method: method as FinancialReceiptMethod, financialAccount, externalReference, description, reason,
    ...(item.requestId ? { requestId: item.requestId as string } : {}) };
}

export function parseNewFinancialReceiptInput(payload: unknown): FinancialReceiptInput | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const item = payload as Record<string, unknown>;
  return parseFinancialReceiptInput({
    ...item,
    description: typeof item.description === "string" && !item.description.trim() ? null : item.description,
    externalReference: null,
    reason: "Registro de entrada financeira",
  });
}

export function parseEditedFinancialReceiptInput(payload: unknown): FinancialReceiptInput | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  return parseFinancialReceiptInput({
    ...payload,
    externalReference: null,
    reason: "Atualização de entrada financeira",
  });
}

export function parseReceiptTransitionInput(payload: unknown): ReceiptTransitionInput | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const item = payload as Record<string, unknown>;
  const reason = typeof item.reason === "string" ? item.reason.trim() : "";
  if (!["reconcile", "reopen", "cancel"].includes(String(item.action)) || reason.length < 3 || reason.length > 300) return null;
  return { action: item.action as ReceiptTransitionInput["action"], reason };
}

export function agingBucket(expectedDate: string | null, asOfDate: string) {
  if (!expectedDate || expectedDate >= asOfDate) return "a_vencer" as const;
  const milliseconds = Date.parse(`${asOfDate}T12:00:00Z`) - Date.parse(`${expectedDate}T12:00:00Z`);
  const days = Math.floor(milliseconds / 86_400_000);
  if (days <= 30) return "0_30" as const;
  if (days <= 60) return "31_60" as const;
  if (days <= 90) return "61_90" as const;
  return "90_plus" as const;
}
