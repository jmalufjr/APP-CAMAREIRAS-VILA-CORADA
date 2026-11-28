import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { changeConsumptionReview } from "@/gestao/lib/integrations/consumos/consumption-review.server";

export async function POST(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  if (!identity || identity.readOnly || !identity.pageAccess.includes("consumption"))
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403 });
  try {
    const body = await request.json() as Record<string, unknown>;
    if (!body || !["link", "finalize", "reopen"].includes(String(body.action)))
      return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    const revision = await changeConsumptionReview({
      accountId: String(body.accountId ?? ""), reference: typeof body.reference === "string" ? body.reference : null,
      action: body.action as "link" | "finalize" | "reopen",
      expectedRevision: Number(body.expectedRevision), expectedVersion: Number(body.expectedVersion),
      expectedTotalCents: Number(body.expectedTotalCents), actor: identity.username,
    });
    return NextResponse.json({ revision }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const code = error instanceof Error ? error.message : "CONSUMPTION_REVIEW_FAILED";
    const userMessage: Record<string, string> = {
      CONSUMPTION_SOURCE_CHANGED: "A conta mudou no app. Atualize a página e revise novamente.",
      CONSUMPTION_ACCOUNT_OPEN: "Feche a conta no app antes de finalizar.",
      CONSUMPTION_LINK_UNVERIFIED: "A reserva não corresponde à suíte verificada.",
      CONSUMPTION_REVIEW_CONFLICT: "Outra revisão foi salva. Atualize a página.",
      CONSUMPTION_NOT_FULLY_RECEIVED: "Integre a cobrança e distribua o recebimento integral antes de finalizar.",
      CONSUMPTION_NOT_RECONCILED: "Concilie o recebimento financeiro antes de finalizar.",
      CONSUMPTION_EXCLUDED: "Restaure a conta na aba Excluídos antes de associar.",
      CONSUMPTION_HAS_DISTRIBUTION: "Há dinheiro distribuído; revise o recebimento antes de alterar a conta.",
      CONSUMPTION_NOT_LINKED: "Associe a conta a uma reserva antes de finalizar.",
    };
    const known = Object.keys(userMessage).find(key => code.includes(key));
    return NextResponse.json({ error: known ? userMessage[known] : "Não foi possível salvar a revisão. Confira os dados e tente novamente." }, { status: 409 });
  }
}
