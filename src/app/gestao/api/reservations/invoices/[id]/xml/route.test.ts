import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  identity: { username: "synthetic-admin", pageAccess: ["fiscal_documents"] } as { username: string; pageAccess: string[] } | null,
  admin: true,
  source: vi.fn(),
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => mocks.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: async () => mocks.admin }));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server", () => ({ getInvoiceXmlSource: mocks.source }));

import { GET } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const KEY = "1".repeat(50);
const context = (id = ID) => ({ params: Promise.resolve({ id }) });
const request = (query = "", id = ID) => new NextRequest(`https://example.test/gestao/api/reservations/invoices/${id}/xml${query}`);
const NOTE_XML = "<NFSe><infNFSe>sintético</infNFSe></NFSe>";

beforeEach(() => {
  mocks.identity = { username: "synthetic-admin", pageAccess: ["fiscal_documents"] }; mocks.admin = true;
  mocks.source.mockReset().mockResolvedValue({ xml: NOTE_XML, number: "999", key: KEY, filename: `nfse-${KEY}.xml` });
});

describe("XML da nota de hospedagem (NFS-e)", () => {
  it("só administrador da área fiscal baixa; sem sessão ou sem permissão nada é lido", async () => {
    mocks.identity = null;
    let response = await GET(request(), context());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, code: "UNAUTHENTICATED", message: "Sua sessão terminou. Entre de novo para continuar." });
    mocks.identity = { username: "synthetic-viewer", pageAccess: ["reservations", "fiscal_documents"] }; mocks.admin = false;
    response = await GET(request(), context());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(mocks.source).not.toHaveBeenCalled();
  });

  it("entrega o XML guardado como arquivo, sem cache", async () => {
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="nfse-${KEY}.xml"`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(NOTE_XML);
    expect(mocks.source).toHaveBeenCalledExactlyOnceWith(ID, "note", undefined);
  });

  it("?tipo=cancelamento baixa o XML do cancelamento", async () => {
    mocks.source.mockResolvedValue({ xml: "<evento>sintético</evento>", number: "999", key: KEY, filename: `nfse-${KEY}-cancelamento.xml` });
    const response = await GET(request("?tipo=cancelamento"), context());
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="nfse-${KEY}-cancelamento.xml"`);
    expect(await response.text()).toBe("<evento>sintético</evento>");
    expect(mocks.source).toHaveBeenCalledExactlyOnceWith(ID, "cancellation", undefined);
  });

  it("nota sem emissão confirmada, inexistente ou id fora do formato: 404 com frase simples", async () => {
    mocks.source.mockResolvedValueOnce(null);
    let response = await GET(request(), context());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "DOCUMENT_UNAVAILABLE", message: "O arquivo desta nota não está disponível." });
    response = await GET(request("", "nao-e-um-id"), context("nao-e-um-id"));
    expect(response.status).toBe(404);
    expect(mocks.source).toHaveBeenCalledTimes(1);
  });

  it("botão antigo nunca abre a nota nova que substituiu a cancelada", async () => {
    const stale = await GET(request("?number=998"), context());
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ ok: false, code: "INVOICE_CHANGED" });
    expect(mocks.source).toHaveBeenLastCalledWith(ID, "note", "998");
    expect((await GET(request("?number=999"), context())).status).toBe(200);
  });

  it("falha de leitura nunca devolve texto cru", async () => {
    mocks.source.mockRejectedValueOnce(new Error("conteúdo sensível da nota"));
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    const body = await response.text();
    expect(body).not.toContain("sensível");
    expect(JSON.parse(body)).toMatchObject({ ok: false, code: "FISCAL_UNAVAILABLE" });
  });
});
