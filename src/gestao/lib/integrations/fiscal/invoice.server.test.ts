import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
vi.mock("server-only",()=>({}));
const state=vi.hoisted(()=>({row:null as Record<string,unknown>|null,checkout:"2026-09-29",guest:"Hóspede Sintético",clientName:null as string|null,channel:"Booking.com",total:11000,post:vi.fn(),sign:vi.fn(),verify:vi.fn(),cancel:vi.fn(),signCancel:vi.fn(),registered:vi.fn(),sourceUnavailable:false,
  charges:[] as Record<string,unknown>[],liveNfce:[] as string[],nfceError:false,nfceReads:0,status:"booked",waived:false as boolean|"error"}));
const manualConsumption={id:"consumption-synthetic",kind:"consumption",status:"active",amountCents:2000,distributedCents:0,revision:1};
const importedConsumption={id:"imported-synthetic",kind:"consumption",source:"consumption_api",status:"active",amountCents:3500,distributedCents:0,revision:1};
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server",()=>({getStaysHospitalitySnapshot:async()=>({state:state.sourceUnavailable?"unavailable":"connected",complete:true,reservations:[{
  externalId:"synthetic",reference:"QA",checkInDate:"2026-09-27",checkOutDate:state.checkout,checkOutTime:"12:00",grossCents:state.total,
  hostingCents:10000,extrasCents:1000,currency:"BRL",status:state.status,originName:state.channel,primaryGuestName:state.guest,client:state.clientName?{name:state.clientName}:null}]}),getStaysReservationDetail:async(_r:unknown,_e:unknown,fallback:unknown)=>({state:"connected",detail:fallback})}));
