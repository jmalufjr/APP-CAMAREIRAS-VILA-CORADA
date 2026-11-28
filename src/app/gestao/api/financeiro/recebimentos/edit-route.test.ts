import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: true, update: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed, requestSessionIdentity: () => ({ username: "synthetic-actor" }) }));
vi.mock("@/gestao/lib/finance/financial-receipts.server", () => ({ updateFinancialReceipt: mock.update }));
import { PATCH } from "./[id]/route";

const id = "99000000-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ id }) };
const request = (body: unknown) => new NextRequest(`https://example.invalid/api/financeiro/recebimentos/${id}`, { method: "PATCH", body: JSON.stringify(body) });
const fields = { effectiveDate: "2026-09-27", amountCents: 12_500, method: "pix", financialAccount: "Banco do Brasil", description: "Ajuste sintético" };

beforeEach(() => { mock.allowed = true; mock.update.mockReset(); });
describe("financial receipt editing", () => {
  it("accepts the streamlined form and owns the audit reason on the server", async () => {
    expect((await PATCH(request({ ...fields, externalReference: "forged", reason: "forged" }), context)).status).toBe(200);
    expect(mock.update).toHaveBeenCalledWith(id, expect.objectContaining({ externalReference: null, reason: "Atualização de entrada financeira" }), "synthetic-actor");
  });
  it("validates money and authorization", async () => {
    expect((await PATCH(request({ ...fields, amountCents: -1 }), context)).status).toBe(400);
    mock.allowed = false;
    expect((await PATCH(request(fields), context)).status).toBe(401);
    expect(mock.update).not.toHaveBeenCalled();
  });
});
