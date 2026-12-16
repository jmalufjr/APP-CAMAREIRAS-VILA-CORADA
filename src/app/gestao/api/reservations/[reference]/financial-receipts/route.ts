import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { isOffBankMethod, parseNewFinancialReceiptInput } from "@/gestao/lib/finance/financial-receipts";
import { createReservationFinancialReceipt } from "@/gestao/lib/finance/financial-receipts.server";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  const identity = requestSessionIdentity(request);
  if (!identity || identity.readOnly || !identity.pageAccess.includes("reservations") || !identity.pageAccess.includes("financial_receipts"))
    return reply({ error: "Sem acesso à edição financeira desta reserva." }, 403);
  const { reference } = await params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return reply({ error: "Reserva inválida." }, 400);
  const input = parseNewFinancialReceiptInput(await request.json().catch(() => null));
  if (!input?.requestId) return reply({ error: "Confira os dados da entrada antes de salvar." }, 400);
  try {
    const receiptId = await createReservationFinancialReceipt(reference, input, identity.username);
    return reply({ receiptId, distributed: true, reconciliation: isOffBankMethod(input.method) ? "reconciled" : "pending" }, 201);
  } catch (caught) {
    const code = caught instanceof Error ? caught.message : "";
    if (code === "RESERVATION_DIRECT_BALANCE_INSUFFICIENT") return reply({ error: "O valor excede os saldos diretos pendentes desta reserva. Confira hospedagem, extras e consumo." }, 409);
    if (/DISTRIBUTION_CONFLICT|CHARGE_OVERDISTRIBUTED|IDEMPOTENCY_CONFLICT/.test(code))
      return reply({ error: "O saldo mudou. Atualize a reserva antes de tentar novamente; nenhuma entrada parcial foi criada." }, 409);
    if (/FINANCIAL_ACCOUNT_REQUIRED|FINANCIAL_ACCOUNT_METHOD_MISMATCH|RECEIPT_BEFORE_OPENING_DATE/.test(code))
      return reply({ error: "Confira a conta, o método e a data do recebimento." }, 400);
    return reply({ error: "Não foi possível registrar e distribuir a entrada. Confira Transações antes de tentar novamente." }, 503);
  }
}
