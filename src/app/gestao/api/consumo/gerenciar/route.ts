import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { manageConsumptionAccount } from "@/gestao/lib/integrations/consumos/consumption-review.server";

export async function POST(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  const reply = (body: unknown, status = 200) => NextResponse.json(body,
    { status, headers: { "Cache-Control": "private, no-store" } });
  if (!identity || identity.readOnly || !identity.pageAccess.includes("consumption"))
    return reply({ error: "Acesso não autorizado." }, 403);
  const body: unknown = await request.json().catch(() => null);
  const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  if (!input || !["dissociate", "exclude", "restore"].includes(String(input.action)))
    return reply({ error: "Ação inválida." }, 400);
  try {
    const revision = await manageConsumptionAccount({
      accountId: String(input.accountId ?? ""), action: input.action as "dissociate" | "exclude" | "restore",
      expectedReviewRevision: Number(input.expectedReviewRevision),
      expectedExclusionRevision: Number(input.expectedExclusionRevision), actor: identity.username,
    });
    return reply({ revision });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const message = code.includes("CONSUMPTION_HAS_DISTRIBUTION")
      ? "Há dinheiro distribuído. Estorne a distribuição antes de desassociar ou excluir."
      : code.includes("CONSUMPTION_FINALIZED")
        ? "Reabra a conta finalizada antes de desassociar ou excluir."
        : code.includes("CONSUMPTION_REVIEW_CONFLICT")
          ? "A conta mudou. Atualize a página antes de tentar novamente."
          : "Não foi possível alterar a conta. Atualize a página e tente novamente.";
    return reply({ error: message }, 409);
  }
}
