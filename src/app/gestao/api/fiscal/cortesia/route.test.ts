import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => {
  class LodgingWaiverError extends Error { constructor(readonly code: string) { super(code); } }
  return { allowed: true, mark: vi.fn(), remove: vi.fn(), LodgingWaiverError };
});
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => ({ username: "synthetic" }) }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: async () => mocks.allowed }));
vi.mock("@/gestao/lib/integrations/fiscal/lodging-waiver.server", () => ({
  markLodgingWaiver: mocks.mark, removeLodgingWaiver: mocks.remove, LodgingWaiverError: mocks.LodgingWaiverError }));
import { POST } from "./route";

const req = (body: unknown, origin = "https://example.test") => new NextRequest("https://example.test/api/fiscal/cortesia",
  { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  mocks.allowed = true; vi.clearAllMocks();
  mocks.mark.mockResolvedValue({ reason: "courtesy", note: null, createdBy: "synthetic", createdAt: "2026-12-14T12:00:00Z" });
  mocks.remove.mockResolvedValue(undefined);
});

describe("cortesia 100% sem nota de hospedagem", () => {
  it("recusa quem não é administrador e chamada de outra origem, sem gravar nada", async () => {
    expect((await POST(req({ action: "mark", reference: "QQ09J" }, "https://other.test"))).status).toBe(403);
    mocks.allowed = false;
    const denied = await POST(req({ action: "mark", reference: "QQ09J" }));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(mocks.mark).not.toHaveBeenCalled();
  });

  it("recusa pedido inválido", async () => {
    for (const body of ["{", { action: "mark" }, { action: "x", reference: "QQ09J" }, { action: "mark", reference: "../x" }, []])
      expect((await POST(req(body))).status).toBe(400);
    expect(mocks.mark).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("marca com quem está logado e a observação; desfaz pelo código da reserva", async () => {
    const marked = await POST(req({ action: "mark", reference: "QQ09J", note: "Direção" }));
    expect(marked.status).toBe(200);
    expect(await marked.json()).toMatchObject({ ok: true, waiver: { reason: "courtesy" } });
    expect(mocks.mark).toHaveBeenCalledExactlyOnceWith("QQ09J", "synthetic", "Direção");
    const removed = await POST(req({ action: "remove", reference: "QQ09J" }));
    expect(await removed.json()).toEqual({ ok: true, waiver: null });
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("QQ09J", "synthetic");
  });

  it("devolve a recusa do servidor com a frase pronta", async () => {
    mocks.mark.mockRejectedValueOnce(new mocks.LodgingWaiverError("WAIVER_AMOUNT_NOT_ZERO"));
    const notZero = await POST(req({ action: "mark", reference: "QQ09J" }));
    expect(notZero.status).toBe(409);
    expect(await notZero.json()).toMatchObject({ ok: false, code: "WAIVER_AMOUNT_NOT_ZERO", message: expect.stringContaining("R$ 0,00") });
    mocks.mark.mockRejectedValueOnce(new mocks.LodgingWaiverError("WAIVER_NOT_INSTALLED"));
    expect((await POST(req({ action: "mark", reference: "QQ09J" }))).status).toBe(503);
    mocks.remove.mockRejectedValueOnce(new Error("boom"));
    const failed = await POST(req({ action: "remove", reference: "QQ09J" }));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ ok: false, code: "WAIVER_FAILED" });
  });
});
