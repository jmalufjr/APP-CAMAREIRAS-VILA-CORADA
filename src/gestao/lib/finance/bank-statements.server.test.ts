import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; steps: [string, ...unknown[]][] };
const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  calls: [] as Call[],
  /** Fila de respostas por tabela; sem fila, devolve lista vazia. */
  results: {} as Record<string, { data?: unknown; error?: unknown; count?: number }[]>,
}));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({
  rpc: mock.rpc,
  from: (table: string) => {
    const call: Call = { table, steps: [] };
    mock.calls.push(call);
    const next = () => Promise.resolve(mock.results[table]?.shift() ?? { data: [], error: null, count: 0 });
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "neq", "in", "is", "not", "gt", "lt", "gte", "lte", "or", "ilike", "order", "range", "limit"])
      chain[method] = (...args: unknown[]) => { call.steps.push([method, ...args]); return chain; };
    chain.maybeSingle = () => next().then(result => ({ ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data ?? null }));
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => next().then(resolve, reject);
    return chain;
  },
}) }));

import { bankEntrySearchFilter, bankSummary, categorizeBankEntries, changeBankMatch, listBankCategories, listBankEntries, listReceiptCandidates, listReconciliationAccounts, listRefundCandidates, matchBankGroup } from "./bank-statements.server";

const ACCOUNT = "b5c0e241-9e16-41dc-9a4a-728178a243c0";
const queue = (table: string, ...results: { data?: unknown; error?: unknown; count?: number }[]) => { mock.results[table] = [...(mock.results[table] ?? []), ...results]; };
const stepsOf = (table: string, index = 0) => mock.calls.filter(call => call.table === table)[index]?.steps ?? [];
const entry = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({ id, account_id: ACCOUNT, posted_on: "2026-08-02", amount_cents: amount,
  description: "Pix - Recebido · 02/08 10:15 12345678901 MARIA DA SILVA", document_number: null, bank_type: null, matched_at: null,
  category_code: null, category_note: null, reservation_reference: null, difference_cents: 0, ...extra });

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  mock.rpc.mockReset(); mock.calls.length = 0; mock.results = {};
  queue("properties", { data: { id: "property" } });
  queue("financial_accounts", { data: { id: ACCOUNT } });
});

describe("busca no extrato", () => {
  it("texto procura descrição, documento e reserva; valor procura entrada e saída", () => {
    expect(bankEntrySearchFilter("maria silva")).toBe(["description", "document_number", "reservation_reference", "category_note"].map(column => `${column}.ilike."%maria%silva%"`).join(","));
    expect(bankEntrySearchFilter("João")).toContain('description.ilike."%João%"');
    expect(bankEntrySearchFilter("João")).toContain('description.ilike."%Joao%"');
    expect(bankEntrySearchFilter("150")).toBe("and(amount_cents.gte.15000,amount_cents.lte.15099),and(amount_cents.gte.-15099,amount_cents.lte.-15000)");
    expect(bankEntrySearchFilter("150,00")).toBe("and(amount_cents.gte.15000,amount_cents.lte.15000),and(amount_cents.gte.-15000,amount_cents.lte.-15000)");
    expect(bankEntrySearchFilter('a,b)"(')).toContain('description.ilike."%a%b%"');
    expect(bankEntrySearchFilter("  ")).toBeNull();
  });
});

