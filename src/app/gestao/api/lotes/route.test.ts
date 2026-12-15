import { beforeEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
const mock = vi.hoisted(() => ({ allowed: true, finance: true, list: vi.fn(), get: vi.fn(), mutate: vi.fn(), options: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed, requestSessionIdentity: () => ({ username: "qa", pageAccess: mock.finance ? ["batches", "financial_receipts"] : ["batches"] }) }));
vi.mock("@/gestao/lib/finance/ota-batches.server", () => ({ listOtaBatches: mock.list, getOtaBatch: mock.get, mutateOtaBatch: mock.mutate, batchOptions: mock.options }));
import { GET, POST } from "./route";
import { GET as options } from "./opcoes/route";
const id = "98000000-0000-4000-8000-000000000001";
const req = (body?: unknown, suffix = "") => new NextRequest(`https://example.invalid/api/lotes${suffix}`, body ? { method: "POST", body: JSON.stringify(body) } : {});
const input = { id, expectedVersion: 1, requestId: id, action: "receive", receiptId: null, effectiveDate: "2026-09-23", account: "Synthetic bank", reason: "Synthetic receipt" };
beforeEach(() => { mock.allowed = true; mock.finance = true; for (const fn of [mock.list, mock.get, mock.mutate, mock.options]) fn.mockReset(); });
describe("batch endpoint boundaries", () => {
  it("rejects access before touching data", async () => { mock.allowed = false; expect((await GET(req())).status).toBe(401); expect((await POST(req(input))).status).toBe(401); expect((await options(req())).status).toBe(401); expect(mock.list).not.toHaveBeenCalled(); expect(mock.mutate).not.toHaveBeenCalled(); });
  it("requires financial access to settle and reverse", async () => { mock.finance = false; expect((await POST(req(input))).status).toBe(403); expect((await POST(req({ ...input, action: "reverse" }))).status).toBe(403); expect(mock.mutate).not.toHaveBeenCalled(); });
  it("never accepts linking a pre-existing financial entry", async () => { expect((await POST(req({ ...input, receiptId: id }))).status).toBe(400); expect((await options(req(undefined, "/opcoes?amount=100"))).status).toBe(404); expect(mock.mutate).not.toHaveBeenCalled(); });
  it("validates pagination and input", async () => { expect((await GET(req(undefined, "?page=0"))).status).toBe(400); expect((await GET(req(undefined, "?status=invalid"))).status).toBe(400); expect((await POST(req({ ...input, requestId: "bad" }))).status).toBe(400); });
  it("reads a single lot by id", async () => {
    mock.get.mockResolvedValue({ id, status: "received" });
    expect(await (await GET(req(undefined, `?id=${id}`))).json()).toEqual({ batch: { id, status: "received" } }); expect(mock.list).not.toHaveBeenCalled();
    mock.get.mockResolvedValue(null); expect((await GET(req(undefined, `?id=${id}`))).status).toBe(404);
    expect((await GET(req(undefined, "?id=abc"))).status).toBe(400);
    mock.get.mockRejectedValue(new Error("PRIVATE")); expect((await GET(req(undefined, `?id=${id}`))).status).toBe(503);
    mock.allowed = false; expect((await GET(req(undefined, `?id=${id}`))).status).toBe(401);
  });
  it("uses authenticated actor and hides internal errors", async () => { mock.mutate.mockResolvedValue(id); expect((await POST(req(input))).status).toBe(200); expect(mock.mutate).toHaveBeenCalledWith(expect.objectContaining({ id }), "qa"); mock.mutate.mockRejectedValue(new Error("PRIVATE_DATABASE_DATA")); const response = await POST(req(input)); expect(response.status).toBe(409); expect(JSON.stringify(await response.json())).not.toContain("PRIVATE_DATABASE_DATA"); expect(response.headers.get("cache-control")).toBe("private, no-store"); });
});
