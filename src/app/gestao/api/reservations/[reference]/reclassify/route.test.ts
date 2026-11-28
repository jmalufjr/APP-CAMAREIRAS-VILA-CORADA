import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: true, save: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed, requestSessionIdentity: () => ({ username: "qa" }) }));
vi.mock("@/gestao/lib/finance/reservation-reclassification.server", () => ({ reclassifyReservationLine: mock.save }));
import { POST } from "./route";

const context = { params: Promise.resolve({ reference: "SYNTHETIC" }) };
const payload = { source: "extra", itemId: "synthetic-extra", expectedBookRevision: 1, expectedChargeRevision: null,
  sourceKey: "synthetic", requestId: "a0000000-0000-4000-8000-000000000001", description: "Synthetic item",
  amountCents: 1200, competenceDate: "2026-09-23", reason: "Correct category" };
const request = (body: unknown) => new NextRequest("https://example.invalid/api/reservations/SYNTHETIC/reclassify", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => { mock.allowed = true; mock.save.mockReset(); });
it("rejects unauthorized and invalid reclassification before any write", async () => {
  mock.allowed = false;
  expect((await POST(request(payload), context)).status).toBe(401);
  mock.allowed = true;
  expect((await POST(request({ ...payload, amountCents: -1 }), context)).status).toBe(400);
  expect(mock.save).not.toHaveBeenCalled();
});
it("returns a recoverable distribution message without leaking backend details", async () => {
  mock.save.mockRejectedValue(new Error("CHARGE_BELOW_DISTRIBUTED PRIVATE_CONTENT"));
  const response = await POST(request(payload), context);
  expect(response.status).toBe(409);
  const body = await response.json();
  expect(body.error).toContain("distribuição");
  expect(JSON.stringify(body)).not.toContain("PRIVATE_CONTENT");
});
