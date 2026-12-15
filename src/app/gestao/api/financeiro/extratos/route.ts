import { NextRequest } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { bankSummary, importStatement, listBankCategories, listBankEntries, listBankImports, listReceiptCandidates, listRefundCandidates, previewStatement } from "@/gestao/lib/finance/bank-statements.server";
import { BANK_DIRECTIONS, BANK_SITUATION_FILTERS, CATEGORY_CODE_PATTERN, MATCH_MAX_ENTRIES, RECEIPT_SCOPES, type BankDirection, type BankSituationFilter, type ReceiptScope } from "@/gestao/lib/finance/bank-entry-situation";
import { isUuid } from "@/gestao/lib/finance/reservation-receivables";
import { isCalendarDate } from "@/gestao/lib/finance/transaction-classification";
import { json, pageParam, readFailure } from "./respostas";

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
const invalid = () => json({ error: "Filtro inválido." }, 400);
/** Filtro antigo (status=...) traduzido para sentido + situação. */
const LEGACY_STATUS: Record<string, { direction: BankDirection | null; situation: BankSituationFilter }> = {
  credits: { direction: "credit", situation: "open" }, pending: { direction: "credit", situation: "open" },
  internal: { direction: "credit", situation: "classified" }, matched: { direction: "credit", situation: "matched" },
  debits: { direction: "debit", situation: "all" }, all: { direction: null, situation: "all" },
};

export async function GET(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return json({ error: "Não autorizado." }, 401);
  const params = request.nextUrl.searchParams;
  const view = params.get("view");
  const directionParam = params.get("direction");
  if (directionParam !== null && !(BANK_DIRECTIONS as readonly string[]).includes(directionParam)) return invalid();
  const direction = directionParam as BankDirection | null;
  try {
    // Categorias não dependem da conta.
    if (view === "categories") return json({ categories: await listBankCategories(direction) });
    const accountId = params.get("accountId") ?? "";
    if (!isUuid(accountId)) return json({ error: "Selecione uma conta bancária." }, 400);
    if (view === "imports") return json({ imports: await listBankImports(accountId) });
    if (view === "refunds") {
      const entryIds = (params.get("entryIds") ?? "").split(",");
      if (entryIds.length > MATCH_MAX_ENTRIES || !entryIds.every(isUuid)) return invalid();
      return json({ refunds: await listRefundCandidates({ accountId, entryIds }) });
    }
    const month = params.get("month") || null;
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return invalid();
    if (view === "summary") return json(await bankSummary({ accountId, month }));
    const page = pageParam(params.get("page"));
    const search = params.get("search") ?? "";
    if (page === null || search.length > 80) return invalid();
    if (view === "candidates") {
      // Referência = soma e data do que está marcado no banco. Os dois juntos, ou nenhum.
      const amountParam = params.get("amountCents");
      const postedOn = params.get("postedOn");
      const scope = params.get("scope") ?? "open";
      if ((amountParam === null) !== (postedOn === null) || !(RECEIPT_SCOPES as readonly string[]).includes(scope)) return invalid();
      let reference: { amountCents: number; postedOn: string } | null = null;
      if (amountParam !== null && postedOn !== null) {
        const amountCents = Number(amountParam);
        if (!/^\d{1,13}$/.test(amountParam) || amountCents < 1 || !isCalendarDate(postedOn)) return invalid();
        reference = { amountCents, postedOn };
      }
      return json(await listReceiptCandidates({ accountId, page, search, reference, scope: scope as ReceiptScope, month }));
    }
    if (view !== null) return invalid();
    const category = params.get("category") || null;
    if (category && !CATEGORY_CODE_PATTERN.test(category)) return invalid();
    const situationParam = params.get("situation");
    const legacy = params.get("status");
    let filter: { direction: BankDirection | null; situation: BankSituationFilter };
    if (situationParam !== null || directionParam !== null || legacy === null) {
      const situation = situationParam ?? "all";
      if (!(BANK_SITUATION_FILTERS as readonly string[]).includes(situation) || (direction === "debit" && situation === "matched")) return invalid();
      filter = { direction, situation: situation as BankSituationFilter };
    } else {
      if (!Object.hasOwn(LEGACY_STATUS, legacy)) return invalid();
      filter = LEGACY_STATUS[legacy];
    }
    return json(await listBankEntries({ accountId, page, month, category, search, ...filter }));
  } catch (caught) { return readFailure(caught); }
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
