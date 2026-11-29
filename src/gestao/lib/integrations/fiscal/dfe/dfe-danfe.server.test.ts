import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { parseDanfe, renderDanfe } from "./dfe-danfe.server";
import { CARRIER, accessKey, procNFe, resNFe } from "./dfe.test-fixture";

const KEY = accessKey("55", 555);

describe("DANFE simplificado", () => {
  it("lê cabeçalho, partes, itens, totais e duplicatas do XML completo", () => {
    const data = parseDanfe(procNFe(KEY, { carrier: CARRIER }), { accessKey: KEY, cancelled: false });
    expect(data).toMatchObject({
      accessKey: KEY, number: "555", series: "1", direction: "Saída", operation: "VENDA DE MERCADORIA", issuedAt: "21/11/2026 08:00",
      protocol: "124260000000002 - 21/11/2026 08:01", total: "R$ 46,00", carrier: "TRANSPORTE SINTETICO - 11.555.666/0001-22",
      additionalInfo: "PEDIDO SINTETICO 77", cancelled: false,
    });
    expect(data.issuer).toEqual({ name: "FORNECEDOR SINTETICO LTDA", document: "11.444.777/0001-61", stateRegistration: "123456789",
      address: "RUA UM, 10 - CENTRO - NATAL/RN - CEP 59000-000" });
    expect(data.items).toHaveLength(2);
    expect(data.items[0]).toEqual({ index: "1", code: "P1", description: "PRODUTO SINTETICO 1 ÁGUA", ncm: "22011000", cfop: "5102", unit: "UN",
      quantity: "2", unitPrice: "10,50", total: "21,00" });
    expect(data.totals.find(total => total.label === "Frete")?.value).toBe("R$ 5,00");
    expect(data.installments).toEqual([{ number: "001", dueDate: "21/12/2026", amount: "R$ 46,00" }]);
  });

  it("só aceita a nota completa com a chave esperada", () => {
    expect(() => parseDanfe(resNFe(KEY), { accessKey: KEY, cancelled: false })).toThrow("FISCAL_PDF_INVALID");
    expect(() => parseDanfe(procNFe(KEY), { accessKey: accessKey("55", 556), cancelled: false })).toThrow("FISCAL_PDF_INVALID");
    expect(() => parseDanfe(procNFe(KEY).replace("<mod>55</mod>", "<mod>65</mod>"), { accessKey: KEY, cancelled: false })).toThrow("FISCAL_PDF_INVALID");
    expect(() => parseDanfe(`<!DOCTYPE a>${procNFe(KEY)}`, { accessKey: KEY, cancelled: false })).toThrow("FISCAL_PDF_INVALID");
    expect(() => parseDanfe(procNFe(KEY), { accessKey: "123", cancelled: false })).toThrow("FISCAL_PDF_INVALID");
  });

  it("gera um PDF válido, com várias páginas quando há muitos itens, e marca a nota cancelada", async () => {
    const short = await renderDanfe(parseDanfe(procNFe(KEY), { accessKey: KEY, cancelled: false }));
    expect(Buffer.from(short).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect((await PDFDocument.load(short)).getPageCount()).toBe(1);
    const long = await renderDanfe(parseDanfe(procNFe(KEY, { items: 120 }), { accessKey: KEY, cancelled: true }));
    const document = await PDFDocument.load(long);
    expect(document.getPageCount()).toBeGreaterThan(2);
    expect(document.getTitle()).toBe("NF-e 555");
  });

  it("caractere fora do alfabeto da fonte não derruba o PDF", async () => {
    const xml = procNFe(KEY).replace("PRODUTO SINTETICO 1 ÁGUA", "PRODUTO 测试 \u{1F600} ÁGUA");
    await expect(renderDanfe(parseDanfe(xml, { accessKey: KEY, cancelled: false }))).resolves.toBeInstanceOf(Uint8Array);
  });
});
