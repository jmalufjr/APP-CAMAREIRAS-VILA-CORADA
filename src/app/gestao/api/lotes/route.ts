import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { batchError, parseBatchInput } from "@/gestao/lib/finance/ota-batches";
import { isUuid } from "@/gestao/lib/finance/receipt-distributions";
import { getOtaBatch, listOtaBatches, mutateOtaBatch } from "@/gestao/lib/finance/ota-batches.server";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 401);
  // Um lote só, em qualquer situação: é como a tela relê o lote aberto.
  const id = request.nextUrl.searchParams.get("id");
  if (id !== null) {
    if (!isUuid(id)) return reply({ error: "Filtro inválido." }, 400);
    try { const batch = await getOtaBatch(id); return batch ? reply({ batch }) : reply({ error: "Lote não encontrado." }, 404); }
    catch { return reply({ error: "Lotes indisponíveis. Tente atualizar a página." }, 503); }
  }
  const page = Number(request.nextUrl.searchParams.get("page") ?? 1), status = request.nextUrl.searchParams.get("status") ?? "open";
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !["open", "received", "cancelled"].includes(status)) return reply({ error: "Filtro inválido." }, 400);
  try { return reply(await listOtaBatches(page, status)); } catch { return reply({ error: "Lotes indisponíveis. Tente atualizar a página." }, 503); }
}
export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return reply({ error: "Não autorizado." }, 401);
  const input = parseBatchInput(await request.json().catch(() => null));
  if (!input) return reply({ error: "Revise os campos do lote, as comissões e as datas." }, 400);
  // Taking money in/out requires both operational and financial permissions.
  const identity = requestSessionIdentity(request)!;
  if (["receive", "reverse"].includes(input.action) && !identity.pageAccess.includes("financial_receipts")) return reply({ error: "A baixa e sua reversão exigem acesso a Contas a receber." }, 403);
  try { return reply({ id: await mutateOtaBatch(input, identity.username) }); }
  catch (error) { return reply({ error: batchError(error instanceof Error ? error.message : "") }, 409); }
}
