import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
vi.mock("server-only",()=>({}));
const mocks=vi.hoisted(()=>{
  class InvoiceAmountChangedError extends Error { constructor(readonly amountCents:number){super("AMOUNT_CHANGED");} }
  class InvoiceCancellationRejectedError extends Error { constructor(readonly errors:{code:string;description:string}[]){super("CANCELLATION_REJECTED");} }
  class PortalNoteExistsError extends Error { constructor(readonly number:string){super("PORTAL_NOTE_EXISTS");} }
  return {allowed:true,authorize:vi.fn(),prepare:vi.fn(),check:vi.fn(),cancel:vi.fn(),source:vi.fn(),InvoiceAmountChangedError,InvoiceCancellationRejectedError,PortalNoteExistsError};
});
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server",()=>({requestSessionIdentity:()=>({username:"synthetic"})}));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server",()=>({canStartFiscalSync:async()=>mocks.allowed}));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server",()=>({authorizeInvoice:mocks.authorize,prepareInvoice:mocks.prepare,checkInvoice:mocks.check,
  invoiceSource:mocks.source,InvoiceAmountChangedError:mocks.InvoiceAmountChangedError,
  cancelInvoice:mocks.cancel,InvoiceCancellationRejectedError:mocks.InvoiceCancellationRejectedError,PortalNoteExistsError:mocks.PortalNoteExistsError}));
