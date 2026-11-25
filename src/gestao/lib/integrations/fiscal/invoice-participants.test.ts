import { describe, expect, it } from "vitest";
import { parseInvoiceParticipants } from "./invoice-participants";

const ns = "http://www.sped.fazenda.gov.br/nfse";
const wrap = (body: string) => `<NFSe xmlns="${ns}"><infNFSe>${body}</infNFSe></NFSe>`;

describe("archived NFS-e participants", () => {
  it("reads provider and recipient from their own XML blocks", () => {
    const xml = wrap("<emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS><toma><xNome>Tomador Sintético</xNome></toma><serv><xNome>Não é pessoa</xNome></serv></infDPS></DPS>");
    expect(parseInvoiceParticipants(xml)).toEqual({ providerName: "Prestador Sintético", recipientName: "Tomador Sintético" });
  });

  it("keeps an absent recipient absent instead of inventing a guest", () => {
    expect(parseInvoiceParticipants(wrap("<emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS/></DPS>")))
      .toEqual({ providerName: "Prestador Sintético", recipientName: null });
  });

  it("rejects unsafe or unrelated XML", () => {
    expect(() => parseInvoiceParticipants("<!DOCTYPE NFSe><NFSe/>")).toThrow("FISCAL_PARTICIPANTS_INVALID");
    expect(() => parseInvoiceParticipants("<NFSe><infNFSe/></NFSe>")).toThrow("FISCAL_PARTICIPANTS_INVALID");
    expect(() => parseInvoiceParticipants(wrap("<emit><xNome>Sintético</xNome></emit>"), "1".repeat(50)))
      .toThrow("FISCAL_PARTICIPANTS_INVALID");
  });
});
