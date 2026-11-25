import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: true, transition: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed, requestSessionIdentity: () => ({ username: "synthetic-actor" }) }));
vi.mock("@/gestao/lib/finance/financial-receipts.server", () => ({ transitionFinancialReceipt: mock.transition }));
import { POST } from "./[id]/transition/route";

const id = "99000000-0000-4000-8000-000000000001";
const request = (body: unknown) => new NextRequest(`https://example.invalid/api/financeiro/recebimentos/${id}/transition`, { method: "POST", body: JSON.stringify(body) });
const context = { params: Promise.resolve({ id }) };

beforeEach(() => { mock.allowed = true; mock.transition.mockReset(); });
describe("manual bank reconciliation toggle", () => {
  it("uses server-owned audit text when toggling on and off", async () => {
    expect((await POST(request({ action: "reconcile" }), context)).status).toBe(200);
    expect(mock.transition).toHaveBeenCalledWith(id, { action: "reconcile", reason: "Conciliação bancária manual confirmada" }, "synthetic-actor");
    expect((await POST(request({ action: "reopen" }), context)).status).toBe(200);
    expect(mock.transition).toHaveBeenCalledWith(id, { action: "reopen", reason: "Conciliação bancária manual reaberta" }, "synthetic-actor");
  });
  it("keeps a reason mandatory for cancellation and checks authorization first", async () => {
    expect((await POST(request({ action: "cancel" }), context)).status).toBe(400);
    mock.allowed = false;
    expect((await POST(request({ action: "reconcile" }), context)).status).toBe(401);
    expect(mock.transition).not.toHaveBeenCalled();
  });
});
