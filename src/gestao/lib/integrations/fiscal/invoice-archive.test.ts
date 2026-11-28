import {describe,it,expect} from "vitest";
import {summarizeInvoiceArchive,siegCoverageSummary,type InvoiceArchiveEvent} from "./invoice-archive";
import type {InvoiceSummary} from "./invoice";
const invoice={id:"synthetic",status:"draft",number:null} as InvoiceSummary;
const base:InvoiceArchiveEvent={id:1,invoice_id:"synthetic",dps_number:1,revision:3,number:"999",status:"issued",amount_cents:100,created_at:"2026-09-29T12:00:00Z"};
describe("fiscal source coverage",()=>{
  it("counts documents, not transitions, and retains cancelled notes after a new preparation",()=>{
    const result=summarizeInvoiceArchive([invoice],[base,{...base,status:"cancelled",revision:4},{...base,dps_number:2,number:"1000",revision:7}]);
    expect(result.counts).toEqual({issued:1,cancelled:1,pending:1});expect(result.entries).toHaveLength(2);
    expect(result.entries.find(e=>e.number==="999")?.status).toBe("cancelled");expect(result.entries.every(e=>!e.current)).toBe(true);
  });
  it("only enables current PDF for the matching confirmed number and state",()=>{
    const result=summarizeInvoiceArchive([{...invoice,number:"999",status:"cancelled"}],[base,{...base,status:"cancelled",revision:4}]);
    expect(result.entries[0].current).toBe(true);expect(result.counts.issued).toBe(0);
  });
  it("derives SIEG cutoff and gaps from recorded rows, without fixed month totals",()=>{
    expect(siegCoverageSummary([])).toEqual({months:0,matched:0,cutoff:null,completeExport:false});
    expect(siegCoverageSummary([{period:"2026-09",cutoff_date:"2026-09-27",source_rows:3,imported_rows:3},{period:"2026-10",cutoff_date:"2026-10-01",source_rows:2,imported_rows:1}])).toEqual({months:2,matched:1,cutoff:"2026-10-01",completeExport:false});
  });
});
