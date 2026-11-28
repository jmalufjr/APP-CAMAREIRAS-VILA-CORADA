import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ identity: { username: "qa", readOnly: false, pageAccess: ["reservations", "financial_receipts"] }, create: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => mock.identity }));
vi.mock("@/gestao/lib/finance/financial-receipts.server", () => ({ createReservationFinancialReceipt: mock.create }));
import { POST } from "./route";

const context = { params: Promise.resolve({ reference: "QA-RESERVATION" }) };
const body = { requestId: "a0000000-0000-4000-8000-000000000001", effectiveDate: "2026-10-04", amountCents: 2000,
  method: "pix", financialAccount: "Synthetic bank", description: null };
const request = (payload: unknown) => new NextRequest("https://example.invalid/api/reservations/QA-RESERVATION/financial-receipts",
  { method: "POST", body: JSON.stringify(payload) });

beforeEach(() => { mock.identity = { username: "qa", readOnly: false, pageAccess: ["reservations", "financial_receipts"] }; mock.create.mockReset(); });
it("creates an already distributed receipt, pending reconciliation", async () => {
  mock.create.mockResolvedValue("a0000000-0000-4000-8000-000000000002");
  const response = await POST(request(body), context);
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ distributed: true, reconciliation: "pending" });
  expect(mock.create).toHaveBeenCalledWith("QA-RESERVATION", expect.objectContaining({ amountCents: 2000 }), "qa");
});
it("rejects read-only access and missing request id before writing", async () => {
  mock.identity.readOnly = true;
  expect((await POST(request(body), context)).status).toBe(403);
  mock.identity.readOnly = false;
  expect((await POST(request({ ...body, requestId: undefined }), context)).status).toBe(400);
  expect(mock.create).not.toHaveBeenCalled();
});
it("returns a safe conflict when direct charges cannot cover the entry", async () => {
  mock.create.mockRejectedValue(new Error("RESERVATION_DIRECT_BALANCE_INSUFFICIENT"));
  const response = await POST(request(body), context);
  expect(response.status).toBe(409);
  expect(JSON.stringify(await response.json())).toContain("saldos diretos");
});
