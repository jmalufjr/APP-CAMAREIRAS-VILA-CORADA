import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { distributionErrorMessage, isUuid, parseDistributionInput } from "@/gestao/lib/finance/receipt-distributions";
import { getReceiptDistribution, replaceReceiptDistributions } from "@/gestao/lib/finance/receipt-distributions.server";

const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, { params }: Context) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { id } = await params;
  if (!isUuid(id)) return response({ error: "Entrada inválida." }, 400);
  try { return response(await getReceiptDistribution(id)); }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 503); }
}
export async function PUT(request: NextRequest, { params }: Context) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { id } = await params;
  const payload = await request.json().catch(() => null);
  const input = parseDistributionInput(payload && typeof payload === "object" && !Array.isArray(payload)
    ? { ...payload, reason: "Distribuição financeira atualizada" } : null);
  if (!isUuid(id) || !input) return response({ error: "Revise os destinos e os valores." }, 400);
  try { return response({ version: await replaceReceiptDistributions(id, input, requestSessionIdentity(request)!.username) }); }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}