import {POST} from "./route";
const req=(body:unknown,origin="https://example.test")=>new NextRequest("https://example.test/api/fiscal/issuance",{method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
const recipient={document:"",name:"",email:""};
beforeEach(()=>{mocks.allowed=true;vi.clearAllMocks();mocks.authorize.mockResolvedValue(undefined);mocks.prepare.mockResolvedValue(undefined);
  mocks.source.mockResolvedValue({amountCents:120000});});
describe("fiscal authorization route",()=>{
  it("rejects unauthorized users and cross-origin calls",async()=>{
    const body={action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true,expectedAmountCents:100000};
    expect((await POST(req(body,"https://other.test"))).status).toBe(403);
    mocks.allowed=false;const denied=await POST(req(body));expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ok:false,code:"FORBIDDEN",error:"Você não tem permissão para emitir notas."});
    expect(mocks.authorize).not.toHaveBeenCalled();
  });
  it("nota da mesma estadia já no portal nacional: nada é emitido, e a frase diz o número dela",async()=>{
    mocks.authorize.mockRejectedValueOnce(new mocks.PortalNoteExistsError("277"));
    const response=await POST(req({action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true,expectedAmountCents:100000}));
    expect(response.status).toBe(409);
    const body=await response.json();
    expect(body.code).toBe("PORTAL_NOTE_EXISTS");expect(body.message).toContain("NFS-e 277");expect(body.message).toContain("nada foi emitido");
  });
  it("requires both explicit authorization and duplicate-invoice confirmation",async()=>{
    for(const fields of [{},{authorized:true},{notIssuedElsewhere:true}])expect((await POST(req({action:"authorize",reference:"QA",revision:1,expectedAmountCents:100000,...fields}))).status).toBe(409);
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect((await POST(req({action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true,expectedAmountCents:100000}))).status).toBe(200);
    expect(mocks.authorize).toHaveBeenCalledExactlyOnceWith("QA",1,"synthetic",100000);
  });
  it("returns the outcome of a cancellation check without issuing or preparing",async()=>{
    const invoiceId="11111111-1111-4111-8111-111111111111";
    mocks.check.mockResolvedValue({status:"cancelled",checkedAt:"2026-10-01T12:00:00Z"});
    const result=await POST(req({action:"check",reference:"QA",revision:3,invoiceId}));
    expect(await result.json()).toEqual({ok:true,status:"cancelled",checkedAt:"2026-10-01T12:00:00Z"});
    expect(mocks.check).toHaveBeenCalledWith("QA","synthetic",invoiceId);
    expect(mocks.prepare).not.toHaveBeenCalled();expect(mocks.authorize).not.toHaveBeenCalled();
  });
});
describe("cancelamento da nota de hospedagem pelo sistema",()=>{
  const invoiceId="11111111-1111-4111-8111-111111111111";
  const body={action:"cancel",confirmed:true,reference:"QA",revision:4,invoiceId,cancelCode:"1",cancelReason:"Nota emitida com o valor errado"};
  it("só cancela com confirmação, id da nota, motivo e texto; repassa a versão que a pessoa viu",async()=>{
    mocks.cancel.mockResolvedValue({status:"cancelled",checkedAt:"2026-12-19T12:00:00Z"});
    for(const partial of [{confirmed:undefined},{invoiceId:undefined},{cancelCode:undefined},{cancelReason:undefined}])
      expect((await POST(req({...body,...partial}))).status).toBe(409);
    expect(mocks.cancel).not.toHaveBeenCalled();
    const result=await POST(req(body));
    expect(await result.json()).toEqual({ok:true,status:"cancelled",checkedAt:"2026-12-19T12:00:00Z"});
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith("QA",4,"synthetic",{code:"1",text:"Nota emitida com o valor errado"},invoiceId);
    expect(mocks.authorize).not.toHaveBeenCalled();expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("quem não pode emitir também não cancela",async()=>{
    mocks.allowed=false;expect((await POST(req(body))).status).toBe(403);expect(mocks.cancel).not.toHaveBeenCalled();
  });
  it("recusa do portal vira frase: prazo da prefeitura explica a análise fiscal; outras trazem o texto do portal",async()=>{
    mocks.cancel.mockRejectedValueOnce(new mocks.InvoiceCancellationRejectedError([{code:"E0822",description:"Fora do prazo"}]));
    const late=await (await POST(req(body))).json();
    expect(late).toMatchObject({ok:false,code:"CANCELLATION_REJECTED",portalCodes:["E0822"]});
    expect(late.message).toContain("análise fiscal");expect(late.message).toContain("A nota continua emitida.");
    mocks.cancel.mockRejectedValueOnce(new mocks.InvoiceCancellationRejectedError([{code:"E0840",description:"Evento já registrado"}]));
    expect((await (await POST(req(body))).json()).message).toBe("O portal nacional recusou o cancelamento (E0840: Evento já registrado). A nota continua emitida.");
    mocks.cancel.mockRejectedValueOnce(new Error("CANCELLATION_UNCONFIRMED"));
    expect((await (await POST(req(body))).json()).message).toContain("o sistema confere no portal antes de enviar");
  });
});
describe("valor confirmado pela pessoa (expectedAmountCents)",()=>{
  it("leva o valor confirmado para a preparação e para a emissão",async()=>{
    expect((await POST(req({action:"prepare",reference:"QA",revision:0,recipient,expectedAmountCents:100000}))).status).toBe(200);
    expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith("QA",recipient,0,"synthetic",100000,{requireRecipient:true,foreignGuest:false});
    // Preparar sem valor confirmado continua valendo (a tela antiga mostra o valor depois de preparar).
    await POST(req({action:"prepare",reference:"QA",revision:0,recipient}));
    expect(mocks.prepare).toHaveBeenLastCalledWith("QA",recipient,0,"synthetic",undefined,{requireRecipient:true,foreignGuest:false});
  });
  it("leva a data de competência escolhida para a preparação e recusa formato errado",async()=>{
    await POST(req({action:"prepare",reference:"QA",revision:0,recipient,expectedAmountCents:100000,competence:"2026-11-20"}));
    expect(mocks.prepare).toHaveBeenLastCalledWith("QA",recipient,0,"synthetic",100000,{requireRecipient:true,foreignGuest:false,competence:"2026-11-20"});
    mocks.prepare.mockClear();
    const bad=await POST(req({action:"prepare",reference:"QA",revision:0,recipient,competence:20261120}));
    expect(bad.status).toBe(409);expect((await bad.json()).code).toBe("COMPETENCE_INVALID");expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("sempre exige quem recebe a nota; só o switch \"Só passaporte\" libera a nota sem dados",async()=>{
    const blank={document:"",name:"",email:""};
    await POST(req({action:"prepare",reference:"QA",revision:0,recipient:blank,expectedAmountCents:100000,foreignGuest:true}));
    expect(mocks.prepare).toHaveBeenLastCalledWith("QA",expect.anything(),0,"synthetic",100000,{requireRecipient:true,foreignGuest:true});
    mocks.prepare.mockClear();
    const invalid=await POST(req({action:"prepare",reference:"QA",revision:0,recipient:blank,foreignGuest:"sim"}));
    expect(invalid.ok).toBe(false);expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("não emite sem o valor confirmado: responde o valor de agora para a tela confirmar",async()=>{
    const response=await POST(req({action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true}));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ok:false,code:"AMOUNT_CHANGED",amountCents:120000,message:"O valor da nota mudou para R$ 1.200,00. Confira e confirme de novo."});
    expect(mocks.authorize).not.toHaveBeenCalled();
  });
  it("valor mudou depois da confirmação: 409 AMOUNT_CHANGED com o valor novo, na preparação e na emissão",async()=>{
    mocks.prepare.mockRejectedValueOnce(new mocks.InvoiceAmountChangedError(108000));
    const prepared=await POST(req({action:"prepare",reference:"QA",revision:0,recipient,expectedAmountCents:100000}));
    expect(prepared.status).toBe(409);
    const body=await prepared.json();
    expect(body).toEqual({ok:false,code:"AMOUNT_CHANGED",message:"O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo.",
      error:"O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo.",amountCents:108000});
    mocks.authorize.mockRejectedValueOnce(new mocks.InvoiceAmountChangedError(108000));
    const sent=await POST(req({action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true,expectedAmountCents:100000}));
    expect(sent.status).toBe(409);expect(await sent.json()).toMatchObject({code:"AMOUNT_CHANGED",amountCents:108000});
  });
  it("recusa valor confirmado que não é um número inteiro de centavos",async()=>{
    for(const expectedAmountCents of [0,-1,10.5,"100000",{}]){
      const response=await POST(req({action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true,expectedAmountCents}));
      expect(response.status).toBe(409);expect((await response.json()).code).not.toBe("AMOUNT_CHANGED");
    }
    expect(mocks.authorize).not.toHaveBeenCalled();expect(mocks.source).not.toHaveBeenCalled();
  });
  it("as frases de erro falam em portal nacional e em quem recebe a nota, sem sigla",async()=>{
    for(const [code,expected] of [["READBACK_PENDING","portal nacional"],["READBACK_UNAVAILABLE","portal nacional"],["FISCAL_TRANSPORT_FAILED","portal nacional"]] as const){
      mocks.check.mockRejectedValueOnce(new Error(code));
      const body=await (await POST(req({action:"check",reference:"QA",revision:1}))).json();
      expect(body).toMatchObject({ok:false,code});expect(body.message).toContain(expected);expect(body.error).toBe(body.message);
      expect(body.message).not.toMatch(/SEFIN|API/);
    }
    const invalid=await (await POST(req({action:"prepare",reference:"QA",revision:0,recipient:{document:"1",name:"x",email:""}}))).json();
    expect(invalid.message).toContain("quem recebe a nota");expect(invalid.message).not.toContain("tomador");
    mocks.check.mockRejectedValueOnce(new Error("texto cru do banco"));
    const unknown=await (await POST(req({action:"check",reference:"QA",revision:1}))).json();
    expect(unknown.code).toBe("ISSUANCE_FAILED");expect(unknown.message).not.toContain("texto cru");
  });
});
