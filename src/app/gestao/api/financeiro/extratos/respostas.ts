import { NextResponse } from "next/server";

/** Resposta JSON das rotas do extrato: nunca fica em cache. */
export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Mensagens das ações de conciliar, desfazer e classificar. */
export const actionErrors: Record<string, string> = {
  BANK_MATCH_AMOUNT_MISMATCH: "Os valores do banco e do sistema não fecham. Confira a seleção ou a diferença permitida.",
  BANK_MATCH_INVALID: "Seleção inválida: junte várias entradas do banco a uma entrada do sistema, ou uma entrada do banco a várias do sistema.",
  BANK_MATCH_FORBIDDEN: "Esta ação não está liberada para este acesso.",
  BANK_RECEIPT_UNAVAILABLE: "Uma entrada do sistema já está ligada a outro movimento ou foi cancelada. Atualize a página.",
  BANK_ENTRY_UNAVAILABLE: "O movimento do banco mudou de situação. Atualize a página.",
  BANK_REFUND_UNAVAILABLE: "A devolução marcada não pode ser descontada: já foi usada, é de outra categoria ou é anterior à entrada. Atualize a página.",
  BANK_RECEIPT_CHANGED: "A situação da entrada mudou. Atualize antes de desfazer.",
  BANK_CATEGORY_INVALID: "Esta categoria não vale para este movimento.",
  BANK_ACCOUNT_UNAVAILABLE: "Conta bancária indisponível.",
  BANK_MIGRATION_REQUIRED: "A atualização do banco de dados ainda não foi aplicada.",
};
const actionStatus = (code: string) => code === "BANK_MIGRATION_REQUIRED" ? 503 : code === "BANK_MATCH_FORBIDDEN" ? 403 : 409;
export function actionFailure(caught: unknown, fallback: string) {
  const code = caught instanceof Error ? caught.message : "";
  return json({ error: actionErrors[code] ?? fallback, code: actionErrors[code] ? code : "BANK_FAILED" }, actionStatus(code));
}

/** Erro de consulta: conta inválida e filtro inválido são 400; o resto é 503. */
export function readFailure(caught: unknown) {
  const code = caught instanceof Error ? caught.message : "";
  if (code === "BANK_ACCOUNT_UNAVAILABLE") return json({ error: "Selecione uma conta bancária." }, 400);
  if (code === "BANK_DATE_INVALID") return json({ error: "Filtro inválido." }, 400);
  if (code === "BANK_MIGRATION_REQUIRED") return json({ error: actionErrors.BANK_MIGRATION_REQUIRED }, 503);
  return json({ error: "Não foi possível consultar o extrato. Tente novamente." }, 503);
}

/** Número de página da query string (1 a 100000). null = inválido. */
export function pageParam(value: string | null): number | null {
  const page = Number(value ?? "1");
  return Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : null;
}
