import {describe,it,expect} from "vitest";
import {invoiceCheckoutPassed,invoiceLabel,invoiceServiceDescription,isImportedConsumptionCharge,lodgingInvoiceAmount,lodgingInvoiceDiffers,lodgingNoteBreakdown,parseRecipient,validTaxDocument,type InvoiceSummary} from "./invoice";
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
  });
  it("treats a lodging-only note as complete: its consumption is invoiced apart",()=>{
    const row={status:"issued",number:"123",scope:"lodging_only",amount_cents:10000} as InvoiceSummary;
    // O total da estadia (com consumo) é maior que a nota, e isso não é diferença numa nota só de hospedagem.
    expect(invoiceLabel(row,true,12000)).toBe("NFS-e 123 emitida");
    expect(invoiceLabel(row,true,12000,10000)).toBe("NFS-e 123 emitida");
    expect(invoiceLabel(row,true,12000,10500)).toContain("conferir diferença");
    // Nota antiga (scope total) continua conferida contra o total com consumo, como sempre foi.
    expect(invoiceLabel({...row,scope:"total"},true,12000,10000)).toContain("conferir diferença");
  });
  it("leaves imported app consumption out of the lodging invoice and keeps manual consumption in",()=>{
    const charges=[
      {kind:"lodging",source:"stays",status:"active",amountCents:10000},
      {kind:"consumption",source:"consumption_api",status:"active",amountCents:2500},
      {kind:"consumption",source:"consumption_api",status:"cancelled",amountCents:9900},
      {kind:"consumption",source:"manual",status:"active",amountCents:700},
    ];
    // total da estadia = 10000 de hospedagem e extras + 2500 importado + 700 lançado à mão
    const production={nfceProduction:true};
    expect(lodgingInvoiceAmount(13200,charges,production)).toEqual({scope:"lodging_only",importedConsumptionCents:2500,amountCents:10700});
    expect(lodgingInvoiceAmount(11000,[],production)).toEqual({scope:"lodging_only",importedConsumptionCents:0,amountCents:11000});
    // Nota de consumo desligada ou em teste: nada sai da nota de hospedagem, como sempre foi.
    expect(lodgingInvoiceAmount(13200,charges,{nfceProduction:false})).toEqual({scope:"total",importedConsumptionCents:0,amountCents:13200});
    expect(isImportedConsumptionCharge({kind:"consumption",source:"manual"})).toBe(false);
    expect(isImportedConsumptionCharge({kind:"extra",source:"consumption_api"})).toBe(false);
  });
  it("only an issued note with a different amount counts as a difference to check",()=>{
    const issued={status:"issued",amount_cents:10000} as InvoiceSummary;
    expect(lodgingInvoiceDiffers(issued,10000)).toBe(false);
    expect(lodgingInvoiceDiffers(issued,12000)).toBe(true);
    expect(lodgingInvoiceDiffers(issued,undefined)).toBe(false);
    expect(lodgingInvoiceDiffers({...issued,status:"draft"},12000)).toBe(false);
    expect(lodgingInvoiceDiffers({...issued,status:"cancelled"},12000)).toBe(false);
    expect(lodgingInvoiceDiffers(undefined,12000)).toBe(false);
  });
  it("does not mention consumption in a lodging-only description and keeps the old text for old notes",()=>{
    const stay={reference:"QA-001",primaryGuestName:"Hóspede Sintético",originName:"Booking.com",checkInDate:"2026-09-27",checkOutDate:"2026-09-29"};
    const lodgingOnly=invoiceServiceDescription(stay,"lodging_only");
    expect(lodgingOnly).toBe("Serviços de hospedagem da reserva QA-001, incluindo extras da estadia. Hóspede: Hóspede Sintético; Check-in: 27/09/2026; Check-out: 29/09/2026; Canal da reserva: Booking.com.");
    expect(lodgingOnly.toLowerCase()).not.toContain("consumo");
    expect(invoiceServiceDescription(stay,"total")).toBe(invoiceServiceDescription(stay));
    expect(invoiceServiceDescription(stay)).toContain("incluindo extras e consumo da estadia");
  });
  it("splits the lodging note into nights, extras and the consumption it carries, always adding up to the note",()=>{
    // Diárias R$ 950 + extras R$ 150: a nota de hospedagem leva os dois; o consumo do aplicativo sai em nota de consumo.
    expect(lodgingNoteBreakdown({noteCents:110000,bookTotalCents:110000,extrasCents:15000})).toEqual({lodgingCents:95000,extrasCents:15000,consumptionCents:0,combined:false});
    // O que a nota vale além de diárias e extras é consumo dentro dela (lançado ou ajustado à mão).
    const carried=lodgingNoteBreakdown({noteCents:114000,bookTotalCents:110000,extrasCents:15000})!;
    expect(carried).toEqual({lodgingCents:95000,extrasCents:15000,consumptionCents:4000,combined:false});
    expect(carried.lodgingCents+carried.extrasCents+carried.consumptionCents).toBe(114000);
    // Mesma conta que a nota usa: total da estadia menos o consumo que sai em nota de consumo.
    const charges=[{kind:"extra",source:"stays",status:"active",amountCents:15000},
      {kind:"consumption",source:"consumption_api",status:"active",amountCents:7600,sourceAmountCents:7600,sourceKey:"consumption-account:11111111-1111-4111-8111-111111111111"},
      {kind:"consumption",source:"manual",status:"active",amountCents:4000}];
    const note=lodgingInvoiceAmount(110000+7600+4000,charges,{nfceProduction:true});
    expect(note).toMatchObject({scope:"lodging_only",amountCents:114000,importedConsumptionCents:7600});
    expect(lodgingNoteBreakdown({noteCents:note.amountCents,bookTotalCents:110000,extrasCents:15000})).toEqual(carried);
    // Desconto lançado como extra fica negativo; diárias e extras que a origem não separou vêm juntos.
    expect(lodgingNoteBreakdown({noteCents:110000,bookTotalCents:110000,extrasCents:-10000})).toMatchObject({lodgingCents:120000,extrasCents:-10000});
    expect(lodgingNoteBreakdown({noteCents:110000,bookTotalCents:110000,extrasCents:0,undifferentiated:true})).toEqual({lodgingCents:110000,extrasCents:0,consumptionCents:0,combined:true});
    // Números que não fecham nunca viram composição: a tela mostra só o valor da nota.
    for(const input of [{noteCents:100000,bookTotalCents:110000,extrasCents:15000},{noteCents:0,bookTotalCents:0,extrasCents:0},
      {noteCents:110000,bookTotalCents:110000,extrasCents:120000},{noteCents:Number.NaN,bookTotalCents:110000,extrasCents:0},{noteCents:110000.5,bookTotalCents:110000,extrasCents:0}])
      expect(lodgingNoteBreakdown(input)).toBeNull();
  });
});
