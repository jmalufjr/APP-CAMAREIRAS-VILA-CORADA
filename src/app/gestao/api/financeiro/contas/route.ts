import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { validateFinancialAccountInput } from "@/gestao/lib/finance/financial-accounts";
import { saveFinancialAccount } from "@/gestao/lib/finance/financial-accounts.server";

export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const validation = validateFinancialAccountInput(await request.json().catch(() => null));
  if (!validation.input) return NextResponse.json({ error: validation.error }, { status: 400 });
  try {
    const id = await saveFinancialAccount(validation.input, requestSessionIdentity(request)!.username);
    return NextResponse.json({ id }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (caught) {
    const code = caught instanceof Error ? caught.message : "ACCOUNT_SAVE_FAILED";
    const messages: Record<string, string> = {
      ACCOUNT_CONFLICT: "Esta conta foi alterada em outra sessão. Atualize a página antes de salvar.",
      ACCOUNT_KIND_LOCKED: "O tipo da conta não pode mudar depois de receber movimentações.",
      ACCOUNT_NAME_LOCKED: "O nome da conta não pode mudar depois de receber movimentações.",
      OPENING_DATE_AFTER_MOVEMENT: "A data inicial não pode ser posterior à primeira movimentação.",
      IDEMPOTENCY_CONFLICT: "A solicitação já foi usada para outra alteração.",
      INVALID_FINANCIAL_ACCOUNT: "Revise os dados informados.",
    };
    return NextResponse.json({ error: messages[code] ?? "Não foi possível salvar a conta. Tente novamente." },
      { status: code === "ACCOUNT_CONFLICT" ? 409 : 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
