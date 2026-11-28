import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mock = vi.hoisted(() => ({ allowed: true, save: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed, requestSessionIdentity: () => ({ username: "qa" }) }));
vi.mock("@/gestao/lib/finance/reservation-pricing.server", () => ({ savePriceBook: mock.save }));
import { POST } from "./route";
const context = { params: Promise.resolve({ reference: "SYNTHETIC" }) };
const payload = { items: [], expectedRevision: 0, sourceKey: "synthetic", requestId: "98000000-0000-4000-8000-000000000001", reason: "Synthetic deletion" };
const request = (body: unknown) => new NextRequest("https://example.invalid/api/reservations/SYNTHETIC/pricing", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { mock.allowed = true; mock.save.mockReset(); });
it("checks page access before touching records", async () => { mock.allowed = false; expect((await POST(request(payload), context)).status).toBe(401); expect(mock.save).not.toHaveBeenCalled(); });
it("validates the complete local composition", async () => { expect((await POST(request({}), context)).status).toBe(400); expect(mock.save).not.toHaveBeenCalled(); });
it("uses the session actor, prevents cache and sanitizes failures", async () => {
  mock.save.mockResolvedValue(1); const response = await POST(request(payload), context); expect(response.status).toBe(200); expect(mock.save).toHaveBeenCalledWith("SYNTHETIC", payload, "qa"); expect(response.headers.get("cache-control")).toContain("no-store");
  mock.save.mockRejectedValue(new Error("PRIVATE_CONTENT")); const failed = await POST(request(payload), context); expect(failed.status).toBe(409); expect(JSON.stringify(await failed.json())).not.toContain("PRIVATE_CONTENT");
});
