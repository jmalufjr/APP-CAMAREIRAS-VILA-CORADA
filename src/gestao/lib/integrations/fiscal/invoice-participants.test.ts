import { describe, expect, it } from "vitest";
import { maskTaxDocument, parseInvoiceParticipants } from "./invoice-participants";

const ns = "http://www.sped.fazenda.gov.br/nfse";
const wrap = (body: string) => `<NFSe xmlns="${ns}"><infNFSe>${body}</infNFSe></NFSe>`;

describe("archived NFS-e participants", () => {
  it("reads provider and recipient from their own XML blocks", () => {
    const xml = wrap("<emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS><toma><xNome>Tomador Sintético</xNome></toma><serv><xNome>Não é pessoa</xNome></serv></infDPS></DPS>");
    expect(parseInvoiceParticipants(xml)).toEqual({ providerName: "Prestador Sintético", recipientName: "Tomador Sintético",
      recipientDocumentMasked: null, guestName: null, reservationReference: null });
  });

  it("keeps an absent recipient absent instead of inventing a guest", () => {
    expect(parseInvoiceParticipants(wrap("<emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS/></DPS>")))
      .toEqual({ providerName: "Prestador Sintético", recipientName: null, recipientDocumentMasked: null, guestName: null, reservationReference: null });
  });

  it("mostra para quem a nota saiu com o CPF mascarado, e o hóspede e a reserva que estão no texto da própria nota", () => {
    const service = "<serv><cServ><xDescServ>Serviços de hospedagem da reserva QA-001, incluindo extras da estadia. Hóspede: Hóspede Sintético; Check-in: 27/09/2026; Check-out: 29/09/2026; Canal da reserva: Booking.com.</xDescServ></cServ></serv>";
    const person = wrap(`<emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS><toma><CPF>52998224725</CPF><xNome>Tomador Sintético</xNome></toma>${service}</infDPS></DPS>`);
    expect(parseInvoiceParticipants(person)).toEqual({ providerName: "Prestador Sintético", recipientName: "Tomador Sintético",
      recipientDocumentMasked: "***.982.247-**", guestName: "Hóspede Sintético", reservationReference: "QA-001" });
    const company = wrap(`<emit><xNome>Prestador Sintético</xNome></emit><DPS><infDPS><toma><CNPJ>11222333000181</CNPJ><xNome>Empresa Sintética</xNome></toma></infDPS></DPS>`);
    expect(parseInvoiceParticipants(company).recipientDocumentMasked).toBe("11.222.333/0001-81");
    // Hóspede que a origem não informou não vira nome.
    const unknown = wrap(`<emit><xNome>P</xNome></emit><DPS><infDPS>${service.replace("Hóspede Sintético", "Não informado na origem")}</infDPS></DPS>`);
    expect(parseInvoiceParticipants(unknown)).toMatchObject({ guestName: null, reservationReference: "QA-001", recipientName: null });
    expect(maskTaxDocument("529.982.247-25")).toBe("***.982.247-**");
    expect(maskTaxDocument("123")).toBeNull();
    expect(maskTaxDocument(null)).toBeNull();
  });

  it("rejects unsafe or unrelated XML", () => {
    expect(() => parseInvoiceParticipants("<!DOCTYPE NFSe><NFSe/>")).toThrow("FISCAL_PARTICIPANTS_INVALID");
    expect(() => parseInvoiceParticipants("<NFSe><infNFSe/></NFSe>")).toThrow("FISCAL_PARTICIPANTS_INVALID");
    expect(() => parseInvoiceParticipants(wrap("<emit><xNome>Sintético</xNome></emit>"), "1".repeat(50)))
      .toThrow("FISCAL_PARTICIPANTS_INVALID");
  });
});
