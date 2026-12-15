import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; steps: [string, ...unknown[]][] };
const mock = vi.hoisted(() => ({ calls: [] as Call[], results: {} as Record<string, { data?: unknown; error?: unknown; count?: number }[]> }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({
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

import { listReceiptIdsByFilter, getStatementMovement, listReceiptOverview, listStatementMovements, transactionsSummary } from "./transactions-overview.server";

const queue = (table: string, ...results: { data?: unknown; error?: unknown; count?: number }[]) => { mock.results[table] = [...(mock.results[table] ?? []), ...results]; };
const stepsOf = (table: string) => mock.calls.find(call => call.table === table)?.steps ?? [];
const accounts = { data: [{ id: "bank", name: "Banco do Brasil", kind: "bank" }, { id: "cash", name: "Caixa", kind: "cash" }] };

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  mock.calls.length = 0; mock.results = {};
  queue("properties", { data: { id: "property" } });
});

describe("transactionsSummary", () => {
  it("soma entradas e saídas, quebra por categoria e calcula o que já está resolvido", async () => {
    queue("financial_receipts", { data: [
      { id: "r1", amount_cents: 50000, method: "pix", account_id: "bank", distributed_cents: 50000 },
      { id: "r2", amount_cents: 30000, method: "bank_transfer", account_id: "bank", distributed_cents: 30000 },
      { id: "r3", amount_cents: 8000, method: "cash", account_id: "cash", distributed_cents: 8000 },
      { id: "r4", amount_cents: 2000, method: "pix", account_id: "bank", distributed_cents: 0 },
    ] });
    queue("bank_statement_entries", { data: [
      { amount_cents: 50000, matched_at: "x", category_code: null },
      { amount_cents: 10000, matched_at: null, category_code: "resgate_aplicacao" },
      { amount_cents: 700, matched_at: null, category_code: null },
      { amount_cents: -4000, matched_at: null, category_code: "energia" },
      { amount_cents: -1000, matched_at: null, category_code: "energia" },
      { amount_cents: -5000, matched_at: null, category_code: null },
    ] });
    queue("bank_statement_matches", { data: [{ receipt_id: "r1" }] });
    queue("financial_accounts", accounts);
    queue("bank_entry_categories", { data: [{ code: "energia", label: "Energia" }, { code: "resgate_aplicacao", label: "Resgate de aplicação" }] });
    queue("ota_settlement_batches", { data: [{ receipt_id: "r2", channel: "booking" }] });
    queue("receipt_distributions", { data: [
      { receipt_id: "r1", amount_cents: 50000, charge: { kind: "lodging" } },
      { receipt_id: "r3", amount_cents: 8000, charge: [{ kind: "consumption" }] },
    ] });
    const summary = await transactionsSummary({ dateFrom: "2026-08-01", dateTo: "2026-08-31" });
    expect(summary.in).toEqual({ count: 5, cents: 100000 });
    expect(summary.out).toEqual({ count: 3, cents: -10000 });
    expect(summary.resultCents).toBe(90000);
    expect(summary.receipts).toEqual({ total: { count: 4, cents: 90000 }, withBank: { count: 1, cents: 50000 }, withoutBank: { count: 2, cents: 32000 }, cash: { count: 1, cents: 8000 } });
    expect(summary.statement).toMatchObject({ creditsMatched: { count: 1, cents: 50000 }, creditsOnlyInStatement: { count: 1, cents: 10000 }, creditsPending: { count: 0, cents: 0 }, creditsOpen: { count: 1, cents: 700 },
      debitsClassified: { count: 2, cents: -5000 }, debitsOpen: { count: 1, cents: -5000 } });
    // Resolvido: r1 (com extrato) + r3 (dinheiro) + resgate + 2 saídas classificadas = 5 de 9; R$ 730,00 de R$ 1.107,00.
    expect(summary.resolved).toEqual({ resolvedCount: 5, totalCount: 9, resolvedCents: 73000, totalCents: 110700, percentByCount: 55, percentByCents: 65 });
    expect(summary.inByCategory.map(item => [item.key, item.source, item.count, item.cents])).toEqual([
      ["lodging_direct", "system", 1, 50000], ["ota_booking", "system", 1, 30000], ["resgate_aplicacao", "statement", 1, 10000],
      ["consumption", "system", 1, 8000], ["unassigned", "system", 1, 2000]]);
    expect(summary.inByCategory[1].label).toBe("Repasse Booking");
    expect(summary.outByCategory.map(item => [item.key, item.label, item.count, item.cents, item.percent])).toEqual([
      ["energia", "Energia", 2, -5000, 50], ["sem_classificacao", "Sem classificação", 1, -5000, 50]]);
    expect(stepsOf("financial_receipts")).toContainEqual(["gte", "effective_date", "2026-08-01"]);
    expect(stepsOf("bank_statement_entries")).toContainEqual(["lte", "posted_on", "2026-08-31"]);
    // Só consulta a distribuição de quem tem valor distribuído e não é repasse de OTA.
    expect(stepsOf("receipt_distributions")).toContainEqual(["in", "receipt_id", ["r1", "r3"]]);
  });
});

describe("transactionsSummary: categoria pendente", () => {
  it("entra no total de entradas, mas não conta como resolvida", async () => {
    queue("bank_statement_entries", { data: [
      { amount_cents: 3000, matched_at: null, category_code: "consumo_hospede" }, { amount_cents: 1000, matched_at: null, category_code: "estorno" }] });
    queue("financial_accounts", accounts);
    const summary = await transactionsSummary();
    expect(summary.in).toEqual({ count: 2, cents: 4000 });
    expect(summary.statement.creditsPending).toEqual({ count: 1, cents: 3000 });
    expect(summary.resolved).toMatchObject({ resolvedCount: 1, totalCount: 2, resolvedCents: 1000, totalCents: 4000 });
  });
});

describe("transactionsSummary: devolução descontada", () => {
  it("não sai duas vezes do resultado: a entrada do sistema já é o valor que ficou", async () => {
    queue("financial_receipts", { data: [{ id: "r1", amount_cents: 324000, method: "pix", description: null, account_id: "bank", distributed_cents: 0 }] });
    queue("bank_statement_entries", { data: [{ amount_cents: 648000, matched_at: "2026-01-12T10:00:00Z", category_code: null, refund_of_entry_id: null },
      { amount_cents: -324000, matched_at: null, category_code: "devolucao_hospede", refund_of_entry_id: "c1" },
      { amount_cents: -5000, matched_at: null, category_code: "devolucao_hospede", refund_of_entry_id: null }] });
    queue("bank_statement_matches", { data: [{ receipt_id: "r1" }] });
    queue("financial_accounts", accounts);
    const summary = await transactionsSummary();
    expect(summary).toMatchObject({ in: { count: 1, cents: 324000 }, out: { count: 1, cents: -5000 }, resultCents: 319000 });
  });
});

describe("listStatementMovements", () => {
  it("saídas em aberto, com conta e categoria", async () => {
    queue("bank_statement_entries", { data: [{ id: "e1", account_id: "bank", posted_on: "2026-08-04", amount_cents: -4000, description: "Pagamento de Boleto · CELPE",
      document_number: "77", bank_type: null, matched_at: null, category_code: "energia", category_note: null, reservation_reference: null, difference_cents: 0 }], count: 1 });
    queue("bank_entry_categories", { data: [{ code: "energia", label: "Energia" }] });
    queue("financial_accounts", accounts);
    const result = await listStatementMovements({ kind: "out", situation: "classified", dateFrom: "2026-08-01", page: 1 });
    expect(result).toMatchObject({ count: 1, page: 1, pageSize: 50 });
    expect(result.movements[0]).toMatchObject({ id: "e1", accountName: "Banco do Brasil", amountCents: -4000, situation: "classified", categoryLabel: "Energia", payerName: "CELPE" });
    const steps = stepsOf("bank_statement_entries");
    expect(steps).toContainEqual(["lt", "amount_cents", 0]);
    expect(steps).toContainEqual(["not", "category_code", "is", null]);
  });
  it("só no extrato = crédito não conciliado; sem_classificacao = saída em aberto", async () => {
    queue("bank_statement_entries", { data: [], count: 0 });
    await listStatementMovements({ kind: "statement_only", category: "resgate_aplicacao" });
    expect(stepsOf("bank_statement_entries")).toEqual(expect.arrayContaining([["gt", "amount_cents", 0], ["is", "matched_at", null], ["eq", "category_code", "resgate_aplicacao"]]));
    mock.calls.length = 0;
    queue("properties", { data: { id: "property" } }); queue("bank_statement_entries", { data: [], count: 0 });
    await listStatementMovements({ kind: "out", category: "sem_classificacao" });
    const steps = stepsOf("bank_statement_entries");
    expect(steps).toContainEqual(["is", "category_code", null]);
    expect(steps.some(step => step[0] === "eq" && step[1] === "category_code")).toBe(false);
  });
});

describe("getStatementMovement", () => {
  it("lê um movimento da propriedade pelo id; inexistente devolve null", async () => {
    queue("bank_statement_entries", { data: { id: "e1", account_id: "bank", posted_on: "2026-08-04", amount_cents: -4000, description: "Boleto · CELPE", document_number: "77",
      bank_type: null, matched_at: null, category_code: null, category_note: null, reservation_reference: null, difference_cents: 0 } });
    queue("financial_accounts", accounts);
    expect(await getStatementMovement("e1")).toMatchObject({ id: "e1", accountName: "Banco do Brasil", amountCents: -4000, situation: "open" });
    expect(stepsOf("bank_statement_entries")).toEqual(expect.arrayContaining([["eq", "property_id", "property"], ["eq", "id", "e1"]]));
    queue("properties", { data: { id: "property" } }); queue("bank_statement_entries", { data: null });
    expect(await getStatementMovement("nao-existe")).toBeNull();
  });
  it("conciliado traz a entrada do sistema a que está ligado", async () => {
    queue("bank_statement_entries", { data: { id: "e2", account_id: "bank", posted_on: "2026-08-04", amount_cents: 4000, description: "Pix", document_number: null,
      bank_type: null, matched_at: "2026-08-05T10:00:00Z", category_code: null, category_note: null, reservation_reference: null, difference_cents: 0 } });
    queue("financial_accounts", accounts);
    queue("bank_statement_matches", { data: [{ receipt_id: "r1" }] });
    queue("financial_receipts", { data: [{ id: "r1", receipt_code: "REC-1", amount_cents: 4000 }] });
    expect(await getStatementMovement("e2")).toMatchObject({ situation: "matched", receipts: [{ id: "r1", code: "REC-1", amountCents: 4000 }] });
    expect(stepsOf("bank_statement_matches")).toEqual(expect.arrayContaining([["eq", "entry_id", "e2"], ["is", "revoked_at", null]]));
  });
});

describe("listReceiptOverview", () => {
  it("devolve tipo, reserva e situação no extrato de cada entrada", async () => {
    queue("financial_receipts", { data: [{ id: "r1", method: "pix", account_id: "bank" }, { id: "r2", method: "other", account_id: "cash" }] });
    queue("bank_statement_matches", { data: [{ receipt_id: "r1" }, { receipt_id: "r1" }] });
    queue("financial_accounts", accounts);
    queue("receipt_distributions", { data: [{ receipt_id: "r1", amount_cents: 900, charge: { reservation_external_id: "x1", reservation_reference: "AB12C", listing_name: "Suíte 01", kind: "lodging" } }] });
    queue("client_reservations", { data: [{ reservation_external_id: "x1", client_id: "c1" }] });
    queue("clients", { data: [{ id: "c1", name: "Maria" }] });
    const overview = await listReceiptOverview(["r1", "r2", "r1"]);
    expect(overview.r1).toMatchObject({ bankState: "with", kind: "lodging_direct", kindLabel: "Hospedagem direta", guestName: "Maria", reservations: [{ reference: "AB12C" }] });
    expect(overview.r2).toMatchObject({ bankState: "cash", kind: "unassigned", kindLabel: "Ainda sem reserva", reservations: [] });
    expect(await listReceiptOverview([])).toEqual({});
  });
});

describe("listReceiptIdsByFilter", () => {
  const rows = [
    { id: "r1", receipt_code: "REC-1", description: "Depósito João", amount_cents: 50000, method: "pix", account_id: "bank", status: "unmatched" },
    { id: "r2", receipt_code: "REC-2", description: null, amount_cents: 30000, method: "bank_transfer", account_id: "bank", status: "reconciled" },
    { id: "r3", receipt_code: "REC-3", description: "Balcão", amount_cents: 8000, method: "cash", account_id: "cash", status: "unmatched" },
    { id: "r4", receipt_code: "REC-4", description: "Estornada", amount_cents: 2000, method: "pix", account_id: "bank", status: "cancelled" },
  ];
  it("separa com extrato, sem extrato e dinheiro, sem as canceladas", async () => {
    for (const [state, expected] of [["with", ["r2"]], ["without", ["r1"]], ["cash", ["r3"]]] as const) {
      mock.calls.length = 0; mock.results = {};
      queue("properties", { data: { id: "property" } });
      queue("financial_receipts", { data: rows });
      queue("bank_statement_matches", { data: [{ receipt_id: "r2" }] });
      queue("financial_accounts", accounts);
      expect(await listReceiptIdsByFilter({ dateFrom: "2026-08-01", dateTo: "2026-08-31", bankStates: [state] })).toEqual(expected);
    }
    expect(stepsOf("financial_receipts")).toEqual(expect.arrayContaining([["gte", "effective_date", "2026-08-01"], ["lte", "effective_date", "2026-08-31"]]));
  });
  it("só com busca mantém a ordem da lista e não consulta o extrato", async () => {
    queue("financial_receipts", { data: rows });
    expect(await listReceiptIdsByFilter({ search: "joao", method: "pix" })).toEqual(["r1"]);
    expect(stepsOf("financial_receipts")).toContainEqual(["eq", "method", "pix"]);
    expect(mock.calls.some(call => call.table === "bank_statement_matches")).toBe(false);
    mock.calls.length = 0; mock.results = {};
    queue("properties", { data: { id: "property" } }); queue("financial_receipts", { data: rows });
    expect(await listReceiptIdsByFilter({ search: "20,00" })).toEqual(["r4"]);
  });
  it("busca também pelo hóspede e pelo código da reserva, como na Conciliação", async () => {
    queue("financial_receipts", { data: rows });
    queue("reservation_receivables", { data: [{ reservation_external_id: "x1", guest_name: "Mária de Souza" }] });
    queue("stay_charges", { data: [] }, { data: [{ id: "ch1" }] });
    queue("receipt_distributions", { data: [{ receipt_id: "r2" }] });
    expect(await listReceiptIdsByFilter({ search: "Maria Souza" })).toEqual(["r2"]);
    expect(mock.calls.find(call => call.table === "reservation_receivables")?.steps).toContainEqual(["ilike", "guest_name", "%m_r__%s__z_%"]);
    expect(mock.calls.find(call => call.table === "stay_charges")?.steps).toContainEqual(["ilike", "reservation_reference", "%Maria Souza%"]);
  });
});
