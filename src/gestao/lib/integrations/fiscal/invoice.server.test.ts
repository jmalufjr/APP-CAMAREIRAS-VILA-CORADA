import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
vi.mock("server-only",()=>({}));
const state=vi.hoisted(()=>({row:null as Record<string,unknown>|null,checkout:"2026-09-29",guest:"Hóspede Sintético",clientName:null as string|null,channel:"Booking.com",total:11000,post:vi.fn(),sign:vi.fn(),verify:vi.fn(),cancel:vi.fn(),sourceUnavailable:false,
  charges:[] as Record<string,unknown>[],liveNfce:[] as string[],nfceError:false,nfceReads:0,status:"booked"}));
const manualConsumption={id:"consumption-synthetic",kind:"consumption",status:"active",amountCents:2000,distributedCents:0,revision:1};
const importedConsumption={id:"imported-synthetic",kind:"consumption",source:"consumption_api",status:"active",amountCents:3500,distributedCents:0,revision:1};
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server",()=>({getStaysHospitalitySnapshot:async()=>({state:state.sourceUnavailable?"unavailable":"connected",complete:true,reservations:[{
  externalId:"synthetic",reference:"QA",checkInDate:"2026-09-27",checkOutDate:state.checkout,checkOutTime:"12:00",grossCents:state.total,
  hostingCents:10000,extrasCents:1000,currency:"BRL",status:state.status,originName:state.channel,primaryGuestName:state.guest,client:state.clientName?{name:state.clientName}:null}]}),getStaysReservationDetail:async(_r:unknown,_e:unknown,fallback:unknown)=>({state:"connected",detail:fallback})}));
// Pagamento das contas de consumo (lido do aplicativo): data e forma decidem em qual nota a conta sai.
const bills=vi.hoisted(()=>({facts:new Map<string,{paid:boolean;paidAt:string|null;paymentRecognized:boolean}>() as Map<string,{paid:boolean;paidAt:string|null;paymentRecognized:boolean}>|null,startDate:null as string|null,asked:[] as string[][]}));
vi.mock("./consumption-bill-facts.server",()=>({readConsumptionBillFacts:async(ids:string[])=>{bills.asked.push([...ids]);return bills.facts;},
  lodgingAmountFacts:(billFacts:unknown)=>({nfceStartDate:bills.startDate,billFacts})}));
