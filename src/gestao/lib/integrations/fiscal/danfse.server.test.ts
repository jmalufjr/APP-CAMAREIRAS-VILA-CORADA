import {describe,it,expect,vi} from "vitest";
import {PDFDocument} from "pdf-lib";
vi.mock("server-only",()=>({}));
import {parseDanfse,renderDanfse} from "./danfse.server";
import {syntheticInvoiceXml,syntheticInvoiceKey} from "./danfse.test-fixture";
const expected={key:syntheticInvoiceKey,number:"999",cancelled:false};
describe("archived DANFSe",()=>{
  it("keeps the authorized amount and description, including explicit zero retentions",async()=>{
    const data=await parseDanfse(syntheticInvoiceXml(),expected);
    expect(data.vServ).toBe("R$ 1.234,56");expect(data.vLiq).toBe("R$ 1.234,56");expect(data.vTotalRet).toBe("R$ 0,00");
    expect(data.xDescServ).toContain("Hóspede: Pessoa Sintética");expect(data.qrCodeDataUri).toMatch(/^data:image\/png;base64,/);
    expect(data.exclRedBC).toBe("-");expect(data.destinatarioIgualTomador).toBe(false);
  });
  it.each([false,true])("renders a single A4 PDF with recipient=%s and long description",async(recipient)=>{
    const data=await parseDanfse(syntheticInvoiceXml({recipient,long:true}),expected);
    const bytes=await renderDanfse(data);expect(bytes.subarray(0,5).toString()).toBe("%PDF-");
    const pdf=await PDFDocument.load(bytes);expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(595.28);expect(pdf.getPage(0).getHeight()).toBeCloseTo(841.89);
  });
  it("uses the confirmed cancellation event state, not original cStat=100",async()=>{
    const data=await parseDanfse(syntheticInvoiceXml(),{...expected,cancelled:true});
    expect(data.cancelada).toBe(true);expect(data.cStat).toBe("CANCELADA");
    expect((await renderDanfse(data)).length).toBeGreaterThan(1000);
  });
  it("accepts a validated ADN key when the note number comes from the XML",async()=>{
    const data=await parseDanfse(syntheticInvoiceXml(),{key:syntheticInvoiceKey,cancelled:false});
    expect(data.nNFSe).toBe("999");
  });
  it("rejects another key/number, duplicated critical nodes, DTD and missing authorized totals",async()=>{
    for(const xml of [syntheticInvoiceXml().replace(syntheticInvoiceKey,"2".repeat(50)),syntheticInvoiceXml().replace("<nNFSe>999</nNFSe>","<nNFSe>888</nNFSe>"),syntheticInvoiceXml().replace("<nNFSe>999</nNFSe>","<nNFSe>999</nNFSe><nNFSe>999</nNFSe>"),`<!DOCTYPE x>${syntheticInvoiceXml()}`,syntheticInvoiceXml().replace("<vLiq>1234.56</vLiq>","")])await expect(parseDanfse(xml,expected)).rejects.toThrow("FISCAL_PDF_INVALID");
  });
});
