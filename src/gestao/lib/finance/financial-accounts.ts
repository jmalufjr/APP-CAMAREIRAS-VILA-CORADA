import { isCardMethod, type FinancialReceiptMethod } from "./financial-receipts";
import { isUuid } from "./receipt-distributions";

/**
 * A conta diz onde o dinheiro caiu; o método (financialReceiptMethods) diz como a pessoa pagou.
 * other = fora do banco da pousada ("Conta da Érika" e "Outros"): a entrada já nasce conciliada. card = cartão, provisória até
 * termos os dados da maquininha e as taxas: a entrada fica pendente. Nenhuma das duas tem dados bancários nem extrato.
 */
export type FinancialAccountKind = "bank" | "cash" | "other" | "card";
/** A conta aceita este método? Mesma regra de gestao.resolve_financial_receipt_account (migração 21). */
export function accountAcceptsMethod(kind: FinancialAccountKind, method: FinancialReceiptMethod) {
  if (kind === "card") return isCardMethod(method);
  if (kind === "cash") return method === "cash" || method === "other";
  return true;
}
export type FinancialAccount = {
  id: string; name: string; kind: FinancialAccountKind; bankCode: string | null; bankName: string | null;
  agency: string | null; accountNumber: string | null; accountDigit: string | null;
  accountType: "checking" | "savings" | "payment" | null; holderName: string | null;
  holderDocument: string | null; pixKey: string | null; openingDate: string; openingBalanceCents: number;
  balanceCents: number; active: boolean; revision: number;
};
export type FinancialAccountChoice = Pick<FinancialAccount, "id" | "name" | "kind" | "bankCode" | "bankName" | "active" | "openingDate">;
export type FinancialAccountInput = Omit<FinancialAccount, "id" | "balanceCents" | "revision"> & { id: string | null; requestId: string; expectedRevision: number; reason: string };

const optional = (value: unknown, max: number) => value === "" || value === null ? null
  : typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : undefined;
const validDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;

type AccountValidation = { input: FinancialAccountInput; error: null } | { input: null; error: string };
const invalid = (error: string): AccountValidation => ({ input: null, error });

export function validateFinancialAccountInput(value: unknown): AccountValidation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Não foi possível ler os dados da conta. Tente novamente.");
  const row = value as Record<string, unknown>;
  const bankCode = optional(row.bankCode, 3), bankName = optional(row.bankName, 120);
  const agency = optional(row.agency, 20), accountNumber = optional(row.accountNumber, 30);
  const accountDigit = optional(row.accountDigit, 4), holderName = optional(row.holderName, 160);
  const documentValue = typeof row.holderDocument === "string" ? row.holderDocument.trim() : row.holderDocument;
  const holderDocument = typeof documentValue === "string" && /^[\d.\-/\s]+$/.test(documentValue)
    ? optional(documentValue.replace(/\D/g, ""), 14) : optional(documentValue, 14);
  const pixKey = optional(row.pixKey, 160);
  const accountType = optional(row.accountType, 20);
  if ((row.id !== null && !isUuid(row.id)) || !isUuid(row.requestId)
    || !Number.isSafeInteger(row.expectedRevision) || Number(row.expectedRevision) < 0) return invalid("A sessão do formulário expirou. Feche e abra o cadastro novamente.");
  if (typeof row.name !== "string" || row.name.trim().length < 2 || row.name.trim().length > 80) return invalid("Informe um nome de exibição com 2 a 80 caracteres.");
  if (!["bank", "cash", "other", "card"].includes(String(row.kind))) return invalid("Selecione conta bancária, caixa, cartão ou outros.");
  if (!validDate(row.openingDate)) return invalid("Informe uma data válida para o saldo inicial.");
  if (!Number.isSafeInteger(row.openingBalanceCents) || Math.abs(Number(row.openingBalanceCents)) > Number.MAX_SAFE_INTEGER) return invalid("Informe um saldo inicial válido.");
  if (typeof row.active !== "boolean") return invalid("Informe se a conta está ativa.");
  if (row.kind === "bank") {
    if (!bankCode || !/^\d{3}$/.test(bankCode)) return invalid("Informe o código do banco com 3 dígitos.");
    if (!bankName || bankName === undefined) return invalid("Informe o nome do banco.");
    if (!agency || agency === undefined) return invalid("Informe a agência.");
    if (!accountNumber || accountNumber === undefined) return invalid("Informe o número da conta.");
    if (accountDigit === undefined) return invalid("O dígito da conta pode ter no máximo 4 caracteres.");
    if (!["checking", "savings", "payment"].includes(String(accountType))) return invalid("Selecione a modalidade da conta.");
    if (!holderName || holderName === undefined) return invalid("Informe o nome do titular.");
    if (!holderDocument || !/^\d{11}(\d{3})?$/.test(holderDocument)) return invalid("Informe CPF com 11 dígitos ou CNPJ com 14 dígitos.");
    if (pixKey === undefined || (pixKey !== null && pixKey.length < 3)) return invalid("A chave Pix deve ter pelo menos 3 caracteres ou ficar em branco.");
  }
  if (row.kind !== "bank" && [bankCode, bankName, agency, accountNumber, accountDigit, accountType, holderName, holderDocument, pixKey].some(value => value !== null)) return invalid("Caixa, cartão e outros não devem conter dados bancários. Selecione conta bancária para informá-los.");
  return { input: { id: row.id as string | null, requestId: row.requestId as string, expectedRevision: Number(row.expectedRevision),
    name: row.name.trim(), kind: row.kind as FinancialAccountKind, bankCode: bankCode!, bankName: bankName!,
    agency: agency!, accountNumber: accountNumber!, accountDigit: accountDigit!, accountType: accountType as FinancialAccountInput["accountType"],
    holderName: holderName!, holderDocument: holderDocument!, pixKey: pixKey!, openingDate: row.openingDate as string,
    openingBalanceCents: Number(row.openingBalanceCents), active: row.active as boolean,
    reason: row.id === null ? "Cadastro de conta" : "Atualização de conta" }, error: null };
}

export function parseFinancialAccountInput(value: unknown): FinancialAccountInput | null {
  return validateFinancialAccountInput(value).input;
}
