import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
vi.mock("server-only",()=>({}));
const state=vi.hoisted(()=>({row:null as Record<string,unknown>|null,checkout:"2026-09-29",guest:"Hóspede Sintético",clientName:null as string|null,channel:"Booking.com",total:11000,post:vi.fn(),sign:vi.fn(),verify:vi.fn(),cancel:vi.fn(),sourceUnavailable:false,
  charges:[] as Record<string,unknown>[]}));
const manualConsumption={id:"consumption-synthetic",kind:"consumption",status:"active",amountCents:2000,distributedCents:0,revision:1};
const importedConsumption={id:"imported-synthetic",kind:"consumption",source:"consumption_api",status:"active",amountCents:3500,distributedCents:0,revision:1};
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server",()=>({getStaysHospitalitySnapshot:async()=>({state:state.sourceUnavailable?"unavailable":"connected",complete:true,reservations:[{
  externalId:"synthetic",reference:"QA",checkInDate:"2026-09-27",checkOutDate:state.checkout,checkOutTime:"12:00",grossCents:state.total,
  hostingCents:10000,extrasCents:1000,currency:"BRL",status:"booked",originName:state.channel,primaryGuestName:state.guest,client:state.clientName?{name:state.clientName}:null}]}),getStaysReservationDetail:async(_r:unknown,_e:unknown,fallback:unknown)=>({state:"connected",detail:fallback})}));
vi.mock("@/gestao/lib/finance/reservation-pricing.server",()=>({listPriceBooks:async()=>({state:"connected",books:new Map()})}));
vi.mock("@/gestao/lib/finance/receipt-distributions.server",()=>({listStayCharges:async()=>({state:"connected",charges:structuredClone(state.charges)})}));
vi.mock("./invoice-transport.server",()=>({dpsId:(n:number)=>`DPS${n}`,fiscalRequest:(...args:unknown[])=>state.post(...args),signDps:(...args:unknown[])=>state.sign(...args),verifyIssuedXml:(...args:unknown[])=>state.verify(...args),verifyCancellation:(...args:unknown[])=>state.cancel(...args)}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({from:(table:string)=>{
  let patch:Record<string,unknown>|null=null;let insert=false;const filters=new Map<string,unknown>();
  const query={select:()=>query,eq:(key:string,value:unknown)=>{filters.set(key,value);return query;},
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
import {authorizeInvoice,checkInvoice,invoiceSource,prepareInvoice} from "./invoice.server";
const recipient={document:"",name:"",email:""};
beforeEach(()=>{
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
describe("lodging invoice without the consumption imported from the app (D4)",()=>{
  it("prepares lodging plus extras plus manual consumption only, with an explicit lodging-only scope",async()=>{
    state.charges=[manualConsumption,importedConsumption];
    await prepareInvoice("QA",recipient,0,"synthetic-actor");
    // 11000 de hospedagem e extras + 2000 lançados à mão; os 3500 importados do app ficam para a nota de consumo.
    expect(state.row).toMatchObject({status:"draft",amount_cents:13000,scope:"lodging_only"});
    const current=await invoiceSource("QA");
    expect(current).toMatchObject({scope:"lodging_only",amountCents:13000,importedConsumptionCents:3500});
    expect(current.description).toContain("incluindo extras da estadia.");
    expect(current.description.toLowerCase()).not.toContain("consumo");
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
    expect(state.sign).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({amountCents:13000,description:expect.stringContaining("incluindo extras da estadia.")}));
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