// Pagamento das contas de consumo (lido do aplicativo): não muda mais o valor da nota nova; só ajuda a reconhecer nota antiga.
const bills=vi.hoisted(()=>({facts:new Map<string,{paid:boolean;paidAt:string|null;paymentRecognized:boolean}>() as Map<string,{paid:boolean;paidAt:string|null;paymentRecognized:boolean}>|null,asked:[] as string[][]}));
// Acervo do portal e vínculos de notas de fora: nenhum aqui (testes próprios em external-note-matching.test.ts).
const portal=vi.hoisted(()=>({duplicate:null as {number:string}|null,link:null as unknown}));
vi.mock("./external-notes.server",()=>({findPortalDuplicate:async()=>portal.duplicate,getExternalNoteLink:async()=>portal.link}));
vi.mock("./consumption-bill-facts.server",()=>({readConsumptionBillFacts:async(ids:string[])=>{bills.asked.push([...ids]);return bills.facts;}}));
vi.mock("@/gestao/lib/finance/reservation-pricing.server",()=>({listPriceBooks:async()=>({state:"connected",books:new Map()})}));
vi.mock("@/gestao/lib/finance/receipt-distributions.server",()=>({listStayCharges:async()=>({state:"connected",charges:structuredClone(state.charges)})}));
vi.mock("./invoice-transport.server",()=>({dpsId:(n:number)=>`DPS${n}`,fiscalRequest:(...args:unknown[])=>state.post(...args),signDps:(...args:unknown[])=>state.sign(...args),verifyIssuedXml:(...args:unknown[])=>state.verify(...args),verifyCancellation:(...args:unknown[])=>state.cancel(...args),
  signCancellation:(...args:unknown[])=>state.signCancel(...args),verifyRegisteredCancellation:(...args:unknown[])=>state.registered(...args),
  NFSE_CANCEL_CODES:["1","2","9"],nfseCancelReasonText:(text:unknown)=>{if(typeof text!=="string"||text.trim().length<15)throw new Error("CANCEL_REASON_INVALID");return text.trim();},
  portalErrors:(data:Record<string,unknown>)=>([] as {codigo:string;descricao:string}[]).concat((data.erro as never)??[]).map(e=>({code:e.codigo,description:e.descricao}))}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({from:(table:string)=>{
  let patch:Record<string,unknown>|null=null;let insert=false;const filters=new Map<string,unknown>();
  const query={select:()=>query,eq:(key:string,value:unknown)=>{filters.set(key,value);return query;},in:()=>query,order:()=>query,limit:()=>query,is:()=>query,
    // Leitura em lista: as notas de consumo de produção vivas da reserva (só quando há consumo importado).
    then:(resolve:(result:{data:unknown;error:unknown})=>unknown)=>{
      // listInvoices lê a linha da nota (a mesma do maybeSingle) em lista.
      if(table==="reservation_invoices")return Promise.resolve({data:state.row?[structuredClone(state.row)]:[],error:null}).then(resolve);
      // Cortesia 100% ativa (11-gestao-cortesia-hospedagem.sql); "error" = a leitura falhou.
      if(table==="reservation_invoice_waivers")return Promise.resolve(state.waived==="error"?{data:null,error:{message:"synthetic"}}:{data:state.waived?[{id:"waiver-synthetic"}]:[],error:null}).then(resolve);
      if(table!=="nfce_documents")return Promise.resolve({data:[],error:null}).then(resolve);
      state.nfceReads+=1;
      return Promise.resolve(state.nfceError?{data:null,error:{message:"synthetic"}}:{data:state.liveNfce.map(account_id=>({account_id})),error:null}).then(resolve);
    },
    update:(value:Record<string,unknown>)=>{patch=value;return query;},insert:(value:Record<string,unknown>)=>{patch=value;insert=true;return query;},
    maybeSingle:async()=>({data:state.row?structuredClone(state.row):null,error:null}),single:async()=>{
      if(table==="properties")return {data:{id:"property-synthetic"},error:null};
      if(insert){if(state.row)return {data:null,error:true};state.row={id:"11111111-1111-4111-8111-111111111111",dps_number:2,scope:"total",...patch};return {data:structuredClone(state.row),error:null};}
      if(patch){if(!state.row||[...filters].some(([k,v])=>state.row![k]!==v))return {data:null,error:true};
        // Como o gatilho do banco (04): depois de enviada, o scope não muda; ao reabrir nota cancelada vale o scope gravado.
        if(["submitting","unknown","issued"].includes(String(state.row.status))&&patch.scope!==undefined&&patch.scope!==state.row.scope)return {data:null,error:true};
        const newDps=state.row.status==="cancelled"&&patch.status==="draft"?{dps_number:Number(state.row.dps_number)+1}:{};state.row={...state.row,...patch,...newDps};return {data:structuredClone(state.row),error:null};}
      return {data:state.row?structuredClone(state.row):null,error:null};
    }};return query;
}})}));
import {InvoiceAmountChangedError,InvoiceCancellationRejectedError,authorizeInvoice,cancelInvoice,checkInvoice,getInvoiceEditor,getInvoiceXmlSource,invoiceSource,listInvoices,prepareInvoice,sealFiscalPayload} from "./invoice.server";
const recipient={document:"",name:"",email:""};
/** Nota de consumo ligada em produção. Não muda a nota de hospedagem: o consumo fica fora dela de qualquer jeito. */
const nfceInProduction=()=>{vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED","true");vi.stubEnv("FISCAL_NFCE_ENVIRONMENT","production");};
beforeEach(()=>{
  bills.facts=new Map();bills.asked=[];vi.stubEnv("FISCAL_NFCE_START_DATE","");
  state.liveNfce=[];state.nfceError=false;state.nfceReads=0;state.status="booked";state.waived=false;
  vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED","");vi.stubEnv("FISCAL_NFCE_ENVIRONMENT","");
  state.row=null;state.sourceUnavailable=false;state.checkout="2026-09-29";state.total=11000;state.guest="Hóspede Sintético";state.clientName=null;state.channel="Booking.com";state.charges=[manualConsumption];
  state.cancel.mockReset().mockReturnValue({xml:"verified-cancellation",event:101101});
  state.signCancel.mockReset().mockReturnValue("signed-cancellation");state.registered.mockReset().mockReturnValue({xml:"registered-cancellation",event:101101});
  state.post.mockReset();state.sign.mockReset().mockReturnValue("signed-synthetic");state.verify.mockReset().mockReturnValue({xml:"verified",number:"999",key:"1".repeat(50)});
  for(const [key,value]of Object.entries({SUPABASE_URL:"https://example.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"synthetic",FISCAL_ISSUANCE_KEY_BASE64:Buffer.alloc(32,1).toString("base64"),FISCAL_NFSE_PFX_BASE64:"synthetic",FISCAL_NFSE_PFX_PASSPHRASE:"synthetic",FISCAL_NFSE_ISSUANCE_ENABLED:"true"}))vi.stubEnv(key,value);
});
afterEach(()=>vi.unstubAllEnvs());
describe("explicit reservation issuance workflow",()=>{
  it("uses the loaded Stays client consistently with the reservation header",async()=>{
    state.clientName="Titular Sintético";
    const current=await invoiceSource("QA");
    expect(current.description).toContain("Hóspede: Titular Sintético;");
    expect(state.post).not.toHaveBeenCalled();
  });
  it.each(["guest","channel"] as const)("requires a new preparation if %s changes, before signing",async(field)=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state[field]="Synthetic changed";
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("cortesia 100% marcada: não prepara nem assina/envia; sem conseguir ler a marcação, segue como antes",async()=>{
    state.waived=true;
    await expect(prepareInvoice("QA",recipient,0,"synthetic-actor")).rejects.toThrow("INVOICE_WAIVED");
    expect(state.row).toBeNull();
    state.waived=false;await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // marcada depois da preparação: a emissão é recusada antes de assinar
    state.waived=true;
    await expect(authorizeInvoice("QA",1,"synthetic-actor",11000)).rejects.toThrow("INVOICE_WAIVED");
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();expect(state.row?.status).toBe("draft");
    state.waived="error";state.row=null;
    await prepareInvoice("QA",recipient,0,"synthetic-actor");expect((state.row as Record<string,unknown>|null)?.status).toBe("draft");
  });
  it("sem valor de hospedagem: a recusa traz o valor calculado e a reserva",async()=>{
    state.total=0;state.charges=[];
    await expect(invoiceSource("QA")).rejects.toMatchObject({message:"INVOICE_NO_AMOUNT",amountCents:0,reservationExternalId:"synthetic"});
  });
  it("prepares exact gross plus extras, never the consumption, without sending, independent of OTA commission",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // 11000 de hospedagem e extras; os 2000 de consumo lançado à mão ficam fora (saem em nota de consumo).
    expect(state.row?.amount_cents).toBe(11000);expect(state.row?.status).toBe("draft");expect(state.row?.scope).toBe("lodging_only");
    expect(state.post).not.toHaveBeenCalled();expect(state.sign).not.toHaveBeenCalled();
  });
  it("rejects changed totals and future checkout on the server before signing or POST",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");state.total=12000;
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    state.row=null;state.checkout="2099-01-01";await prepareInvoice("QA",recipient,0,"synthetic-actor");
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("CHECKOUT_REQUIRED");
    expect(state.post).not.toHaveBeenCalled();expect(state.sign).not.toHaveBeenCalled();
  });
  it("records unknown after a lost response and permits only GET readback, never an automatic resend",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockRejectedValueOnce(new Error("timeout"));
    await authorizeInvoice("QA",1,"synthetic-actor");expect(state.row?.status).toBe("unknown");
    expect(state.sign).toHaveBeenCalledWith(expect.objectContaining({description:expect.stringContaining("Hóspede: Hóspede Sintético; Check-in: 27/09/2026; Check-out: 29/09/2026; Canal da reserva: Booking.com.")}));
    state.post.mockResolvedValue({status:404,data:{}});
    await expect(checkInvoice("QA","synthetic-actor")).rejects.toThrow("READBACK_PENDING");
    await expect(authorizeInvoice("QA",3,"synthetic-actor")).rejects.toThrow("INVOICE_CHANGED");
    expect(state.post.mock.calls.filter(c=>c[0]==="/nfse")).toHaveLength(1);
  });
  it("allows only one concurrent caller to send, and requires verified readback to mark issued",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}})
      .mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await Promise.allSettled([authorizeInvoice("QA",1,"synthetic-actor"),authorizeInvoice("QA",1,"synthetic-actor")]);
    expect(state.post.mock.calls.filter(c=>c[0]==="/nfse")).toHaveLength(1);
    expect(state.row?.status).toBe("issued");expect(state.verify).toHaveBeenCalledOnce();
    await expect(prepareInvoice("QA",recipient,3,"synthetic-actor")).rejects.toThrow("INVOICE_LOCKED");
  });
  it("nota da mesma estadia já emitida no portal fora do sistema: nada é assinado nem enviado",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    portal.duplicate={number:"277"};
    try {
      await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("PORTAL_NOTE_EXISTS");
    } finally { portal.duplicate=null; }
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();expect(state.row?.status).toBe("draft");
  });
  it("requires an explicit preparation and new approval after a definitive rejection",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:400,data:{erros:[{codigo:"SYNTHETIC"}]}}).mockResolvedValueOnce({status:404,data:{}});
    await authorizeInvoice("QA",1,"synthetic-actor");expect(state.row?.status).toBe("rejected");
    await expect(authorizeInvoice("QA",3,"synthetic-actor")).rejects.toThrow("INVOICE_CHANGED");
  });
  async function issued(){
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor");state.post.mockReset();
  }
  it("returns explicit no-cancellation feedback without rewriting an issued record, even if Stays is unavailable",async()=>{
    await issued();const before=structuredClone(state.row);state.sourceUnavailable=true;
    state.post.mockResolvedValue({status:404,data:{}});
    expect(await checkInvoice("QA","synthetic-actor",String(state.row!.id))).toMatchObject({status:"no_cancellation"});
    expect(state.row).toEqual(before);expect(state.post.mock.calls[0]).toHaveLength(1);
  });
  it("confirms cancellation and allows a fresh draft with another DPS, but never automatically reissues",async()=>{
    await issued();const oldDps=state.row!.dps_number;state.post.mockResolvedValue({status:200,data:{}});
    expect(await checkInvoice("QA","synthetic-actor",String(state.row!.id))).toMatchObject({status:"cancelled"});
    expect(state.row!.status).toBe("cancelled");state.post.mockClear();state.sign.mockClear();
    const revision=Number(state.row!.revision);
    await prepareInvoice("QA",recipient,revision,"synthetic-actor");
    expect(state.row).toMatchObject({status:"draft",number:null,scope:"lodging_only"});expect(state.row!.dps_number).not.toBe(oldDps);
    expect(state.post).not.toHaveBeenCalled();expect(state.sign).not.toHaveBeenCalled();
    await expect(prepareInvoice("QA",recipient,revision,"synthetic-actor")).rejects.toThrow("INVOICE_LOCKED");
  });
  it("does not unlock reissuance after a failed or mismatched cancellation response",async()=>{
    await issued();state.post.mockResolvedValue({status:503,data:{}});
    await expect(checkInvoice("QA","synthetic-actor",String(state.row!.id))).rejects.toThrow("READBACK_UNAVAILABLE");
    state.post.mockResolvedValue({status:200,data:{}});state.cancel.mockImplementation(()=>{throw new Error("CANCELLATION_INVALID");});
    await expect(checkInvoice("QA","synthetic-actor",String(state.row!.id))).rejects.toThrow("CANCELLATION_INVALID");
    expect(state.row!.status).toBe("issued");expect(state.post.mock.calls.every(c=>c.length===1)).toBe(true);
  });
});
describe("cancelamento da NFS-e pelo sistema (evento 101101)",()=>{
  async function issued(){
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor");state.post.mockReset();state.sign.mockReset();
  }
  const reason={code:"1",text:"Nota emitida com o valor errado"};
  it("consulta antes, assina o pedido, envia uma vez e grava o evento devolvido pelo portal",async()=>{
    await issued();const id=String(state.row!.id);const revision=Number(state.row!.revision);
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{tipoAmbiente:1,eventoXmlGZipB64:"synthetic"}});
    expect(await cancelInvoice("QA",revision,"synthetic-actor",reason,id)).toMatchObject({status:"cancelled"});
    expect(state.post.mock.calls.map(c=>c[0])).toEqual([`/nfse/${"1".repeat(50)}/eventos/101101/1`,`/nfse/${"1".repeat(50)}/eventos`]);
    expect(state.post.mock.calls[1][1]).toBe("signed-cancellation");
    expect(state.signCancel).toHaveBeenCalledWith({key:"1".repeat(50),code:"1",reason:"Nota emitida com o valor errado"});
    expect(state.row).toMatchObject({status:"cancelled",number:"999"});
    // O evento fica guardado na nota: o XML do cancelamento sai dela.
    expect(await getInvoiceXmlSource(id,"cancellation")).toMatchObject({xml:"registered-cancellation"});
  });
  it("cancelamento que já existe no portal só é gravado: nada é enviado",async()=>{
    await issued();state.post.mockResolvedValueOnce({status:200,data:{}});
    expect(await cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id))).toMatchObject({status:"cancelled"});
    expect(state.post).toHaveBeenCalledTimes(1);expect(state.signCancel).not.toHaveBeenCalled();expect(state.row!.status).toBe("cancelled");
  });
  it("recusa do portal (prazo da prefeitura) não mexe na nota e traz os códigos",async()=>{
    await issued();const before=structuredClone(state.row);
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:400,data:{erro:[{codigo:"E0822",descricao:"Fora do prazo"}]}}).mockResolvedValueOnce({status:404,data:{}});
    const error=await cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id)).catch(e=>e);
    expect(error).toBeInstanceOf(InvoiceCancellationRejectedError);expect(error.errors).toEqual([{code:"E0822",description:"Fora do prazo"}]);
    expect(state.row).toEqual(before);expect(state.post).toHaveBeenCalledTimes(3);
  });
  it("resposta perdida: confere no portal e nunca reenvia",async()=>{
    await issued();
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockRejectedValueOnce(new Error("FISCAL_TRANSPORT_FAILED")).mockResolvedValueOnce({status:200,data:{}});
    expect(await cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id))).toMatchObject({status:"cancelled"});
    expect(state.signCancel).toHaveBeenCalledTimes(1);expect(state.post.mock.calls.filter(c=>c.length===2)).toHaveLength(1);
    await issuedAgain();
    async function issuedAgain(){ /* a nota cancelada não é cancelada de novo */
      state.post.mockReset();
      expect(await cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id))).toMatchObject({status:"cancelled"});
      expect(state.post).not.toHaveBeenCalled();
    }
  });
  it("sem confirmação do portal, a nota continua emitida e a resposta manda conferir",async()=>{
    await issued();
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockRejectedValueOnce(new Error("FISCAL_TRANSPORT_FAILED")).mockResolvedValueOnce({status:404,data:{}});
    await expect(cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id))).rejects.toThrow("CANCELLATION_UNCONFIRMED");
    expect(state.row!.status).toBe("issued");
    state.post.mockReset().mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:502,data:{}}).mockResolvedValueOnce({status:404,data:{}});
    await expect(cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id))).rejects.toThrow("CANCELLATION_UNCONFIRMED");
    expect(state.row!.status).toBe("issued");
  });
  it("evento devolvido que não confere: vale só o que a consulta mostrar",async()=>{
    await issued();state.registered.mockImplementation(()=>{throw new Error("CANCELLATION_INVALID");});
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{eventoXmlGZipB64:"x"}}).mockResolvedValueOnce({status:200,data:{}});
    expect(await cancelInvoice("QA",Number(state.row!.revision),"synthetic-actor",reason,String(state.row!.id))).toMatchObject({status:"cancelled"});
    expect(await getInvoiceXmlSource(String(state.row!.id),"cancellation")).toMatchObject({xml:"verified-cancellation"});
  });
  it("nada é enviado com versão velha, nota não emitida, motivo inválido ou emissão desligada",async()=>{
    await issued();const id=String(state.row!.id);const revision=Number(state.row!.revision);
    await expect(cancelInvoice("QA",revision-1,"synthetic-actor",reason,id)).rejects.toThrow("INVOICE_CHANGED");
    await expect(cancelInvoice("QA",revision,"synthetic-actor",{code:"3",text:reason.text},id)).rejects.toThrow("CANCEL_REASON_INVALID");
    await expect(cancelInvoice("QA",revision,"synthetic-actor",{code:"1",text:"curto"},id)).rejects.toThrow("CANCEL_REASON_INVALID");
    vi.stubEnv("FISCAL_NFSE_ISSUANCE_ENABLED","");
    await expect(cancelInvoice("QA",revision,"synthetic-actor",reason,id)).rejects.toThrow("CERTIFICATE_MISSING");
    expect(state.post).not.toHaveBeenCalled();expect(state.signCancel).not.toHaveBeenCalled();
    vi.stubEnv("FISCAL_NFSE_ISSUANCE_ENABLED","true");state.row={...state.row!,status:"draft"};
    await expect(cancelInvoice("QA",revision,"synthetic-actor",reason,id)).rejects.toThrow("INVOICE_CHANGED");
    expect(state.post).not.toHaveBeenCalled();
  });
});
describe("valor que a pessoa confirmou (expectedAmountCents)",()=>{
  it("preparar com valor diferente do de agora não grava nada e devolve o valor novo",async()=>{
    // A pessoa viu 11000 na confirmação; antes do clique entrou mais um extra na reserva.
    state.total=11800;
    const failure=await prepareInvoice("QA",recipient,0,"synthetic-actor",11000).catch(error=>error);
    expect(failure).toBeInstanceOf(InvoiceAmountChangedError);
    expect(failure).toMatchObject({message:"AMOUNT_CHANGED",amountCents:11800});
    expect(state.row).toBeNull();
    // Confirmando o valor novo, a preparação segue.
    await prepareInvoice("QA",recipient,0,"synthetic-actor",11800);
    expect(state.row).toMatchObject({status:"draft",amount_cents:11800,revision:1});
  });
  it("emitir com valor diferente do confirmado não assina nem envia (o caso do painel: preparar e emitir em seguida)",async()=>{
    // Sem o valor na preparação (tela antiga), o rascunho é gravado com o valor de agora (11800)...
    state.total=11800;
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    expect(state.row?.amount_cents).toBe(11800);
    // ...mas a pessoa tinha confirmado 11000: a emissão é recusada com o valor novo.
    const failure=await authorizeInvoice("QA",1,"synthetic-actor",11000).catch(error=>error);
    expect(failure).toBeInstanceOf(InvoiceAmountChangedError);
    expect(failure.amountCents).toBe(11800);
    expect(state.row).toMatchObject({status:"draft",revision:1});
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("valor mudou entre a preparação e a emissão: recusa pelo valor antes de qualquer outra coisa",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor",11000);
    state.total=11800;
    await expect(authorizeInvoice("QA",1,"synthetic-actor",11000)).rejects.toMatchObject({message:"AMOUNT_CHANGED",amountCents:11800});
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("com o valor confirmado igual ao de agora, emite normalmente",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor",11000);
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor",11000);
    expect(state.row).toMatchObject({status:"issued",amount_cents:11000});
    expect(state.sign).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({amountCents:11000}));
  });
});
describe("R1: o consumo nunca entra na nota de hospedagem nova (regra única)",()=>{
  const ACCOUNT="33333333-3333-4333-8333-333333333333";
  const linked={...importedConsumption,sourceKey:`consumption-account:${ACCOUNT}`,sourceAmountCents:3500};
  const adjusted={...linked,amountCents:3000,localItems:[{id:"item-synthetic",category:"minibar",description:"Item sintético",quantity:1,totalCents:3000}]};
  const environments:[string,()=>void][]=[
    ["desligada",()=>{}],
    ["em teste",()=>{vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED","true");vi.stubEnv("FISCAL_NFCE_ENVIRONMENT","homologation");}],
    ["em produção",nfceInProduction]];
  it.each(environments)("nota de consumo %s: a nota é só diárias + extras, de qualquer consumo que a reserva tenha",async(_name,setup)=>{
    setup();
    // consumo do aplicativo, lançado à mão, ajustado à mão: nenhum entra no valor nem no texto
    for(const charges of [[manualConsumption,linked],[manualConsumption,adjusted],[linked],[manualConsumption],[]]){
      state.charges=charges;
      const consumption=charges.reduce((sum,charge)=>sum+Number(charge.amountCents),0);
      const current=await invoiceSource("QA");
      expect(current).toMatchObject({scope:"lodging_only",amountCents:11000,importedConsumptionCents:consumption,includesConsumption:false});
      expect(current.description).toContain("incluindo extras da estadia.");
      expect(current.description.toLowerCase()).not.toContain("consumo");
      // O total da estadia continua inteiro para as telas; só a nota de hospedagem é que não leva o consumo.
      expect(current.financial.summary.totalCents).toBe(11000+consumption);
    }
  });
  it("prepara e emite sempre 'lodging_only', sem consumo no valor nem no texto, mesmo com a nota de consumo desligada",async()=>{
    state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    expect(state.row).toMatchObject({status:"draft",amount_cents:11000,scope:"lodging_only"});
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor");
    expect(state.row).toMatchObject({status:"issued",amount_cents:11000,scope:"lodging_only"});
    const signed=state.sign.mock.calls[0][0] as {amountCents:number;description:string};
    expect(signed.amountCents).toBe(11000);
    expect(signed.description).toContain("incluindo extras da estadia.");
    expect(signed.description.toLowerCase()).not.toContain("consumo");
  });
  it("conta paga antes da data de início, ou sem forma de pagamento, também fica fora: não existe mais consumo na hospedagem",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    const account=ACCOUNT.toLowerCase();
    vi.stubEnv("FISCAL_NFCE_START_DATE","2026-12-01");
    for(const facts of [{paid:true,paidAt:"2026-09-10T15:00:00Z",paymentRecognized:true},{paid:true,paidAt:"2026-12-02T15:00:00Z",paymentRecognized:false},{paid:true,paidAt:null,paymentRecognized:false}]){
      bills.facts=new Map([[account,facts]]);
      expect(await invoiceSource("QA")).toMatchObject({scope:"lodging_only",amountCents:11000,importedConsumptionCents:5500,includesConsumption:false});
    }
    // O pagamento não decide mais o valor: sem conseguir ler, a nota é preparada do mesmo jeito.
    bills.facts=null;
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    expect(state.row).toMatchObject({status:"draft",amount_cents:11000,scope:"lodging_only"});
  });
  it("consumo que muda depois da preparação não mexe no rascunho: ele não faz parte desta nota",async()=>{
    nfceInProduction();state.charges=[manualConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    const prepared=structuredClone(state.row);
    for(const charges of [[{...manualConsumption,amountCents:2600,revision:2}],[manualConsumption,linked],[manualConsumption,{...adjusted,amountCents:2500,revision:2}],[]]){
      state.charges=charges;
      expect((await invoiceSource("QA")).hash).toBe(prepared!.snapshot_hash);
    }
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor");
    expect(state.row).toMatchObject({status:"issued",amount_cents:11000,scope:"lodging_only"});
  });
  it("rascunho antigo com consumo dentro (de scope 'total' ou só de hospedagem) nunca é enviado: pede nova preparação",async()=>{
    state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    for(const old of [{amount_cents:16500,scope:"total"},{amount_cents:13000,scope:"lodging_only"}]){
      // Rascunho gravado antes da regra nova: com o consumo dentro do valor.
      state.row={...state.row!,...old,status:"draft",revision:1};
      await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
      await expect(authorizeInvoice("QA",1,"synthetic-actor",old.amount_cents)).rejects.toMatchObject({message:"AMOUNT_CHANGED",amountCents:11000});
      expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
    }
    // Preparar de novo corrige valor e scope na mesma linha.
    await prepareInvoice("QA",recipient,1,"synthetic-actor");
    expect(state.row).toMatchObject({status:"draft",amount_cents:11000,scope:"lodging_only",revision:2});
  });
  it("R1 histórico: nota antiga 'total' já emitida não muda, e o valor esperado dela continua sendo o total com o consumo",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.row={...state.row!,status:"issued",revision:3,amount_cents:16500,scope:"total",number:"999"};
    const before=structuredClone(state.row);
    const editor=await getInvoiceEditor("QA");
    expect(editor.invoice).toMatchObject({status:"issued",scope:"total",amount_cents:16500});
    // A nota emitida levou os 5500 de consumo: nada a conferir. Uma nota nova (se esta for cancelada) seria só de hospedagem.
    expect(editor.expectedCents).toBe(16500);
    expect(editor.current).toMatchObject({scope:"lodging_only",amountCents:11000});
    // Entrou um extra de 200 depois: a nota emitida ficou menor que o que a reserva cobra.
    state.total=11200;
    expect((await getInvoiceEditor("QA")).expectedCents).toBe(16700);
    state.total=11000;
    // Uma conta ganhou nota de consumo de verdade: ela sai do valor esperado da nota antiga.
    state.liveNfce=[ACCOUNT];
    expect((await getInvoiceEditor("QA")).expectedCents).toBe(13000);
    // Nada regrava a nota emitida.
    await expect(prepareInvoice("QA",recipient,3,"synthetic-actor")).rejects.toThrow("INVOICE_LOCKED");
    await expect(authorizeInvoice("QA",3,"synthetic-actor")).rejects.toThrow("INVOICE_CHANGED");
    expect(state.row).toEqual(before);
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("R1 histórico: nota só de hospedagem antiga, que saiu com o consumo lançado à mão dentro, não vira 'diferença'",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // Emitida pela regra antiga: 11000 + 2000 lançados à mão.
    state.row={...state.row!,status:"issued",revision:3,amount_cents:13000,scope:"lodging_only",number:"998"};
    expect((await getInvoiceEditor("QA")).expectedCents).toBe(13000);
    // Nota só de hospedagem NOVA (11000): o esperado é só diárias + extras.
    state.row={...state.row!,amount_cents:11000};
    expect((await getInvoiceEditor("QA")).expectedCents).toBe(11000);
    // Cancelada, a nota antiga não segura mais nada: a próxima é só de hospedagem.
    state.row={...state.row!,status:"cancelled",amount_cents:13000};
    expect((await getInvoiceEditor("QA")).expectedCents).toBe(11000);
  });
  it("nota antiga se reconhece pelo texto e pela data gravados nela, nunca pelo valor de hoje nem pela última gravação da linha",async()=>{
    nfceInProduction();
    const MANUAL="55555555-5555-4555-8555-555555555555";
    state.charges=[{...manualConsumption,id:MANUAL}];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // A nota guardada: texto do serviço e o XML da nota autorizada, com a data da emissão (dhProc).
    const stored=(description:string,dhProc:string)=>sealFiscalPayload({recipient,description,competence:"2026-09-29",
      note:{xml:`<NFSe><dhProc>${dhProc}</dhProc></NFSe>`,number:"998",key:"1".repeat(50)}},"property-synthetic:synthetic");
    const NEW_TEXT="Serviços de hospedagem da reserva QA, incluindo extras da estadia. Hóspede: Teste";
    const OLD_TEXT="Serviços de hospedagem da reserva QA, incluindo extras e consumo da estadia. Hóspede: Teste";
    // Nota NOVA de 13000 (diárias + extras daquele dia), com a linha gravada há tempos: hoje diárias + extras valem 11000
    // (entrou um desconto). O consumo lançado à mão de 2000 NÃO está nela, e a diferença aparece.
    state.row={...state.row!,status:"issued",revision:3,amount_cents:13000,scope:"lodging_only",number:"998",updated_at:"2026-11-10T12:00:00Z",
      sealed_payload:stored(NEW_TEXT,"2026-11-30T10:00:00-03:00")};
    let editor=await getInvoiceEditor("QA");
    expect(editor.invoice).toMatchObject({textMentionsConsumption:false,sentAt:"2026-11-30T10:00:00-03:00"});
    expect(editor.oldLodgingNote).toEqual({kind:"none"});
    expect(editor.expectedCents).toBe(11000);
    // A lista das notas (selos) lê o mesmo, sem levar o conteúdo guardado para fora.
    const listed=(await listInvoices(["synthetic"])).invoices.get("synthetic")!;
    expect(listed).toMatchObject({textMentionsConsumption:false,sentAt:"2026-11-30T10:00:00-03:00"});
    expect(listed).not.toHaveProperty("sealed_payload");
    // Nota ANTIGA (texto com consumo) de 13000: a sobra de 2000 fecha com o consumo lançado à mão, que está nela.
    state.row={...state.row!,sealed_payload:stored(OLD_TEXT,"2026-11-29T18:00:00-03:00")};
    editor=await getInvoiceEditor("QA");
    expect(editor.oldLodgingNote).toEqual({kind:"covers",keys:[MANUAL]});
    expect(editor.expectedCents).toBe(13000);
    // Depois entrou um extra de 500: a sobra não fecha mais. Na dúvida, conferir (nunca liberar).
    state.total=11500;
    expect((await getInvoiceEditor("QA")).oldLodgingNote).toEqual({kind:"check"});
    // Texto sem consumo, mas enviada na versão de 29/11 às 17:40 (que punha consumo à mão dentro com esse texto): pode ser antiga.
    state.total=11000;
    state.row={...state.row!,sealed_payload:stored(NEW_TEXT,"2026-11-29T18:00:00-03:00")};
    expect((await getInvoiceEditor("QA")).oldLodgingNote).toEqual({kind:"covers",keys:[MANUAL]});
  });
  it("as notas de consumo vivas são lidas pela chave de cada consumo (conta do aplicativo ou cobrança lançada à mão)",async()=>{
    state.charges=[{...manualConsumption,id:"44444444-4444-4444-8444-444444444444"},linked];state.liveNfce=[ACCOUNT];
    const current=await invoiceSource("QA");
    expect(current.liveNfceAccountIds).toEqual(new Set([ACCOUNT]));
    expect(current).toMatchObject({scope:"lodging_only",amountCents:11000});
    // Sem consumo nenhum, nada é lido das notas de consumo.
    state.nfceReads=0;state.charges=[];
    await invoiceSource("QA");
    expect(state.nfceReads).toBe(0);
  });
  it("sem conseguir ler as notas de consumo, a nota de hospedagem não é preparada",async()=>{
    state.charges=[manualConsumption,linked];state.nfceError=true;
    await expect(prepareInvoice("QA",recipient,0,"synthetic-actor")).rejects.toThrow("FISCAL_UNAVAILABLE");
    expect(state.row).toBeNull();
  });
  it("reserva cancelada não tem nota a emitir: erro próprio, diferente de 'não deu para conferir'",async()=>{
    state.status="canceled";
    await expect(invoiceSource("QA")).rejects.toThrow("INVOICE_NOT_APPLICABLE");
    state.status="booked";state.sourceUnavailable=true;
    await expect(invoiceSource("QA")).rejects.toThrow("SOURCE_UNAVAILABLE");
  });
});
describe("XML da nota de hospedagem autorizada",()=>{
  const id="11111111-1111-4111-8111-111111111111";
  async function issuedNote(){
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor");state.post.mockReset();
  }
  it("devolve o XML guardado da nota emitida, conferido, sem consultar o portal",async()=>{
    await issuedNote();
    expect(await getInvoiceXmlSource(id)).toEqual({xml:"verified",number:"999",key:"1".repeat(50),filename:`nfse-${"1".repeat(50)}.xml`});
    expect(state.verify).toHaveBeenCalledTimes(2);expect(state.post).not.toHaveBeenCalled();
    // Nota emitida não tem XML de cancelamento.
    expect(await getInvoiceXmlSource(id,"cancellation")).toBeNull();
  });
  it("nota cancelada: baixa a nota e o evento de cancelamento",async()=>{
    await issuedNote();state.post.mockResolvedValue({status:200,data:{}});
    await checkInvoice("QA","synthetic-actor",id);
    expect(state.row!.status).toBe("cancelled");
    expect(await getInvoiceXmlSource(id)).toMatchObject({xml:"verified",number:"999"});
    expect(await getInvoiceXmlSource(id,"cancellation")).toEqual({xml:"verified-cancellation",number:"999",key:"1".repeat(50),filename:`nfse-${"1".repeat(50)}-cancelamento.xml`});
  });
  it("sem emissão confirmada não há XML; id fora do formato nem chega ao banco",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    expect(await getInvoiceXmlSource(id)).toBeNull();
    expect(await getInvoiceXmlSource("not-an-id")).toBeNull();
    state.row=null;expect(await getInvoiceXmlSource(id)).toBeNull();
  });
});
describe("nota de hospedagem já emitida não é regravada",()=>{
  beforeEach(nfceInProduction);
  it("leaves an already issued note exactly as it was, whatever its scope",async()=>{
    state.charges=[manualConsumption,importedConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // Nota antiga, emitida quando o consumo ainda entrava: 16500 com scope "total".
    state.row={...state.row!,status:"issued",revision:3,amount_cents:16500,scope:"total",number:"999"};
    const before=structuredClone(state.row);
    await expect(prepareInvoice("QA",recipient,3,"synthetic-actor")).rejects.toThrow("INVOICE_LOCKED");
    await expect(authorizeInvoice("QA",3,"synthetic-actor")).rejects.toThrow("INVOICE_CHANGED");
    state.charges=[manualConsumption];
    await expect(prepareInvoice("QA",recipient,3,"synthetic-actor")).rejects.toThrow("INVOICE_LOCKED");
    expect(state.row).toEqual(before);
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
});
