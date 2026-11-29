import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ identity: vi.fn(), document: vi.fn(), xml: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/notes-read.server", () => ({ getDfeDocument: mock.document, getDfeDocumentXml: mock.xml }));
import { accessKey, procNFe, resNFe } from "@/gestao/lib/integrations/fiscal/dfe/dfe.test-fixture";
import { GET as getPdf } from "./pdf/route";
import { GET as getXml } from "./xml/route";

const ID = "0b0f6a7e-3c1d-4e8a-9f2b-5d6c7e8f9a01";
const KEY = accessKey("55", 321);
const request = (kind: "xml" | "pdf", id = ID) => new NextRequest(`https://vila-corada.example/gestao/api/fiscal/recebidas/${id}/${kind}`);
const context = (id = ID) => ({ params: Promise.resolve({ id }) });
const summary = (values: Record<string, unknown> = {}) => ({ id: ID, source: "nfe", nsu: "000000000000042", kind: "full", accessKey: KEY, model: "55",
  situation: "authorized", ...values });

beforeEach(() => {
  mock.identity.mockReturnValue({ username: "joao:admin", pageAccess: ["fiscal_documents"], joao: true });
  mock.document.mockResolvedValue(summary());
  mock.xml.mockResolvedValue({ document: summary(), xml: Buffer.from(procNFe(KEY), "utf8") });
});
afterEach(() => vi.clearAllMocks());

describe("XML de documento recebido", () => {
  it("exige sessão com acesso às notas", async () => {
    mock.identity.mockReturnValue(null);
    expect((await getXml(request("xml"), context())).status).toBe(401);
    mock.identity.mockReturnValue({ username: "joao:reservas", pageAccess: ["reservations"] });
    const denied = await getXml(request("xml"), context());
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(mock.xml).not.toHaveBeenCalled();
  });

  it("devolve o XML original como arquivo, sem cache", async () => {
    const response = await getXml(request("xml"), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="nfe-nota-${KEY}.xml"`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe(procNFe(KEY));
  });

  it("id inválido ou documento inexistente: 404; acervo sem chave ou conteúdo corrompido: 503 sem detalhe", async () => {
    expect((await getXml(request("xml", "1"), context("1"))).status).toBe(404);
    expect(mock.xml).not.toHaveBeenCalled();
    mock.xml.mockResolvedValueOnce(null);
    expect(await (await getXml(request("xml"), context())).json()).toEqual({ ok: false, code: "NOT_FOUND", message: "Documento não encontrado." });
    mock.xml.mockRejectedValueOnce(new Error("FISCAL_ARCHIVE_KEY_MISSING"));
    const unconfigured = await getXml(request("xml"), context());
    expect(unconfigured.status).toBe(503);
    expect(await unconfigured.json()).toMatchObject({ code: "ARCHIVE_UNCONFIGURED" });
    mock.xml.mockRejectedValueOnce(new Error("FISCAL_PAYLOAD_INVALID: detalhe"));
    const broken = await getXml(request("xml"), context());
    expect(broken.status).toBe(503);
    expect(JSON.stringify(await broken.json())).not.toContain("detalhe");
  });
});

describe("PDF de nota recebida", () => {
  it("nota completa: devolve o PDF de conferência", async () => {
    const response = await getPdf(request("pdf"), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(`inline; filename="nfe-${KEY}.pdf"`);
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("resumo, evento, CT-e e NFC-e não têm PDF: 404 com explicação e sem abrir o conteúdo cifrado", async () => {
    for (const [values, text] of [
      [{ kind: "summary" }, "só há o resumo"], [{ kind: "event" }, "só há o resumo"],
      [{ source: "cte" }, "Baixe o XML"], [{ model: "65" }, "Baixe o XML"],
    ] as const) {
      mock.document.mockResolvedValueOnce(summary(values));
      const response = await getPdf(request("pdf"), context());
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body).toMatchObject({ ok: false, code: "PDF_UNAVAILABLE" });
      expect(body.message).toContain(text);
    }
    expect(mock.xml).not.toHaveBeenCalled();
  });

  it("exige sessão; documento inexistente 404; XML que não é a nota esperada 503 sem detalhe", async () => {
    mock.identity.mockReturnValueOnce(null);
    expect((await getPdf(request("pdf"), context())).status).toBe(401);
    mock.document.mockResolvedValueOnce(null);
    expect((await getPdf(request("pdf"), context())).status).toBe(404);
    mock.xml.mockResolvedValueOnce({ document: summary(), xml: Buffer.from(resNFe(KEY), "utf8") });
    const response = await getPdf(request("pdf"), context());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, code: "UNAVAILABLE" });
  });
});