describe("listBankEntries", () => {
  it("filtra por sentido, situação, categoria, mês e busca", async () => {
    queue("bank_statement_entries", { data: [], count: 0 });
    await listBankEntries({ accountId: ACCOUNT, page: 1, direction: "credit", situation: "open", category: "outra_entrada", month: "2026-02", search: "ana" });
    const steps = stepsOf("bank_statement_entries");
    expect(steps).toContainEqual(["gt", "amount_cents", 0]);
    expect(steps).toContainEqual(["is", "matched_at", null]);
    expect(steps).toContainEqual(["or", "category_code.is.null,category_code.in.(consumo_hospede,hospedagem_sem_lancamento,repasse_ota_pendente,entrada_a_identificar)"]);
    expect(steps).toContainEqual(["eq", "category_code", "outra_entrada"]);
    expect(steps).toContainEqual(["gte", "posted_on", "2026-02-01"]);
    expect(steps).toContainEqual(["lte", "posted_on", "2026-02-28"]);
    expect(steps.some(step => step[0] === "or" && String(step[1]).includes("%ana%"))).toBe(true);
  });
  it("as que não precisam conciliar deixam de fora as categorias pendentes", async () => {
    queue("bank_statement_entries", { data: [], count: 0 });
    await listBankEntries({ accountId: ACCOUNT, page: 1, direction: "credit", situation: "classified" });
    const steps = stepsOf("bank_statement_entries");
    expect(steps).toContainEqual(["not", "category_code", "is", null]);
    expect(steps).toContainEqual(["not", "category_code", "in", "(consumo_hospede,hospedagem_sem_lancamento,repasse_ota_pendente,entrada_a_identificar)"]);
  });
  it("na busca, diz quantos há em cada situação", async () => {
    queue("bank_statement_entries", { count: 0 }, { count: 3 }, { count: 1 }, { count: 4 }, { data: [], count: 0 });
    expect((await listBankEntries({ accountId: ACCOUNT, page: 1, direction: "credit", situation: "open", search: "maria" })).counts).toEqual({ open: 0, matched: 3, classified: 1, all: 4 });
    queue("properties", { data: { id: "property" } }); queue("financial_accounts", { data: { id: ACCOUNT } }); queue("bank_statement_entries", { data: [], count: 0 });
    expect((await listBankEntries({ accountId: ACCOUNT, page: 1, direction: "credit", situation: "open" })).counts).toBeNull();
  });
  it("saída conciliada não existe: nem consulta", async () => {
    expect(await listBankEntries({ accountId: ACCOUNT, page: 1, direction: "debit", situation: "matched" })).toEqual({ entries: [], count: 0, page: 1, counts: null });
    expect(stepsOf("bank_statement_entries")).toEqual([]);
  });
  it("monta situação, pagador, categoria e o grupo conciliado com a diferença somada", async () => {
    queue("bank_statement_entries",
      { data: [entry("e1", 30000, { matched_at: "2026-08-03T10:00:00Z" }), entry("e3", 500, { category_code: "resgate_aplicacao", category_note: "CDB" }), entry("e4", -900)], count: 3 },
      { data: [{ id: "e2", difference_cents: -250 }] });
    queue("bank_entry_categories", { data: [{ code: "resgate_aplicacao", label: "Resgate de aplicação" }] });
    queue("bank_statement_matches", { data: [{ entry_id: "e1", receipt_id: "r1" }] }, { data: [{ entry_id: "e1", receipt_id: "r1" }, { entry_id: "e2", receipt_id: "r1" }] });
    queue("financial_receipts", { data: [{ id: "r1", receipt_code: "REC-000001", amount_cents: 50250 }] });
    const { entries, count } = await listBankEntries({ accountId: ACCOUNT, page: 1 });
    expect(count).toBe(3);
    expect(entries[0]).toMatchObject({ id: "e1", situation: "matched", payerName: "MARIA DA SILVA", groupSize: 2, differenceCents: -250,
      receipts: [{ id: "r1", code: "REC-000001", amountCents: 50250 }] });
    expect(entries[1]).toMatchObject({ id: "e3", situation: "classified", categoryCode: "resgate_aplicacao", categoryLabel: "Resgate de aplicação", categoryNote: "CDB", groupSize: 0, receipts: [] });
    expect(entries[2]).toMatchObject({ id: "e4", situation: "open", amountCents: -900, categoryLabel: null });
  });
  it("página que deixou de existir (416 do banco): conta de novo e devolve a última página que existe", async () => {
    queue("bank_statement_entries",
      { data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" } },
      { data: null, count: 60 },
      { data: [entry("e9", 1200)], count: 60 });
    const result = await listBankEntries({ accountId: ACCOUNT, page: 3, direction: "credit", situation: "open" });
    expect(result).toMatchObject({ count: 60, page: 2, entries: [{ id: "e9" }] });
    expect(stepsOf("bank_statement_entries", 0)).toContainEqual(["range", 100, 149]);
    expect(stepsOf("bank_statement_entries", 1)).toContainEqual(["select", "id", { count: "exact", head: true }]);
    expect(stepsOf("bank_statement_entries", 2)).toContainEqual(["range", 50, 99]);
  });
  it("página vazia com itens antes dela: volta para a última; sem nenhum item, devolve vazio na página 1", async () => {
    queue("bank_statement_entries", { data: [], count: 50 }, { data: [entry("e1", 900)], count: 50 });
    expect(await listBankEntries({ accountId: ACCOUNT, page: 2 })).toMatchObject({ count: 50, page: 1, entries: [{ id: "e1" }] });
    queue("properties", { data: { id: "property" } }); queue("financial_accounts", { data: { id: ACCOUNT } });
    queue("bank_statement_entries", { data: [], count: 0 });
    expect(await listBankEntries({ accountId: ACCOUNT, page: 4 })).toEqual({ entries: [], count: 0, page: 1, counts: null });
  });
  it("coluna nova ausente (migration não aplicada) vira BANK_MIGRATION_REQUIRED", async () => {
    queue("bank_statement_entries", { data: null, error: { code: "42703", message: "column bank_statement_entries.category_code does not exist" } });
    await expect(listBankEntries({ accountId: ACCOUNT, page: 1 })).rejects.toThrow("BANK_MIGRATION_REQUIRED");
  });
  it("conta que não é bancária desta propriedade: BANK_ACCOUNT_UNAVAILABLE", async () => {
    mock.results.financial_accounts = [{ data: null }];
    await expect(listBankEntries({ accountId: ACCOUNT, page: 1 })).rejects.toThrow("BANK_ACCOUNT_UNAVAILABLE");
  });
});

describe("bankSummary", () => {
  it("separa entradas e saídas por situação; as entradas do sistema sem extrato são de todos os meses", async () => {
    queue("bank_statement_entries", { data: [
      { posted_on: "2026-08-01", amount_cents: 1000, matched_at: "x", category_code: null },
      { posted_on: "2026-08-02", amount_cents: 2000, matched_at: null, category_code: "pix_devolvido" },
      { posted_on: "2026-08-03", amount_cents: 3000, matched_at: null, category_code: null },
      { posted_on: "2026-08-04", amount_cents: -400, matched_at: null, category_code: "energia" },
      { posted_on: "2026-08-05", amount_cents: -500, matched_at: null, category_code: null },
      { posted_on: "2026-07-05", amount_cents: -700, matched_at: null, category_code: null },
    ] });
    queue("bank_statement_matches", { data: [{ receipt_id: "r1" }] });
    queue("financial_receipts", { data: [{ id: "r1", amount_cents: 1000, method: "pix" }, { id: "r2", amount_cents: 800, method: "pix" }, { id: "r3", amount_cents: 300, method: "cash" }] });
    const summary = await bankSummary({ accountId: ACCOUNT, month: "2026-08" });
    expect(summary.credits).toEqual({ open: { count: 1, cents: 3000 }, matched: { count: 1, cents: 1000 }, classified: { count: 1, cents: 2000 }, total: { count: 3, cents: 6000 } });
    expect(summary.debits).toEqual({ open: { count: 1, cents: -500 }, classified: { count: 1, cents: -400 }, total: { count: 2, cents: -900 } });
    expect(summary.receiptsWithoutBank).toEqual({ count: 1, cents: 800 });
    expect(summary.cashReceipts).toEqual({ count: 1, cents: 300 });
    expect(summary.months).toEqual(["2026-08", "2026-07"]);
    // O mês vale para o extrato; as entradas do sistema sem extrato são o mesmo universo da lista "No sistema".
    expect(stepsOf("financial_receipts").some(step => step[1] === "effective_date")).toBe(false);
  });
});

describe("listReceiptCandidates", () => {
  it("só as sem extrato e fora dinheiro, ordenadas pela proximidade, com reserva, hóspede e Sugestão", async () => {
    queue("financial_receipts", { data: [
      { id: "r1", receipt_code: "REC-1", effective_date: "2026-08-01", amount_cents: 70000, description: null, status: "allocated", method: "pix" },
      { id: "r2", receipt_code: "REC-2", effective_date: "2026-08-03", amount_cents: 50000, description: "Sinal", status: "allocated", method: "pix" },
      { id: "r3", receipt_code: "REC-3", effective_date: "2026-08-02", amount_cents: 50000, description: "Já ligada", status: "reconciled", method: "pix" },
      { id: "r4", receipt_code: "REC-4", effective_date: "2026-06-01", amount_cents: 50000, description: null, status: "unmatched", method: "cash" },
    ] });
    queue("bank_statement_matches", { data: [{ receipt_id: "r3" }] });
    queue("receipt_distributions", { data: [
      { receipt_id: "r2", amount_cents: 40000, charge: { reservation_external_id: "x1", reservation_reference: "AB12C", listing_name: "Suíte 01", kind: "lodging" } },
      { receipt_id: "r2", amount_cents: 10000, charge: { reservation_external_id: "x2", reservation_reference: "ZZ99Z", listing_name: "Suíte 02", kind: "consumption" } },
    ] });
    queue("client_reservations", { data: [{ reservation_external_id: "x1", client_id: "c1" }] });
    queue("clients", { data: [{ id: "c1", name: "Maria da Silva" }] });
    queue("reservation_receivables", { data: [{ reservation_external_id: "x2", guest_name: "João Souza" }] });
    const { candidates, count } = await listReceiptCandidates({ accountId: ACCOUNT, page: 1, reference: { amountCents: 50000, postedOn: "2026-08-02" } });
    expect(count).toBe(2);
    expect(candidates.map(item => item.id)).toEqual(["r2", "r1"]);
    expect(candidates[0]).toMatchObject({ code: "REC-2", method: "pix", matched: false, bankState: "without", suggestion: true, amountDeltaCents: 0, dayDistance: 1,
      guestName: "Maria da Silva", reservationCount: 2,
      reservations: [{ reference: "AB12C", guestName: "Maria da Silva", cents: 40000 }, { reference: "ZZ99Z", guestName: "João Souza", cents: 10000 }] });
    expect(candidates[1]).toMatchObject({ id: "r1", amountDeltaCents: 20000, suggestion: false, description: "Entrada financeira", reservations: [] });
  });
  it("com todas (scope all) o dinheiro e as já ligadas aparecem; página além do fim volta para a última", async () => {
    const receipts = { data: [
      { id: "r1", receipt_code: "REC-1", effective_date: "2026-08-01", amount_cents: 70000, description: null, status: "allocated", method: "pix" },
      { id: "r3", receipt_code: "REC-3", effective_date: "2026-08-02", amount_cents: 50000, description: null, status: "reconciled", method: "pix" },
      { id: "r4", receipt_code: "REC-4", effective_date: "2026-06-01", amount_cents: 50000, description: null, status: "unmatched", method: "cash" },
    ] };
    queue("financial_receipts", receipts);
    queue("bank_statement_matches", { data: [{ receipt_id: "r3" }] });
    const all = await listReceiptCandidates({ accountId: ACCOUNT, page: 1, scope: "all" });
    expect(all.candidates.map(item => [item.id, item.bankState])).toEqual([["r3", "with"], ["r1", "without"], ["r4", "cash"]]);
    expect(all.totals).toEqual({ open: { count: 1, cents: 70000 }, matched: { count: 2, cents: 100000 }, all: { count: 3, cents: 170000 }, cash: { count: 1, cents: 50000 } });
    expect(all.months).toEqual(["2026-08", "2026-06"]);
    queue("properties", { data: { id: "property" } }); queue("financial_accounts", { data: { id: ACCOUNT } });
    queue("financial_receipts", receipts); queue("bank_statement_matches", { data: [{ receipt_id: "r3" }] });
    expect((await listReceiptCandidates({ accountId: ACCOUNT, page: 1, scope: "matched", month: "2026-08" })).candidates.map(item => item.id)).toEqual(["r3"]);
    queue("properties", { data: { id: "property" } }); queue("financial_accounts", { data: { id: ACCOUNT } });
    queue("financial_receipts", receipts); queue("bank_statement_matches", { data: [{ receipt_id: "r3" }] });
    expect(await listReceiptCandidates({ accountId: ACCOUNT, page: 7 })).toMatchObject({ page: 1, count: 1, candidates: [{ id: "r1" }] });
  });
  it("conta sem extrato: Érika e outros já conferidas; cartão continua pendente", async () => {
    const receipts = { data: [{ id: "r1", receipt_code: "REC-1", effective_date: "2026-08-01", amount_cents: 70000, description: null, status: "allocated", method: "pix" }] };
    mock.results = {};
    for (const kind of ["other", "card"]) { queue("properties", { data: { id: "property" } }); queue("financial_accounts", { data: { id: ACCOUNT, kind } }); queue("financial_receipts", receipts); }
    expect((await listReceiptCandidates({ accountId: ACCOUNT, page: 1, scope: "all" })).candidates[0].bankState).toBe("cash");
    expect((await listReceiptCandidates({ accountId: ACCOUNT, page: 1, scope: "open" })).candidates[0].bankState).toBe("without");
  });
  it("lista todas as contas, com as de banco na frente", async () => {
    mock.results = {}; queue("properties", { data: { id: "property" } });
    queue("financial_accounts", { data: [{ id: "c", name: "Cartão", bank_name: null, active: true, kind: "card" }, { id: "p", name: "Principal", bank_name: "Banco", active: true, kind: "bank" }] });
    expect((await listReconciliationAccounts()).map(account => [account.id, account.kind])).toEqual([["p", "bank"], ["c", "card"]]);
  });
  it("busca por hóspede ou reserva lê tudo em páginas, com ordem estável e sem teto fixo", async () => {
    queue("financial_receipts", { data: [
      { id: "r1", receipt_code: "REC-1", effective_date: "2026-08-01", amount_cents: 70000, description: null, status: "allocated", method: "pix" },
      { id: "r2", receipt_code: "REC-2", effective_date: "2026-08-03", amount_cents: 999, description: null, status: "allocated", method: "pix" },
    ] });
    queue("clients", { data: [{ id: "c1", name: "Mária Souza" }, { id: "c9", name: "Mirna" }] });
    queue("client_reservations", { data: [{ reservation_external_id: "x1" }] });
    queue("stay_charges", { data: [] }, { data: [{ id: "ch1" }] });
    queue("receipt_distributions", { data: [{ receipt_id: "r2" }] });
    expect((await listReceiptCandidates({ accountId: ACCOUNT, page: 1, search: "maria" })).candidates.map(item => item.id)).toEqual(["r2"]);
    for (const table of ["clients", "reservation_receivables", "stay_charges"]) {
      const steps = stepsOf(table);
      expect(steps.some(step => step[0] === "limit"), table).toBe(false);
      expect(steps, table).toContainEqual(["order", "id"]);
      expect(steps, table).toContainEqual(["range", 0, 999]);
    }
  });
  it("busca por valor e por texto sem acento", async () => {
    const receipts = { data: [
      { id: "r1", receipt_code: "REC-1", effective_date: "2026-08-01", amount_cents: 15000, description: "Diária", status: "allocated", method: "pix" },
      { id: "r2", receipt_code: "REC-2", effective_date: "2026-08-03", amount_cents: 999, description: "Depósito João", status: "allocated", method: "pix" },
    ] };
    queue("financial_receipts", receipts);
    expect((await listReceiptCandidates({ accountId: ACCOUNT, page: 1, search: "150,00" })).candidates.map(item => item.id)).toEqual(["r1"]);
    queue("properties", { data: { id: "property" } }); queue("financial_accounts", { data: { id: ACCOUNT } }); queue("financial_receipts", receipts);
    expect((await listReceiptCandidates({ accountId: ACCOUNT, page: 1, search: "joao" })).candidates.map(item => item.id)).toEqual(["r2"]);
  });
});

describe("devolução descontada", () => {
  it("a entrada conciliada mostra a devolução, e a saída mostra de onde foi descontada", async () => {
    queue("bank_statement_entries",
      { data: [entry("c1", 648000, { matched_at: "2026-08-03T10:00:00Z" }), entry("d1", -324000, { category_code: "devolucao_hospede", refund_of_entry_id: "c1" })], count: 2 },
      { data: [{ ...entry("d1", -324000), refund_of_entry_id: "c1" }] }, { data: [entry("c1", 648000)] });
    queue("bank_statement_matches", { data: [{ entry_id: "c1", receipt_id: "r1" }] }, { data: [{ entry_id: "c1", receipt_id: "r1" }] });
    queue("financial_receipts", { data: [{ id: "r1", receipt_code: "REC-1", amount_cents: 324000 }] });
    const { entries } = await listBankEntries({ accountId: ACCOUNT, page: 1 });
    expect(entries[0]).toMatchObject({ id: "c1", refunds: [{ id: "d1", amountCents: -324000 }], refundOf: null });
    expect(entries[1]).toMatchObject({ id: "d1", situation: "classified", refunds: [], refundOf: { id: "c1", amountCents: 648000 } });
  });
  it("oferece a mesma pessoa primeiro, depois as classificadas como devolução; saída comum fica de fora", async () => {
    const out = (id: string, amount: number, name: string, category: string | null) => entry(id, amount, { description: `Pix - Enviado · 04/08 10:00 ${name}`, category_code: category });
    queue("bank_statement_entries", { data: [entry("c1", 648000)] },
      { data: [out("d1", -1000, "PADARIA CENTRAL LTDA", null), out("d2", -5000, "ANA PAULA LIMA", "devolucao_hospede"), out("d3", -324000, "Maria Da", null)] });
    expect((await listRefundCandidates({ accountId: ACCOUNT, entryIds: ["c1"] })).map(item => [item.id, item.likely])).toEqual([["d3", true], ["d2", false]]);
    const steps = stepsOf("bank_statement_entries", 1);
    expect(steps).toContainEqual(["gt", "amount_cents", -648000]);
    expect(steps).toContainEqual(["gte", "posted_on", "2026-08-02"]);
    expect(steps).toContainEqual(["is", "refund_of_entry_id", null]);
  });
  it("concilia descontando pela função com devoluções", async () => {
    mock.rpc.mockResolvedValue({ data: 0, error: null });
    await matchBankGroup({ accountId: ACCOUNT, entryIds: ["c1"], receiptIds: ["r1"], refundIds: ["d1"], allowDifference: false, actor: "ana" });
    expect(mock.rpc).toHaveBeenCalledWith("match_bank_statement_group_with_refunds", expect.objectContaining({ target_entries: ["c1"], target_refunds: ["d1"] }));
    mock.rpc.mockResolvedValue({ data: null, error: { message: "BANK_REFUND_UNAVAILABLE" } });
    queue("properties", { data: { id: "property" } });
    await expect(matchBankGroup({ accountId: ACCOUNT, entryIds: ["c1"], receiptIds: ["r1"], refundIds: ["d1"], allowDifference: false, actor: "ana" })).rejects.toThrow("BANK_REFUND_UNAVAILABLE");
  });
});

describe("categorias", () => {
  it("lista as ativas, na ordem, por sentido", async () => {
    queue("bank_entry_categories", { data: [{ code: "energia", label: "Energia", direction: "debit" }] });
    expect(await listBankCategories("debit")).toEqual([{ code: "energia", label: "Energia", direction: "debit" }]);
    const steps = stepsOf("bank_entry_categories");
    expect(steps).toContainEqual(["eq", "active", true]);
    expect(steps).toContainEqual(["eq", "direction", "debit"]);
    expect(steps).toContainEqual(["order", "position"]);
  });
  it("tabela ausente vira BANK_MIGRATION_REQUIRED", async () => {
    queue("bank_entry_categories", { data: null, error: { code: "PGRST205", message: "Could not find the table 'gestao.bank_entry_categories' in the schema cache" } });
    await expect(listBankCategories()).rejects.toThrow("BANK_MIGRATION_REQUIRED");
  });
});

describe("conciliar, desfazer e classificar", () => {
  it("concilia o grupo pela função nova e devolve a diferença como número", async () => {
    mock.rpc.mockResolvedValue({ data: "-350", error: null });
    expect(await matchBankGroup({ accountId: ACCOUNT, entryIds: ["e1", "e2"], receiptIds: ["r1"], allowDifference: true, actor: "ana" })).toEqual({ differenceCents: -350 });
    expect(mock.rpc).toHaveBeenCalledWith("match_bank_statement_group", { target_property: "property", target_account: ACCOUNT,
      target_entries: ["e1", "e2"], target_receipts: ["r1"], allow_difference: true, actor_name: "ana" });
  });
  it("traduz os erros da função; função ausente vira BANK_MIGRATION_REQUIRED", async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: "BANK_MATCH_AMOUNT_MISMATCH" } });
    await expect(matchBankGroup({ accountId: ACCOUNT, entryIds: ["e1"], receiptIds: ["r1"], allowDifference: false, actor: "ana" })).rejects.toThrow("BANK_MATCH_AMOUNT_MISMATCH");
    queue("properties", { data: { id: "property" } });
    mock.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Could not find the function gestao.match_bank_statement_group" } });
    await expect(matchBankGroup({ accountId: ACCOUNT, entryIds: ["e1"], receiptIds: ["r1"], allowDifference: false, actor: "ana" })).rejects.toThrow("BANK_MIGRATION_REQUIRED");
    queue("properties", { data: { id: "property" } });
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: "qualquer outra coisa" } });
    await expect(matchBankGroup({ accountId: ACCOUNT, entryIds: ["e1"], receiptIds: ["r1"], allowDifference: false, actor: "ana" })).rejects.toThrow("BANK_MATCH_FAILED");
  });
  it("desfazer usa a função de desfazer; conciliar pela rota antiga exige soma exata", async () => {
    mock.rpc.mockResolvedValue({ data: null, error: null });
    await changeBankMatch(ACCOUNT, "e1", null, "ana");
    expect(mock.rpc).toHaveBeenLastCalledWith("unmatch_bank_statement_entry", { target_property: "property", target_account: ACCOUNT, target_entry: "e1", actor_name: "ana" });
    queue("properties", { data: { id: "property" } });
    mock.rpc.mockResolvedValue({ data: 0, error: null });
    await changeBankMatch(ACCOUNT, "e1", ["r1", "r2"], "ana");
    expect(mock.rpc).toHaveBeenLastCalledWith("match_bank_statement_group", expect.objectContaining({ target_entries: ["e1"], target_receipts: ["r1", "r2"], allow_difference: false }));
  });
  it("classifica um a um: grava os que passam e devolve os recusados", async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "BANK_ENTRY_UNAVAILABLE" } })
      .mockResolvedValueOnce({ data: null, error: null });
    const result = await categorizeBankEntries({ accountId: ACCOUNT, entryIds: ["e1", "e2", "e3"], categoryCode: "energia", note: "conta de luz", reservationReference: null, actor: "ana" });
    expect(result).toEqual({ total: 3, done: 2, doneIds: ["e1", "e3"], failed: [{ id: "e2", code: "BANK_ENTRY_UNAVAILABLE" }], interrupted: null });
    expect(mock.rpc).toHaveBeenNthCalledWith(1, "categorize_bank_statement_entry", { target_property: "property", target_account: ACCOUNT, target_entry: "e1",
      target_category: "energia", note_text: "conta de luz", reservation_ref: null, actor_name: "ana" });
  });
  it("erro geral depois de já ter gravado: para o lote e devolve o parcial, sem lançar", async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "fetch failed" } })
      .mockResolvedValueOnce({ data: null, error: null });
    const result = await categorizeBankEntries({ accountId: ACCOUNT, entryIds: ["e1", "e2", "e3"], categoryCode: "energia", actor: "ana" });
    expect(result).toEqual({ total: 3, done: 1, doneIds: ["e1"], failed: [], interrupted: "BANK_CATEGORY_FAILED" });
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
  it("tirar a classificação nunca manda observação nem reserva; erro geral sem nada gravado é lançado", async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: null });
    await categorizeBankEntries({ accountId: ACCOUNT, entryIds: ["e1"], categoryCode: null, note: "sobra", reservationReference: "AB12C", actor: "ana" });
    expect(mock.rpc).toHaveBeenCalledWith("categorize_bank_statement_entry", expect.objectContaining({ target_category: null, note_text: null, reservation_ref: null }));
    queue("properties", { data: { id: "property" } });
    mock.rpc.mockReset().mockResolvedValue({ data: null, error: { message: "Could not find the function gestao.categorize_bank_statement_entry" } });
    await expect(categorizeBankEntries({ accountId: ACCOUNT, entryIds: ["e1", "e2"], categoryCode: "energia", actor: "ana" })).rejects.toThrow("BANK_MIGRATION_REQUIRED");
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
