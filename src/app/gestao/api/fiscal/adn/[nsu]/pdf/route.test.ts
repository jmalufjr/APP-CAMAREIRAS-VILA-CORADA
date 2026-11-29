import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ identity: vi.fn(), source: vi.fn(), parse: vi.fn(), render: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/adn-pdf-source.server", () => ({ getAdnPdfSource: mock.source }));
vi.mock("@/gestao/lib/integrations/fiscal/danfse.server", () => ({ parseDanfse: mock.parse, renderDanfse: mock.render }));
import { GET } from "./route";

const request = new NextRequest("https://synthetic.example/api/fiscal/adn/12/pdf");
const context = (nsu: string) => ({ params: Promise.resolve({ nsu }) });

afterEach(() => vi.clearAllMocks());

describe("ADN PDF route", () => {
  it("requires a fiscal session before reading the encrypted archive", async () => {
    mock.identity.mockReturnValue(null);
    expect((await GET(request, context("12"))).status).toBe(401);
    mock.identity.mockReturnValue({ pageAccess: ["reservations"] });
    expect((await GET(request, context("12"))).status).toBe(403);
    expect(mock.source).not.toHaveBeenCalled();
  });

  it("returns only a validated PDF for a scoped NFS-e", async () => {
    mock.identity.mockReturnValue({ pageAccess: ["fiscal_documents"] });
    mock.source.mockResolvedValue({ xml: "synthetic", key: "1".repeat(50), cancelled: true });
    mock.parse.mockResolvedValue({ nNFSe: "99" });
    mock.render.mockResolvedValue(Buffer.from("%PDF-synthetic"));
    const result = await GET(request, context("12"));
    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toBe("application/pdf");
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(mock.parse).toHaveBeenCalledWith("synthetic", { key: "1".repeat(50), cancelled: true });
    expect(Buffer.from(await result.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("põe a faixa com a logomarca só na nota emitida pela pousada; nota de terceiro sai sem ela", async () => {
    mock.identity.mockReturnValue({ pageAccess: ["fiscal_documents"] });
    mock.parse.mockResolvedValue({ nNFSe: "99" });
    mock.render.mockResolvedValue(Buffer.from("%PDF-synthetic"));
    const base = { xml: "synthetic", key: "1".repeat(50), cancelled: false };
    mock.source.mockResolvedValue({ ...base, issuedByCompany: true });
    expect((await GET(request, context("12"))).status).toBe(200);
    expect(mock.render).toHaveBeenLastCalledWith({ nNFSe: "99" }, { brandStrip: true });
    // Pousada como tomadora (nota de fornecedor), ou papel desconhecido: sem a nossa logomarca.
    for (const source of [{ ...base, issuedByCompany: false }, base, { ...base, issuedByCompany: "true" }]) {
      mock.source.mockResolvedValue(source);
      expect((await GET(request, context("12"))).status).toBe(200);
      expect(mock.render).toHaveBeenLastCalledWith({ nNFSe: "99" }, { brandStrip: false });
    }
  });

  it("does not render an event, missing note or invalid NSU", async () => {
    mock.identity.mockReturnValue({ pageAccess: ["fiscal_documents"] });
    expect((await GET(request, context("not-a-number"))).status).toBe(404);
    mock.source.mockResolvedValue(null);
    expect((await GET(request, context("12"))).status).toBe(404);
    expect(mock.parse).not.toHaveBeenCalled();
  });
});
