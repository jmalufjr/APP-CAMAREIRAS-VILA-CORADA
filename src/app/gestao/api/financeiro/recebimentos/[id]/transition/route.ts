import { NextRequest, NextResponse } from "next/server";
import { parseReceiptTransitionInput } from "@/gestao/lib/finance/financial-receipts";
import { transitionFinancialReceipt } from "@/gestao/lib/finance/financial-receipts.server";
import { distributionErrorMessage } from "@/gestao/lib/finance/receipt-distributions";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";

const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requestHasDirectorSession(request)) return noStore({ error: "Não autorizado." }, 401);
  const { id } = await params;
  const payload = await request.json().catch(() => null);
  const input = parseReceiptTransitionInput(payload && typeof payload === "object" && !Array.isArray(payload) && (payload.action === "reconcile" || payload.action === "reopen")
    ? { ...payload, reason: payload.action === "reconcile" ? "Conciliação bancária manual confirmada" : "Conciliação bancária manual reaberta" } : payload);
  if (!isUuid(id) || !input) return noStore({ error: "Ação ou justificativa inválida." }, 400);
  try { await transitionFinancialReceipt(id, input, requestSessionIdentity(request)!.username); return noStore({ ok: true }); }
  catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "BANK_MATCH_LOCKED") return noStore({ error: "Desfaça a conciliação com o extrato antes de alterar esta entrada." }, 409);
    if (/cancelled_receipt_distribution_check|BATCH_LOCKED/.test(message)) return noStore({ error: distributionErrorMessage(message) }, 409);
    return noStore({ error: message.includes("MIGRATION_REQUIRED") ? "A atualização financeira precisa ser concluída antes desta operação." : "Não foi possível alterar a entrada financeira." }, 409);
  }
}
