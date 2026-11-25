import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), results: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: mock.from, rpc: mock.rpc }) }));
import { listFinancialReceipts, createFinancialReceipt, transitionFinancialReceipt } from "./financial-receipts.server";
import { listReservationReceivables, updateReservationReceivable } from "./reservation-receivables.server";

function query() {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "gte", "lte", "order", "range", "insert", "upsert", "update", "ilike"]) chain[method] = vi.fn(() => chain);
  chain.maybeSingle = chain.single = () => Promise.resolve(mock.results.shift());
  chain.then = (resolve: (value: unknown) => void) => Promise.resolve(mock.results.shift()).then(resolve);
  return chain;
}
beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only");
  mock.from.mockReset().mockImplementation(query); mock.rpc.mockReset().mockResolvedValue({ data: true, error: null }); mock.results.length = 0;
});
describe("independent financial boundaries", () => {
  it("reuses a receipt request key without overwriting an existing entry", async () => {
    const input = { requestId: "99000000-0000-4000-8000-000000000001", effectiveDate: "2026-09-23", amountCents: 10000,
      method: "pix" as const, financialAccount: "Synthetic account", externalReference: null, description: null, reason: "Synthetic receipt" };
    mock.results.push({ data: { id: "property" } }, { error: null }, { data: { id: "receipt", effective_date: input.effectiveDate,
      amount_cents: 10000, method: "pix", financial_account: input.financialAccount, external_reference: null, description: null } });
    expect(await createFinancialReceipt(input, "qa")).toBe("receipt");
    expect(mock.from.mock.results[1].value.upsert).toHaveBeenCalledWith(expect.objectContaining({ source_key: `manual:${input.requestId}`, property_id: "property" }),
      { onConflict: "property_id,source,source_key", ignoreDuplicates: true });
  });
  it("saves and reads the payment method and dates without touching bank entries", async () => {
    const input = { grossCents: 10000, commissionCents: 0, deductionCents: 0, adjustmentCents: 0,
      paymentMethod: "pix" as const, competenceDate: "2026-09-21", platformEventDate: "2026-09-22",
      expectedPaymentDate: null, expectedPaymentWindowEnd: null, platformStatus: "confirmed" as const,
      status: "awaiting_event" as const, reason: "Teste isolado" };
    mock.results.push({ data: { id: "property" } }, { data: { id: "receivable", reservation_external_id: "synthetic" } },
      { data: { id: "property" } }, { data: [{ id: "receivable", payment_method: "pix", gross_cents: 10000,
        commission_cents: 0, deduction_cents: 0, adjustment_cents: 0, net_expected_cents: 10000,
        competence_date: "2026-09-21", platform_event_date: "2026-09-22", platform_status: "confirmed", status: "awaiting_event" }], count: 1 });
    expect(await updateReservationReceivable("receivable", input, "qa")).toMatchObject({
      paymentMethod: "pix", competenceDate: "2026-09-21", platformEventDate: "2026-09-22", grossCents: 10000,
    });
    expect(mock.from.mock.calls.map(([table]) => table)).toEqual(["properties", "reservation_receivables", "properties", "reservation_receivables"]);
    const write = mock.from.mock.results[1].value;
    expect(write.update).toHaveBeenCalledWith(expect.objectContaining({ payment_method: "pix", platform_event_date: "2026-09-22", competence_date: "2026-09-21" }));
    expect(write.eq).toHaveBeenCalledWith("property_id", "property");
    expect(write.eq).toHaveBeenCalledWith("id", "receivable");
  });

  it("lists bank entries without querying reservations or associations", async () => {
    mock.results.push({ data: { id: "property" } }, { data: [], count: 0 });
    expect((await listFinancialReceipts()).state).toBe("connected");
    expect(mock.from.mock.calls.map(([name]) => name)).toEqual(["properties", "financial_receipts"]);
  });
  it("lists reservation revenue from its own ledger", async () => {
    mock.results.push({ data: { id: "property" } }, { data: [], count: 0 });
    expect((await listReservationReceivables()).state).toBe("connected");
    expect(mock.from.mock.calls.map(([name]) => name)).toEqual(["properties", "reservation_receivables"]);
  });
  it("cannot mutate while old database triggers are still installed", async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    await expect(createFinancialReceipt({ effectiveDate: "2026-09-22", amountCents: 100, method: "pix", financialAccount: "QA", externalReference: null, description: null, reason: "Teste" }, "qa")).rejects.toThrow("MIGRATION_REQUIRED");
    expect(mock.from).not.toHaveBeenCalled();
  });
  it("confirms a receipt without changing a reservation", async () => {
    mock.results.push({ data: { id: "property" } }, { data: { status: "unmatched" } }, { data: { id: "receipt" } });
    await transitionFinancialReceipt("receipt", { action: "reconcile", reason: "Teste" }, "qa");
    expect(mock.from.mock.calls.map(([name]) => name)).toEqual(["properties", "financial_receipts", "financial_receipts"]);
  });
  it("does not reopen a cancelled financial entry", async () => {
    mock.results.push({ data: { id: "property" } }, { data: { status: "cancelled" } });
    await expect(transitionFinancialReceipt("receipt", { action: "reopen", reason: "Teste" }, "qa")).rejects.toThrow("CANCELLED");
    expect(mock.from).toHaveBeenCalledTimes(2);
  });
  it("guards reservation edits before reaching database writes", async () => {
    mock.rpc.mockResolvedValue({ data: false, error: null });
    await expect(updateReservationReceivable("receivable", { grossCents: 100, commissionCents: 0, deductionCents: 0, adjustmentCents: 0, competenceDate: "2026-09-22", expectedPaymentDate: null, expectedPaymentWindowEnd: null, platformEventDate: null, platformStatus: "pending", status: "awaiting_event", reason: "Teste" }, "qa")).rejects.toThrow("MIGRATION_REQUIRED");
    expect(mock.from).not.toHaveBeenCalled();
  });
});
