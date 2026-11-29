/**
 * Erros de negócio da nota de consumo (NFC-e) e a frase de cada um para a tela. Sem banco, sem rede e sem
 * "server-only": serve ao serviço, às rotas e aos testes. A tela nunca recebe texto cru de erro, só estas frases.
 */
import type { NfceBlock, NfceDocumentSummary } from "./notes-contract";

export type NfceErrorCode =
  | "INVALID_INPUT" | "CONSUMER_INVALID" | "ISSUANCE_DISABLED" | "CONFIGURATION_MISSING" | "CERTIFICATE_MISSING" | "FISCAL_KEY_MISSING"
  | "SOURCE_UNAVAILABLE" | "FISCAL_UNAVAILABLE" | "ACCOUNT_NOT_FOUND" | "ISSUE_BLOCKED" | "ACCOUNT_CHANGED" | "ALREADY_ISSUED" | "IN_PROGRESS"
  | "REQUEST_REUSED" | "PREPARATION_FAILED" | "NFCE_REJECTED" | "NFCE_UNCERTAIN" | "NFCE_NOT_FOUND" | "NFCE_CHANGED" | "NFCE_PREPARING"
  | "QUERY_PENDING" | "QUERY_UNAVAILABLE" | "NFCE_INCONSISTENT" | "NOT_ISSUED" | "CANCEL_REASON_INVALID" | "CANCEL_REJECTED"
  | "CANCEL_UNCERTAIN" | "DOCUMENT_UNAVAILABLE" | "AMOUNT_CHANGED" | "ENVIRONMENT_MISMATCH" | "NUMBER_REVIEW" | "NUMBER_REVIEW_CHANGED" | "TEST_NOTE_REQUIRED"
  | "PAYMENT_METHOD_REQUIRED" | "MANUAL_ITEMS_REQUIRED";

export const NFCE_ERROR_MESSAGES: Record<NfceErrorCode, string> = {
  INVALID_INPUT: "Pedido inválido. Atualize a página e tente de novo.",
  CONSUMER_INVALID: "Confira o CPF ou CNPJ do cliente, ou deixe o campo em branco.",
  ISSUANCE_DISABLED: "A emissão de notas de consumo ainda não foi ligada no servidor. Nada foi enviado.",
  CONFIGURATION_MISSING: "Falta configurar a emissão de notas de consumo no servidor. Nada foi enviado.",
  CERTIFICATE_MISSING: "O certificado digital da empresa não está disponível no servidor. Nada foi enviado.",
  FISCAL_KEY_MISSING: "Falta a chave que protege as notas guardadas no servidor. Nada foi enviado.",
  SOURCE_UNAVAILABLE: "Não foi possível ler a conta de consumo agora. Nada foi enviado; tente de novo em instantes.",
  FISCAL_UNAVAILABLE: "Não foi possível consultar as notas agora. Nada foi enviado; tente de novo em instantes.",
  ACCOUNT_NOT_FOUND: "Conta de consumo não encontrada.",
  ISSUE_BLOCKED: "Esta conta ainda não pode ter nota emitida.",
  ACCOUNT_CHANGED: "A conta mudou depois da conferência. Nada foi enviado; confira de novo antes de emitir.",
  ALREADY_ISSUED: "Esta conta já tem nota de consumo emitida.",
  IN_PROGRESS: "Já existe uma nota desta conta aguardando resposta. Use \"Consultar resultado\"; não será feito outro envio.",
  REQUEST_REUSED: "Este pedido já foi usado. Atualize a página e confira a situação da nota antes de tentar de novo.",
  PREPARATION_FAILED: "Não foi possível preparar e assinar a nota. Nada foi enviado.",
  NFCE_REJECTED: "A SEFAZ recusou a nota.",
  NFCE_UNCERTAIN: "Não foi possível confirmar se a SEFAZ registrou a nota. Não emita de novo: use \"Consultar resultado\".",
  NFCE_NOT_FOUND: "Nota não encontrada.",
  NFCE_CHANGED: "Esta nota acabou de ser atualizada. Recarregue a página antes de continuar.",
  NFCE_PREPARING: "A nota ainda está sendo preparada. Aguarde um instante e consulte de novo.",
  QUERY_PENDING: "A SEFAZ ainda não confirmou esta nota. Consulte de novo em alguns minutos; não será feito outro envio.",
  QUERY_UNAVAILABLE: "A SEFAZ não respondeu à consulta. A nota não foi alterada; tente de novo em instantes.",
  NFCE_INCONSISTENT: "A SEFAZ informa uma situação diferente da registrada aqui. Não emita nem cancele esta nota antes de conferir com a contabilidade.",
  NOT_ISSUED: "Esta nota não está emitida.",
  CANCEL_REASON_INVALID: "Escreva o motivo do cancelamento com 15 a 255 caracteres.",
  CANCEL_REJECTED: "A SEFAZ não aceitou o cancelamento. A nota continua emitida.",
  CANCEL_UNCERTAIN: "Não foi possível confirmar o cancelamento. A nota continua como emitida; use \"Consultar resultado\" para conferir.",
  DOCUMENT_UNAVAILABLE: "O arquivo desta nota não está disponível.",
  AMOUNT_CHANGED: "O valor da nota mudou. Nada foi enviado; confira e confirme de novo.",
  NUMBER_REVIEW: "Um número desta série foi recusado 3 vezes pela SEFAZ. Nada foi enviado. Confira o motivo das recusas e decida em Fiscal > Situação antes de continuar.",
  NUMBER_REVIEW_CHANGED: "Este número não está mais aguardando decisão. Atualize a página.",
  TEST_NOTE_REQUIRED: "Antes da primeira nota de verdade, emita uma nota de teste com a mesma configuração e confirme que a SEFAZ aceitou. Nada foi enviado.",
  PAYMENT_METHOD_REQUIRED: "Esta conta foi paga sem a forma de pagamento registrada. Escolha a forma de pagamento para emitir a nota. Nada foi enviado.",
  MANUAL_ITEMS_REQUIRED: "Consumo lançado sem os produtos. Lance os produtos pelo aplicativo de consumo, na conta da suíte, e cancele este lançamento à mão. Nada foi enviado.",
  ENVIRONMENT_MISMATCH: "Esta nota é de um ambiente diferente do que está configurado no servidor. O cancelamento só é feito com o servidor no mesmo ambiente da nota. Nada foi enviado.",
};

/** O que a tela precisa para pedir a confirmação de novo quando o valor mudou (código AMOUNT_CHANGED). */
export type NfceConfirmation = { amountCents: number; itemsHash: string; accountVersion: number };

/** Erro de negócio da nota de consumo. message é sempre o código; a frase para a tela vem de nfceErrorMessage. */
export class NfceError extends Error {
  constructor(readonly code: NfceErrorCode, readonly detail: { text?: string; blocks?: NfceBlock[]; document?: NfceDocumentSummary; confirmation?: NfceConfirmation } = {}) {
    super(code);
    this.name = "NfceError";
  }
}
/** Frase em português simples para qualquer erro deste serviço; erro desconhecido vira uma frase segura. */
export function nfceErrorMessage(error: unknown): { code: string; message: string } {
  if (error instanceof NfceError) return { code: error.code, message: error.detail.text ?? NFCE_ERROR_MESSAGES[error.code] };
  return { code: "FISCAL_UNAVAILABLE", message: "Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar de novo." };
}
