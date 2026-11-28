import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { distributionErrorMessage, parseManualConsumptionInput } from "@/gestao/lib/finance/receipt-distributions";
import { saveManualConsumption } from "@/gestao/lib/finance/receipt-distributions.server";
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const input = parseManualConsumptionInput(await request.json().catch(() => null));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !input) return response({ error: "Revise a descrição, o valor e a competência do consumo." }, 400);
  try { return response({ chargeId: await saveManualConsumption(reference, input, requestSessionIdentity(request)!.username) }); }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}
