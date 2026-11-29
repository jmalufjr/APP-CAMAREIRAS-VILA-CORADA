import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  identity: { username: "synthetic-admin", pageAccess: ["fiscal_documents"] } as { username: string; pageAccess: string[] } | null,
  allowed: true, list: vi.fn(), approve: vi.fn(), remove: vi.fn(),
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => mocks.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: async () => mocks.allowed }));
vi.mock("@/gestao/lib/integrations/fiscal/product-map.server", async () => {
  class ProductMapError extends Error { constructor(readonly code: string) { super(code); } }
  const messages: Record<string, string> = { PRODUCT_MAP_CHANGED: "Este vínculo acabou de ser alterado por outra pessoa. Atualize a página antes de continuar.",
    CATALOG_ROW_INVALID: "Escolha um item da tabela da contabilidade da mesma origem do produto (frigobar ou bar).", INVALID_INPUT: "Pedido inválido. Atualize a página e tente de novo.",
    LINK_NOT_FOUND: "Este produto não tem vínculo aprovado para remover.", SOURCE_UNAVAILABLE: "Não foi possível ler os produtos do cardápio agora. Nada foi alterado; tente de novo em instantes." };
  return { ProductMapError, listProductLinks: mocks.list, approveProductLink: mocks.approve, removeProductLink: mocks.remove,
    productMapErrorMessage: (error: unknown) => error instanceof ProductMapError ? { code: error.code, message: messages[error.code] }
      : { code: "FISCAL_UNAVAILABLE", message: "Não foi possível consultar os vínculos agora. Nada foi alterado; tente de novo em instantes." } };
});

import { ProductMapError } from "@/gestao/lib/integrations/fiscal/product-map.server";
import { GET, POST } from "./route";

const ORIGIN = "https://example.test";
const URL = `${ORIGIN}/gestao/api/fiscal/produtos/vinculos`;
const PRODUCT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const post = (body: unknown, origin = ORIGIN) => new NextRequest(URL, { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const failure = (code: string) => new (ProductMapError as unknown as new (code: string) => Error)(code);

beforeEach(() => {
  mocks.identity = { username: "synthetic-admin", pageAccess: ["fiscal_documents"] }; mocks.allowed = true;
  mocks.list.mockReset(); mocks.approve.mockReset(); mocks.remove.mockReset();
});

describe("product link route", () => {
  it("lists products, links and suggestions for an administrator only", async () => {
    mocks.list.mockResolvedValue({ products: [], orphans: [], catalog: [], catalogVersion: "2026-11-08", summary: { total: 0, ready: 0, pendingAccountant: 0, needsRelink: 0, unlinked: 0 } });
    const response = await GET(new NextRequest(URL));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({ ok: true, products: [], catalogVersion: "2026-11-08" });
    mocks.identity = null;
    expect((await GET(new NextRequest(URL))).status).toBe(401);
    mocks.identity = { username: "synthetic-viewer", pageAccess: ["fiscal_documents"] }; mocks.allowed = false;
    expect((await GET(new NextRequest(URL))).status).toBe(403);
    expect((await POST(post({ action: "approve", category: "minibar", productId: PRODUCT, catalogSourceRow: 7, expectedRevision: 0 }))).status).toBe(403);
    expect(mocks.list).toHaveBeenCalledOnce(); expect(mocks.approve).not.toHaveBeenCalled();
  });

  it("approves only on an explicit request from the area, recording who approved", async () => {
    mocks.approve.mockResolvedValue({ category: "minibar", productId: PRODUCT, catalogSourceRow: 7, status: "approved", revision: 1 });
    const body = { action: "approve", category: "minibar", productId: PRODUCT, catalogSourceRow: 7, expectedRevision: 0, note: "conferido", actor: "forged" };
    const response = await POST(post(body));
    expect(await response.json()).toEqual({ ok: true, link: { category: "minibar", productId: PRODUCT, catalogSourceRow: 7, status: "approved", revision: 1 } });
    expect(mocks.approve).toHaveBeenCalledExactlyOnceWith({ category: "minibar", productId: PRODUCT, catalogSourceRow: 7, expectedRevision: 0, note: "conferido", actor: "synthetic-admin" });
    expect((await POST(post(body, "https://other.test"))).status).toBe(403);
    expect(mocks.approve).toHaveBeenCalledOnce();
  });

  it("removes a link and refuses unknown actions", async () => {
    mocks.remove.mockResolvedValue({ category: "minibar", productId: PRODUCT, status: "removed", revision: 2 });
    const response = await POST(post({ action: "remove", category: "minibar", productId: PRODUCT, expectedRevision: 1 }));
    expect(await response.json()).toMatchObject({ ok: true, link: { status: "removed", revision: 2 } });
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ category: "minibar", productId: PRODUCT, expectedRevision: 1, note: undefined, actor: "synthetic-admin" });
    for (const body of [{ action: "auto-link" }, {}, []]) {
      const refused = await POST(post(body));
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it("maps each failure to a status and a plain sentence", async () => {
    const body = { action: "approve", category: "minibar", productId: PRODUCT, catalogSourceRow: 7, expectedRevision: 0 };
    for (const [code, status] of [["PRODUCT_MAP_CHANGED", 409], ["CATALOG_ROW_INVALID", 409], ["INVALID_INPUT", 400], ["SOURCE_UNAVAILABLE", 503]] as const) {
      mocks.approve.mockRejectedValueOnce(failure(code));
      const response = await POST(post(body));
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ ok: false, code, message: expect.stringMatching(/\.$/) });
    }
    mocks.remove.mockRejectedValueOnce(failure("LINK_NOT_FOUND"));
    expect((await POST(post({ action: "remove", category: "minibar", productId: PRODUCT, expectedRevision: 1 }))).status).toBe(404);
    mocks.list.mockRejectedValueOnce(new Error("relation does not exist"));
    const response = await GET(new NextRequest(URL));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("relation");
  });
});
