import { NextRequest, NextResponse } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { bankSummary, importStatement, listBankEntries, listBankImports, listReceiptCandidates, previewStatement } from "@/gestao/lib/finance/bank-statements.server";
import { BANK_FILTERS, type BankFilter } from "@/gestao/lib/finance/bank-entry-situation";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const errors: Record<string, string> = {
  BANK_ACCOUNT_UNAVAILABLE: "Selecione uma conta bancária ativa.",
  BANK_ACCOUNT_MISMATCH: "A conta identificada no OFX não corresponde à conta escolhida. Confira antes de importar.",
  BANK_MIGRATION_REQUIRED: "A atualização do banco de dados ainda não foi aplicada.",
  STATEMENT_FILE_TOO_LARGE: "O arquivo excede o limite de 5 MB ou contém dados compactados grandes demais.",
  STATEMENT_FORMAT_INVALID: "Arquivo inválido. Use OFX ou Excel (.xlsx/.excel) no formato do extrato.",
  STATEMENT_COLUMNS_INVALID: "Não encontramos as colunas Data, Lançamento e Valor no Excel.",
  STATEMENT_FORMULA_NOT_ALLOWED: "A planilha contém fórmulas. Exporte o extrato original do banco.",
  STATEMENT_DUPLICATE_ROWS: "O arquivo contém movimentos repetidos com a mesma identificação.",
  STATEMENT_ROWS_INVALID: "O arquivo não contém movimentos válidos ou excede 5.000 linhas.",
};
export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const accountId = request.nextUrl.searchParams.get("accountId") ?? "";
  if (!isUuid(accountId)) return json({ error: "Selecione uma conta bancária." }, 400);
  try {
    if (request.nextUrl.searchParams.get("view") === "imports") return json({ imports: await listBankImports(accountId) });
    const month = request.nextUrl.searchParams.get("month") || null;
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Filtro inválido." }, 400);
    if (request.nextUrl.searchParams.get("view") === "summary") return json(await bankSummary({ accountId, month }));
    if (request.nextUrl.searchParams.get("view") === "candidates") {
      const postedOn = request.nextUrl.searchParams.get("postedOn");
      const nearby = request.nextUrl.searchParams.get("mode") === "nearby";
      const page = Number(request.nextUrl.searchParams.get("page") ?? "1");
      const search = request.nextUrl.searchParams.get("search") ?? "";
      if (nearby && (!postedOn || !/^\d{4}-\d{2}-\d{2}$/.test(postedOn))
        || !Number.isInteger(page) || page < 1 || page > 100_000 || search.length > 80)
        return json({ error: "Filtro inválido." }, 400);
      const unmatchedOnly = request.nextUrl.searchParams.get("open") === "1";
      return json(await listReceiptCandidates({ accountId, page, search, postedOn, nearby, unmatchedOnly }));
    }
    const rawPage = Number(request.nextUrl.searchParams.get("page") ?? "1");
    // "pending" (nome antigo) = entradas a conciliar.
    const raw = request.nextUrl.searchParams.get("status") ?? "all";
    const status = raw === "pending" ? "credits" : raw;
    if (!Number.isInteger(rawPage) || rawPage < 1 || rawPage > 100_000 || !(BANK_FILTERS as readonly string[]).includes(status))
      return json({ error: "Filtro inválido." }, 400);
    return json(await listBankEntries({ accountId, page: rawPage, status: status as BankFilter, month }));
  } catch { return json({ error: "Não foi possível consultar o extrato. Tente novamente." }, 503); }
}

export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const identity = requestSessionIdentity(request);
  if (!identity || identity.readOnly) return json({ error: "Este acesso é somente leitura." }, 403);
  const form = await request.formData().catch(() => null);
  const accountId = form?.get("accountId");
  const file = form?.get("file");
  if (typeof accountId !== "string" || !isUuid(accountId) || !(file instanceof File))
    return json({ error: "Escolha a conta e o arquivo OFX ou Excel." }, 400);
  if (file.size === 0 || file.size > 5_000_000) return json({ error: errors.STATEMENT_FILE_TOO_LARGE }, 400);
  const intent = form?.get("intent");
  if (intent !== null && intent !== "preview" && intent !== "import") return json({ error: "Ação inválida." }, 400);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = intent === "preview" ? await previewStatement(bytes, file.name, accountId)
      : await importStatement(bytes, file.name, accountId, identity.username);
    return json(result);
  } catch (caught) {
    const code = caught instanceof Error ? caught.message : "";
    return json({ error: errors[code] ?? (code.startsWith("STATEMENT_") ? "O extrato contém uma linha inválida. Confira o arquivo original." : "Não foi possível importar o extrato; nada foi gravado.") },
      code === "BANK_MIGRATION_REQUIRED" ? 503 : 400);
  }
}
