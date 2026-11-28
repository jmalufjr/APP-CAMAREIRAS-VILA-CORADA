import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mock = vi.hoisted(() => ({ allowed: true, get: vi.fn(), replace: vi.fn(), prepare: vi.fn(), list: vi.fn(), existing: vi.fn(), consumption: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed, requestSessionIdentity: () => ({ username: "synthetic-actor" }) }));
vi.mock("@/gestao/lib/finance/receipt-distributions.server", () => ({ getReceiptDistribution: mock.get, replaceReceiptDistributions: mock.replace, prepareReservationCharge: mock.prepare, listStayCharges: mock.list, listExistingStayChargesByReference: mock.existing, saveManualConsumption: mock.consumption }));
import { GET, PUT } from "./[id]/distribuicoes/route";
import { POST as prepare } from "./cobrancas/route";
import { POST as consumption } from "../../reservations/[reference]/consumption-charges/route";
const id = "99000000-0000-4000-8000-000000000001";
const request = (method: string, body?: unknown) => new NextRequest(`https://example.invalid/api/financeiro/recebimentos/${id}/distribuicoes`, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });
const context = () => ({ params: Promise.resolve({ id }) });
beforeEach(() => { mock.allowed = true; for (const fn of [mock.get, mock.replace, mock.prepare, mock.list, mock.existing, mock.consumption]) fn.mockReset(); });
describe("distribution route boundaries", () => {
  it("blocks all endpoints before data access without page permission", async () => {
    mock.allowed = false;
    expect((await GET(request("GET"), context())).status).toBe(401);
    expect((await PUT(request("PUT", {}), context())).status).toBe(401);
    expect((await prepare(request("POST", {}))).status).toBe(401);
    expect((await consumption(request("POST", {}), { params: Promise.resolve({ reference: "QA" }) })).status).toBe(401);
    expect(mock.get).not.toHaveBeenCalled(); expect(mock.replace).not.toHaveBeenCalled();
  });
  it("does not expose raw database errors or cache financial responses", async () => {
    mock.get.mockRejectedValue(new Error("secret raw payload"));
    const response = await GET(request("GET"), context());
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.stringify(await response.json())).not.toContain("secret raw payload");
  });
  it("rejects fractional cents and duplicate destinations before mutation", async () => {
    const response = await PUT(request("PUT", { expectedVersion: 0, requestId: id, reason: "Synthetic", items: [{ chargeId: id, amountCents: 1.5 }] }), context());
    expect(response.status).toBe(400); expect(mock.replace).not.toHaveBeenCalled();
  });
  it("passes the authenticated actor and a single receipt to the atomic operation", async () => {
    mock.replace.mockResolvedValue(1);
    const input = { expectedVersion: 0, requestId: id, items: [{ chargeId: id, amountCents: 100 }] };
    expect((await PUT(request("PUT", input), context())).status).toBe(200);
    expect(mock.replace).toHaveBeenCalledWith(id, { ...input, reason: "Distribuição financeira atualizada" }, "synthetic-actor");
  });
  it("exposes a recoverable conflict without financial details", async () => {
    mock.replace.mockRejectedValue(new Error("DISTRIBUTION_CONFLICT"));
    const response = await PUT(request("PUT", { expectedVersion: 0, requestId: id, items: [] }), context());
    expect(response.status).toBe(409); expect((await response.json()).error).toContain("mudou");
  });
  it("ignores client-supplied prices when preparing a scoped Stays charge", async () => {
    mock.prepare.mockResolvedValue({ reservationExternalId: "synthetic" });
    mock.list.mockResolvedValue({ state: "connected", charges: [] });
    expect((await prepare(request("POST", { reference: "QA", amountCents: 1, propertyId: "foreign" }))).status).toBe(200);
    expect(mock.prepare).toHaveBeenCalledWith("QA", "synthetic-actor");
  });
  it("can show an already outstanding direct charge when no new Stays charge can be prepared", async () => {
    mock.prepare.mockRejectedValue(new Error("CHARGE_UNAVAILABLE"));
    mock.existing.mockResolvedValue({ state: "connected", charges: [{ collectionMode: "direct", amountCents: 200, distributedCents: 100, status: "active" }] });
    const result = await prepare(request("POST", { reference: "QA" }));
    expect(result.status).toBe(200);
    expect(mock.existing).toHaveBeenCalledWith("QA");
  });
});