vi.mock("@/gestao/lib/finance/reservation-pricing.server",()=>({listPriceBooks:async()=>({state:"connected",books:new Map()})}));
vi.mock("@/gestao/lib/finance/receipt-distributions.server",()=>({listStayCharges:async()=>({state:"connected",charges:structuredClone(state.charges)})}));
vi.mock("./invoice-transport.server",()=>({dpsId:(n:number)=>`DPS${n}`,fiscalRequest:(...args:unknown[])=>state.post(...args),signDps:(...args:unknown[])=>state.sign(...args),verifyIssuedXml:(...args:unknown[])=>state.verify(...args),verifyCancellation:(...args:unknown[])=>state.cancel(...args)}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({from:(table:string)=>{
  let patch:Record<string,unknown>|null=null;let insert=false;const filters=new Map<string,unknown>();
  const query={select:()=>query,eq:(key:string,value:unknown)=>{filters.set(key,value);return query;},in:()=>query,order:()=>query,limit:()=>query,
    // Leitura em lista: as notas de consumo de produção vivas da reserva (só quando há consumo importado).
    then:(resolve:(result:{data:unknown;error:unknown})=>unknown)=>{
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
import {InvoiceAmountChangedError,authorizeInvoice,checkInvoice,getInvoiceEditor,getInvoiceXmlSource,invoiceSource,prepareInvoice} from "./invoice.server";
const recipient={document:"",name:"",email:""};
/** Nota de consumo ligada em produção: é o que tira o consumo importado da nota de hospedagem. */
const nfceInProduction=()=>{vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED","true");vi.stubEnv("FISCAL_NFCE_ENVIRONMENT","production");};
beforeEach(()=>{
  bills.facts=new Map();bills.startDate=null;bills.asked=[];
  state.liveNfce=[];state.nfceError=false;state.nfceReads=0;state.status="booked";
  vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED","");vi.stubEnv("FISCAL_NFCE_ENVIRONMENT","");
  state.row=null;state.sourceUnavailable=false;state.checkout="2026-09-29";state.total=11000;state.guest="Hóspede Sintético";state.clientName=null;state.channel="Booking.com";state.charges=[manualConsumption];
  state.cancel.mockReset().mockReturnValue({xml:"verified-cancellation",event:101101});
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
  it("prepares exact gross plus extras plus consumption without sending, independent of OTA commission",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    expect(state.row?.amount_cents).toBe(13000);expect(state.row?.status).toBe("draft");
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
    expect(state.row).toMatchObject({status:"draft",number:null,scope:"total"});expect(state.row!.dps_number).not.toBe(oldDps);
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
describe("valor que a pessoa confirmou (expectedAmountCents)",()=>{
  it("preparar com valor diferente do de agora não grava nada e devolve o valor novo",async()=>{
    // A pessoa viu 13000 na confirmação; antes do clique entrou mais consumo lançado à mão.
    state.charges=[{...manualConsumption,amountCents:2800,revision:2}];
    const failure=await prepareInvoice("QA",recipient,0,"synthetic-actor",13000).catch(error=>error);
    expect(failure).toBeInstanceOf(InvoiceAmountChangedError);
    expect(failure).toMatchObject({message:"AMOUNT_CHANGED",amountCents:13800});
    expect(state.row).toBeNull();
    // Confirmando o valor novo, a preparação segue.
    await prepareInvoice("QA",recipient,0,"synthetic-actor",13800);
    expect(state.row).toMatchObject({status:"draft",amount_cents:13800,revision:1});
  });
  it("emitir com valor diferente do confirmado não assina nem envia (o caso do painel: preparar e emitir em seguida)",async()=>{
    // Sem o valor na preparação (tela antiga), o rascunho é gravado com o valor de agora (13800)...
    state.charges=[{...manualConsumption,amountCents:2800,revision:2}];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    expect(state.row?.amount_cents).toBe(13800);
    // ...mas a pessoa tinha confirmado 13000: a emissão é recusada com o valor novo.
    const failure=await authorizeInvoice("QA",1,"synthetic-actor",13000).catch(error=>error);
    expect(failure).toBeInstanceOf(InvoiceAmountChangedError);
    expect(failure.amountCents).toBe(13800);
    expect(state.row).toMatchObject({status:"draft",revision:1});
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("valor mudou entre a preparação e a emissão: recusa pelo valor antes de qualquer outra coisa",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor",13000);
    state.charges=[{...manualConsumption,amountCents:2800,revision:2}];
    await expect(authorizeInvoice("QA",1,"synthetic-actor",13000)).rejects.toMatchObject({message:"AMOUNT_CHANGED",amountCents:13800});
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("com o valor confirmado igual ao de agora, emite normalmente",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor",13000);
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor",13000);
    expect(state.row).toMatchObject({status:"issued",amount_cents:13000});
    expect(state.sign).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({amountCents:13000}));
  });
});
describe("em qual nota o consumo sai (regra única), na nota de hospedagem",()=>{
  const ACCOUNT="33333333-3333-4333-8333-333333333333";
  const linked={...importedConsumption,sourceKey:`consumption-account:${ACCOUNT}`,sourceAmountCents:3500};
  it("a) nota de consumo desligada: a nota de hospedagem leva tudo, como antes (scope total)",async()=>{
    state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // 11000 de hospedagem e extras + 2000 à mão + 3500 importados do aplicativo
    expect(state.row).toMatchObject({status:"draft",amount_cents:16500,scope:"total"});
    const current=await invoiceSource("QA");
    expect(current).toMatchObject({scope:"total",amountCents:16500,importedConsumptionCents:0,nfceProduction:false});
    expect(current.description).toContain("incluindo extras e consumo da estadia.");
  });
  it("a) em ambiente de teste a nota de hospedagem também não perde o consumo",async()=>{
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED","true");vi.stubEnv("FISCAL_NFCE_ENVIRONMENT","homologation");
    state.charges=[manualConsumption,linked];
    expect(await invoiceSource("QA")).toMatchObject({scope:"total",amountCents:16500,importedConsumptionCents:0});
  });
  it("a) mudou o consumo importado, o rascunho 'total' precisa de nova preparação",async()=>{
    state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.charges=[manualConsumption,{...linked,amountCents:3900,sourceAmountCents:3900,revision:2}];
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    expect(state.sign).not.toHaveBeenCalled();
  });
  it("b) nota de consumo ligada em produção: o consumo importado fica fora e a nota é só de hospedagem",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    expect(await invoiceSource("QA")).toMatchObject({scope:"lodging_only",amountCents:13000,importedConsumptionCents:3500,nfceProduction:true});
  });
  it("g) conta paga antes do início da nota de consumo fica dentro da nota de hospedagem; paga depois, fica fora",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    const account=String(linked.sourceKey).slice("consumption-account:".length).toLowerCase();
    bills.startDate="2026-12-01";
    bills.facts=new Map([[account,{paid:true,paidAt:"2026-09-10T15:00:00Z",paymentRecognized:true}]]);
    const old=await invoiceSource("QA");
    expect(old).toMatchObject({scope:"lodging_only",amountCents:16500,importedConsumptionCents:0,includesConsumption:true});
    expect(old.description).toContain("incluindo extras e consumo da estadia.");
    expect(bills.asked.at(-1)).toEqual([account]);
    bills.facts=new Map([[account,{paid:true,paidAt:"2026-12-02T15:00:00Z",paymentRecognized:true}]]);
    const recent=await invoiceSource("QA");
    expect(recent).toMatchObject({amountCents:13000,importedConsumptionCents:3500});
    // Mudou em qual nota a conta sai: o que foi preparado antes não vale mais.
    expect(recent.hash).not.toBe(old.hash);
  });
  it("h) conta paga sem forma de pagamento não fica fora das duas notas: entra na nota de hospedagem",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    const account=String(linked.sourceKey).slice("consumption-account:".length).toLowerCase();
    bills.facts=new Map([[account,{paid:true,paidAt:"2026-12-02T15:00:00Z",paymentRecognized:false}]]);
    expect(await invoiceSource("QA")).toMatchObject({scope:"lodging_only",amountCents:16500,importedConsumptionCents:0});
  });
  it("sem conseguir ler o pagamento das contas, a nota de hospedagem não é preparada em produção; fora de produção nada muda",async()=>{
    state.charges=[manualConsumption,linked];bills.facts=null;
    expect(await invoiceSource("QA")).toMatchObject({scope:"total",amountCents:16500});
    nfceInProduction();
    await expect(invoiceSource("QA")).rejects.toThrow("TOTAL_UNAVAILABLE");
    await expect(prepareInvoice("QA",recipient,0,"synthetic-actor")).rejects.toThrow("TOTAL_UNAVAILABLE");
    expect(state.row).toBeNull();
  });
  it("b) ligar a produção depois de preparar: o rascunho antigo, com o consumo dentro, nunca é enviado",async()=>{
    state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    nfceInProduction();
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    await expect(authorizeInvoice("QA",1,"synthetic-actor",16500)).rejects.toMatchObject({message:"AMOUNT_CHANGED",amountCents:13000});
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("c) nota antiga 'total' já emitida: o valor esperado dela continua sendo o total com o consumo",async()=>{
    nfceInProduction();state.charges=[manualConsumption,linked];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.row={...state.row!,status:"issued",revision:3,amount_cents:16500,scope:"total",number:"999"};
    const editor=await getInvoiceEditor("QA");
    expect(editor.invoice).toMatchObject({status:"issued",scope:"total"});
    // A nota emitida levou os 3500: nada a conferir. Uma nota nova (se esta for cancelada) seria só de hospedagem.
    expect(editor.expectedCents).toBe(16500);
    expect(editor.current).toMatchObject({scope:"lodging_only",amountCents:13000});
    // Entrou um extra de 200 depois: a nota emitida ficou menor que o que a reserva cobra.
    state.total=11200;
    expect((await getInvoiceEditor("QA")).expectedCents).toBe(16700);
  });
  it("d) consumo importado com valor corrigido à mão entra na nota de hospedagem e no hash",async()=>{
    nfceInProduction();
    const adjusted={...linked,amountCents:3000,localItems:[{id:"item-synthetic",category:"minibar",description:"Item sintético",quantity:1,totalCents:3000}]};
    state.charges=[manualConsumption,adjusted];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // 11000 + 2000 à mão + 3000 corrigidos: nada fica para a nota de consumo.
    expect(state.row).toMatchObject({amount_cents:16000,scope:"lodging_only"});
    expect(await invoiceSource("QA")).toMatchObject({amountCents:16000,importedConsumptionCents:0});
    // Corrigir de novo muda o valor: a preparação tem de ser refeita.
    state.charges=[manualConsumption,{...adjusted,amountCents:2500,revision:2}];
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    expect(state.sign).not.toHaveBeenCalled();
  });
  it("e) consumo lançado à mão fica sempre na nota de hospedagem, e sem consumo importado nada é lido das notas de consumo",async()=>{
    for(const production of [false,true]){
      if(production)nfceInProduction();
      state.charges=[manualConsumption];
      expect(await invoiceSource("QA")).toMatchObject({amountCents:13000,importedConsumptionCents:0});
    }
    expect(state.nfceReads).toBe(0);
  });
  it("conta que já tem nota de consumo de produção nunca volta para a nota de hospedagem, mesmo com a chave desligada",async()=>{
    state.charges=[manualConsumption,linked];state.liveNfce=[ACCOUNT];
    expect(await invoiceSource("QA")).toMatchObject({scope:"total",amountCents:13000,importedConsumptionCents:3500});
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
describe("lodging invoice without the consumption imported from the app (D4)",()=>{
  beforeEach(nfceInProduction);
  it("prepares lodging plus extras plus manual consumption only, with an explicit lodging-only scope",async()=>{
    state.charges=[manualConsumption,importedConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // 11000 de hospedagem e extras + 2000 lançados à mão; os 3500 importados do app ficam para a nota de consumo.
    expect(state.row).toMatchObject({status:"draft",amount_cents:13000,scope:"lodging_only"});
    const current=await invoiceSource("QA");
    expect(current).toMatchObject({scope:"lodging_only",amountCents:13000,importedConsumptionCents:3500});
    // A nota leva consumo dentro (o lançado à mão): o texto do serviço diz isso, mesmo sendo "só de hospedagem".
    expect(current.description).toContain("incluindo extras e consumo da estadia.");
    expect(current.includesConsumption).toBe(true);
    // Sem nenhum consumo dentro, o texto não fala em consumo.
    state.charges=[importedConsumption];
    const plain=await invoiceSource("QA");
    expect(plain).toMatchObject({scope:"lodging_only",amountCents:11000,includesConsumption:false});
    expect(plain.description).toContain("incluindo extras da estadia.");
    expect(plain.description.toLowerCase()).not.toContain("consumo");
    state.charges=[manualConsumption,importedConsumption];
    // O total da estadia continua inteiro para as telas; só a nota de hospedagem é que encolhe.
    expect(current.financial.summary.totalCents).toBe(16500);
  });
  it("issues the same lodging-only amount, and imported consumption arriving later does not disturb the draft",async()=>{
    state.charges=[manualConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    const prepared=structuredClone(state.row);
    state.charges=[manualConsumption,importedConsumption];
    expect((await invoiceSource("QA")).hash).toBe(prepared!.snapshot_hash);
    state.post.mockResolvedValueOnce({status:404,data:{}}).mockResolvedValueOnce({status:201,data:{}})
      .mockResolvedValueOnce({status:200,data:{tipoAmbiente:1,chaveAcesso:"1".repeat(50)}}).mockResolvedValueOnce({status:200,data:{nfseXmlGZipB64:"synthetic"}});
    await authorizeInvoice("QA",1,"synthetic-actor");
    expect(state.row).toMatchObject({status:"issued",amount_cents:13000,scope:"lodging_only"});
    expect(state.sign).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({amountCents:13000,description:expect.stringContaining("incluindo extras e consumo da estadia.")}));
  });
  it("still requires a new preparation when manual consumption changes",async()=>{
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    state.charges=[{...manualConsumption,amountCents:2600,revision:2}];
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
  });
  it("never sends an old draft that still carries imported consumption",async()=>{
    state.charges=[manualConsumption,importedConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // Rascunho gravado antes da mudança: total com o consumo importado e scope "total".
    state.row={...state.row!,amount_cents:16500,scope:"total"};
    await expect(authorizeInvoice("QA",1,"synthetic-actor")).rejects.toThrow("TOTAL_CHANGED");
    expect(state.sign).not.toHaveBeenCalled();expect(state.post).not.toHaveBeenCalled();
    // Preparar de novo corrige valor e scope na mesma linha.
    await prepareInvoice("QA",recipient,1,"synthetic-actor");
    expect(state.row).toMatchObject({status:"draft",amount_cents:13000,scope:"lodging_only",revision:2});
  });
  it("leaves an already issued note exactly as it was, whatever its scope",async()=>{
    state.charges=[manualConsumption,importedConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // Nota antiga, emitida quando o consumo importado ainda entrava: 16500 com scope "total".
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
