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
    for (const method of ["select", "eq", "neq", "in", "is", "not", "order", "range", "limit"])
      chain[method] = (...args: unknown[]) => { call.steps.push([method, ...args]); return chain; };
    chain.maybeSingle = () => next().then(result => ({ ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data ?? null }));
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => next().then(resolve, reject);
    return chain;
  },
}) }));

import { listReservationReceiptLinks } from "./reservation-receipt-links.server";

const queue = (table: string, ...results: { data?: unknown; error?: unknown }[]) => { mock.results[table] = [...(mock.results[table] ?? []), ...results]; };
const stepsOf = (table: string) => mock.calls.find(call => call.table === table)?.steps ?? [];

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  mock.calls.length = 0; mock.results = {};
  queue("properties", { data: { id: "property" } });
});

describe("listReservationReceiptLinks", () => {
  it("sem cobranças não consulta nada", async () => {
    expect(await listReservationReceiptLinks(new Map([["res-1", []]]))).toEqual({ state: "connected", links: new Map() });
    expect(mock.calls).toHaveLength(0);
  });
  it("junta as entradas por reserva, soma as partes e marca o que tem extrato", async () => {
    queue("receipt_distributions", { data: [
      { charge_id: "c1", receipt_id: "r1", amount_cents: 30000 },
      { charge_id: "c2", receipt_id: "r1", amount_cents: 5000 },
      { charge_id: "c2", receipt_id: "r2", amount_cents: "7000" },
      { charge_id: "c3", receipt_id: "r3", amount_cents: 9000 },
      { charge_id: "c3", receipt_id: "cancelada", amount_cents: 100 },
    ] });
    queue("financial_receipts", { data: [
      { id: "r1", receipt_code: "REC-1", method: "pix", account_id: "bank" },
      { id: "r2", receipt_code: "REC-2", method: "cash", account_id: "cash" },
      { id: "r3", receipt_code: "REC-3", method: "bank_transfer", account_id: "bank" },
    ] });
    // Duas linhas para a mesma entrada: grupo de dois créditos do banco.
    queue("bank_statement_matches", { data: [{ receipt_id: "r1" }, { receipt_id: "r1" }] });
    queue("financial_accounts", { data: [{ id: "bank", kind: "bank" }, { id: "cash", kind: "cash" }] });
    const result = await listReservationReceiptLinks(new Map([["res-1", ["c1", "c2"]], ["res-2", ["c3"]], ["res-3", []]]));
    expect(result.state).toBe("connected");
    expect(result.links.get("res-1")).toEqual([
      { receiptId: "r1", code: "REC-1", cents: 35000, method: "pix", accountKind: "bank", matched: true },
      { receiptId: "r2", code: "REC-2", cents: 7000, method: "cash", accountKind: "cash", matched: false },
    ]);
    expect(result.links.get("res-2")).toEqual([{ receiptId: "r3", code: "REC-3", cents: 9000, method: "bank_transfer", accountKind: "bank", matched: false }]);
    expect(result.links.has("res-3")).toBe(false);
    expect(stepsOf("receipt_distributions")).toContainEqual(["eq", "status", "active"]);
    expect(stepsOf("financial_receipts")).toContainEqual(["neq", "status", "cancelled"]);
    expect(stepsOf("bank_statement_matches")).toContainEqual(["is", "revoked_at", null]);
  });
  it("falha de leitura vira indisponível, nunca sem extrato", async () => {
    queue("receipt_distributions", { error: { message: "boom" } });
    expect(await listReservationReceiptLinks(new Map([["res-1", ["c1"]]]))).toEqual({ state: "unavailable", links: new Map() });
  });
});
