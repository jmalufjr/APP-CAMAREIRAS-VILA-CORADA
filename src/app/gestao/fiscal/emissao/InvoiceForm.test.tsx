import {describe,it,expect,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
import {InvoiceForm} from "./InvoiceForm";
const base={reference:"SYNTHETIC",revision:1,recipient:{document:"",name:"",email:""},changed:false,eligible:true,configured:true,canWrite:true};
describe("invoice action clarity",()=>{
  it("explains what a status check does, without offering another active issuance",()=>{
    const html=renderToStaticMarkup(<InvoiceForm {...base} status="issued"/>);
    expect(html).toContain("Verificar cancelamento no portal");expect(html).toContain("não cancela nem emite notas");
    expect(html).not.toContain("Atualizar situação na SEFIN");expect(html).not.toContain("Autorizar e emitir");
  });
  it("offers explicit new preparation after cancellation, not immediate emission",()=>{
    const html=renderToStaticMarkup(<InvoiceForm {...base} status="cancelled"/>);
    expect(html).toContain("Preparar nova nota");expect(html).toContain("histórico");expect(html).not.toContain("Autorizar e emitir");
  });
  it("asks about another active note so a cancelled predecessor does not block confirmation",()=>{
    expect(renderToStaticMarkup(<InvoiceForm {...base} status="draft"/>)).toContain("não existe outra nota ativa");
  });
});
