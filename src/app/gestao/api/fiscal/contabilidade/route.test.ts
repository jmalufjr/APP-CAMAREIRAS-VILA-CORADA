import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ identity: vi.fn(), build: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: mock.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/accounting/accounting-export.server", () => ({ buildAccountingFile: mock.build }));
import { GET } from "./route";

const get = (query: string) => GET(new NextRequest(`https://synthetic.example/gestao/api/fiscal/contabilidade?${query}`));

afterEach(() => vi.clearAllMocks());

describe("relatório da contabilidade", () => {
  it("só com sessão e acesso à área fiscal; consulta vale para acesso somente leitura", async () => {
    mock.identity.mockReturnValue(null);
    expect((await get("tipo=consumo&mes=2026-11")).status).toBe(401);
    mock.identity.mockReturnValue({ pageAccess: ["reservations"] });
    expect((await get("tipo=consumo&mes=2026-11")).status).toBe(403);
    expect(mock.build).not.toHaveBeenCalled();
    mock.identity.mockReturnValue({ pageAccess: ["fiscal_documents"], readOnly: true });
    mock.build.mockResolvedValue({ filename: "notas-consumo-nfce-2026-11.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: new Uint8Array([80, 75]) });
    const response = await get("tipo=consumo&mes=2026-11");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="notas-consumo-nfce-2026-11.xlsx"');
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mock.build).toHaveBeenCalledWith("consumo", "2026-11", "xlsx", "emissao");
  });

  it("recusa pedido incompleto e repassa formato e base", async () => {
    mock.identity.mockReturnValue({ pageAccess: ["fiscal_documents"] });
    for (const query of ["tipo=outro&mes=2026-11", "tipo=consumo&mes=2026-13", "tipo=consumo&mes=2026-11&formato=pdf", "mes=2026-11"]) {
      expect((await get(query)).status, query).toBe(400);
    }
    mock.build.mockResolvedValue({ filename: "x.zip", contentType: "application/zip", bytes: new Uint8Array([80, 75]) });
    await get("tipo=hospedagem&mes=2026-10&formato=zip&base=competencia");
    expect(mock.build).toHaveBeenCalledWith("hospedagem", "2026-10", "zip", "competencia");
  });

  it("falha ao montar o arquivo vira 503 sem detalhe interno", async () => {
    mock.identity.mockReturnValue({ pageAccess: ["fiscal_documents"] });
    mock.build.mockRejectedValue(new Error("FISCAL_UNAVAILABLE segredo"));
    const response = await get("tipo=consumo&mes=2026-11&formato=zip");
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("segredo");
  });
});
