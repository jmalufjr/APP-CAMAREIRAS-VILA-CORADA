import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { distributionErrorMessage, isUuid, parseImportedConsumptionEditInput } from "@/gestao/lib/finance/receipt-distributions";
import { getImportedConsumptionSourceItems, saveImportedConsumptionEdit } from "@/gestao/lib/finance/receipt-distributions.server";

const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const chargeId = request.nextUrl.searchParams.get("chargeId");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !isUuid(chargeId)) return response({ error: "Conta inválida." }, 400);
  try { return response({ items: await getImportedConsumptionSourceItems(reference, chargeId) }); }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return response({ error: "Não autorizado." }, 401);
  const { reference } = await params;
  const input = parseImportedConsumptionEditInput(await request.json().catch(() => null));
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference) || !input) return response({ error: "Revise os itens, a competência e o motivo da correção." }, 400);
  try { return response({ chargeId: await saveImportedConsumptionEdit(reference, input, requestSessionIdentity(request)!.username) }); }
  catch (error) { return response({ error: distributionErrorMessage(error instanceof Error ? error.message : "") }, 409); }
}
