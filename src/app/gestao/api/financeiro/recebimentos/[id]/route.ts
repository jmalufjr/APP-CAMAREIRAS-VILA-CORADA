import { NextRequest, NextResponse } from "next/server";
import { parseEditedFinancialReceiptInput } from "@/gestao/lib/finance/financial-receipts";
import { updateFinancialReceipt } from "@/gestao/lib/finance/financial-receipts.server";
import { distributionErrorMessage } from "@/gestao/lib/finance/receipt-distributions";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";

const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { id } = await params;
  const input = parseEditedFinancialReceiptInput(await request.json().catch(() => null));
  if (!isUuid(id) || !input) return noStore({ error: "Revise os dados da entrada." }, 400);
  try { await updateFinancialReceipt(id, input, requestSessionIdentity(request)!.username); return noStore({ ok: true }); }
  catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/receipt_distribution_amount_check|BATCH_LOCKED/.test(message)) return noStore({ error: distributionErrorMessage(message) }, 409);
    const accountMessages: Record<string, string> = {
      FINANCIAL_ACCOUNT_REQUIRED: "Selecione uma conta ativa cadastrada.",
      FINANCIAL_ACCOUNT_METHOD_MISMATCH: "Pix e transferência exigem conta bancária. Conta da Érika fica na conta Outros: atualize a página e tente de novo.",
      RECEIPT_BEFORE_OPENING_DATE: "A data é anterior à abertura da conta.",
      ACCOUNT_CHANGE_DISTRIBUTED: "Esta entrada já está distribuída. Estorne a distribuição antes de trocar a conta.",
    };
    if (accountMessages[message]) return noStore({ error: accountMessages[message] }, 409);
    if (message === "BANK_MATCH_LOCKED") return noStore({ error: "Desfaça a conciliação com o extrato antes de editar esta entrada." }, 409);
    return noStore({ error: message.includes("MIGRATION_REQUIRED") ? "A atualização financeira precisa ser concluída antes desta operação." : "Reabra a entrada conferida antes de editar; entradas canceladas não podem ser editadas." }, 409);
  }
}
