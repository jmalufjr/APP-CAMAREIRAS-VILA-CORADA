import {describe,it,expect} from "vitest";
import {invoiceCheckoutPassed,invoiceLabel,invoiceServiceDescription,parseRecipient,validTaxDocument,type InvoiceSummary} from "./invoice";
describe("reservation invoices",()=>{
  it("describes the guest, dates and channel of the stay in Portuguese",()=>{
    expect(invoiceServiceDescription({reference:"QA-001",primaryGuestName:"Hóspede Sintético",originName:"Booking.com",checkInDate:"2026-09-27",checkOutDate:"2026-09-29"}))
      .toBe("Serviços de hospedagem da reserva QA-001, incluindo extras e consumo da estadia. Hóspede: Hóspede Sintético; Check-in: 27/09/2026; Check-out: 29/09/2026; Canal da reserva: Booking.com.");
  });
  it("does not invent guest or channel and strips control characters",()=>{
    const stay={reference:"QA",primaryGuestName:null,originName:null,checkInDate:"2026-09-27",checkOutDate:"2026-09-29"};
    expect(invoiceServiceDescription(stay)).toContain("Hóspede: Não informado na origem");
    expect(invoiceServiceDescription(stay)).toContain("Canal da reserva: Não informado na origem");
    expect(invoiceServiceDescription({...stay,primaryGuestName:"  Hóspede\n Sintético\u0000  "})).toContain("Hóspede: Hóspede Sintético;");
  });
  it("validates optional recipient, CPF and CNPJ without guessing identities",()=>{
    expect(parseRecipient({document:"",name:"",email:""})).toEqual({document:"",name:"",email:""});
    expect(validTaxDocument("52998224725")).toBe(true);
    expect(validTaxDocument("11222333000181")).toBe(true);
    for(const doc of ["11111111111","00000000000000","52998224724","11222333000180","text"] )expect(validTaxDocument(doc)).toBe(false);
    expect(parseRecipient({document:"529.982.247-25",name:"Synthetic recipient",email:"qa@example.test"})?.document).toBe("52998224725");
    expect(parseRecipient({document:"",name:"No document",email:""})).toBeNull();
    expect(parseRecipient({document:"52998224725",name:"Synthetic",email:"broken"})).toBeNull();
  });
  it("enforces checkout time in Fortaleza even on the checkout date",()=>{
    expect(invoiceCheckoutPassed("2026-10-01","12:00",new Date("2026-10-01T14:59:59Z"))).toBe(false);
    expect(invoiceCheckoutPassed("2026-10-01","12:00",new Date("2026-10-01T15:00:00Z"))).toBe(false);
    expect(invoiceCheckoutPassed("2026-10-01","12:00",new Date("2026-10-01T15:00:01Z"))).toBe(true);
    expect(invoiceCheckoutPassed("2026-10-01",null,new Date("2026-10-02T02:59:59Z"))).toBe(false);
    expect(invoiceCheckoutPassed("2026-10-01",null,new Date("2026-10-02T03:00:00Z"))).toBe(true);
    expect(invoiceCheckoutPassed("2026-02-30",null)).toBe(false);
  });
  it("never presents unavailable or unlinked records as proof of no historical invoice",()=>{
    expect(invoiceLabel(undefined,false)).toBe("Fiscal indisponível");
    expect(invoiceLabel(undefined)).toBe("Sem nota vinculada");
    const row={status:"issued",number:"123",scope:"total",amount_cents:12000} as InvoiceSummary;
    expect(invoiceLabel(row,true,12000)).toBe("NFS-e 123 emitida");
    expect(invoiceLabel(row,true,12500)).toContain("conferir diferença");
    expect(invoiceLabel({...row,scope:"lodging_only"},true,12000)).toContain("conferir diferença");
  });
});
