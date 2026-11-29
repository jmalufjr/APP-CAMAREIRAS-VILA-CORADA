import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import type {SessionIdentity} from "@/gestao/lib/auth/session-auth.server";
vi.mock("server-only",()=>({}));
const state=vi.hoisted(()=>({row:null as Record<string,unknown>|null,event:null as Record<string,unknown>|null,user:{is_active:true,role:"viewer",page_access:["reservations"]},reads:[] as {table:string;filters:Record<string,unknown>}[],verify:vi.fn()}));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server",()=>({getStaysHospitalitySnapshot:()=>{throw new Error("STAYS_MUST_NOT_RUN");}}));
vi.mock("./invoice-transport.server",()=>({verifyIssuedXml:state.verify}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({from:(table:string)=>{
  const filters:Record<string,unknown>={};
  const result=async()=>{state.reads.push({table,filters});return{data:table==="properties"?{id:"scope"}:table==="app_users"?state.user:table==="reservation_invoice_events"?state.event:state.row,error:null};};
  const query={select:()=>query,eq:(key:string,value:unknown)=>{filters[key]=value;return query;},in:()=>query,order:(key:string,value:unknown)=>{filters.order={key,value};return query;},limit:(value:number)=>{filters.limit=value;return query;},single:result,maybeSingle:result};return query;
}})}));
import {getInvoicePdfSource,sealFiscalPayload} from "./invoice.server";
const id="11111111-1111-4111-8111-111111111111";
const identity={username:"reader",pageAccess:["reservations"],readOnly:true} as SessionIdentity;
beforeEach(()=>{
  state.row=null;state.event=null;state.reads=[];state.user={is_active:true,role:"viewer",page_access:["reservations"]};
  vi.stubEnv("SUPABASE_URL","https://example.supabase.co");vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","synthetic");vi.stubEnv("APP_ACCESS_ENABLED","false");vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64",Buffer.alloc(32,1).toString("base64"));
  state.verify.mockReset().mockReturnValue({xml:"synthetic",key:"1".repeat(50),number:"999"});
});
afterEach(()=>vi.unstubAllEnvs());
function row(status="issued"){
  const payload={recipient:{document:"",name:"",email:""},description:"synthetic",competence:"2026-09-29",note:{xml:"synthetic",key:"1".repeat(50),number:"999"},...(status==="cancelled"?{cancellation:{xml:"verified-event",event:101101}}:{})};
  return{id,property_id:"scope",reservation_external_id:"synthetic",status,number:"999",amount_cents:10000,dps_number:2,sealed_payload:sealFiscalPayload(payload,"scope:synthetic")};
}
describe("property-scoped fiscal PDF source",()=>{
  it("reads only the property archive, does not need Stays, and allows a current viewer",async()=>{
    state.row=row();expect((await getInvoicePdfSource(id,identity))?.number).toBe("999");
    expect(state.reads.find(r=>r.table==="reservation_invoices")?.filters).toEqual({property_id:"scope",id});
    expect(state.verify).toHaveBeenCalledOnce();
  });
  it("rejects inactive or revoked users before reading any document",async()=>{
    state.user.is_active=false;await expect(getInvoicePdfSource(id,identity)).rejects.toThrow("FISCAL_FORBIDDEN");
    state.user.is_active=true;state.user.page_access=[];await expect(getInvoicePdfSource(id,identity)).rejects.toThrow("FISCAL_FORBIDDEN");
    expect(state.reads.some(r=>r.table==="reservation_invoices")).toBe(false);
  });
  it("never displays a draft/unknown, another property's encrypted record, or an unverified cancellation",async()=>{
    state.row=row("draft");expect(await getInvoicePdfSource(id,identity)).toBeNull();
    state.row=row("unknown");expect(await getInvoicePdfSource(id,identity)).toBeNull();
    state.row={...row(),property_id:"other"};await expect(getInvoicePdfSource(id,identity)).rejects.toThrow();
    state.row={...row(),status:"cancelled"};await expect(getInvoicePdfSource(id,identity)).rejects.toThrow("FISCAL_PDF_INVALID");
    state.row=row("cancelled");expect((await getInvoicePdfSource(id,identity))?.cancelled).toBe(true);
  });
  it("keeps the cancelled original PDF available after re-preparation, using its latest scoped event",async()=>{
    state.row={...row("draft"),number:null,dps_number:3};state.event={...row("cancelled"),invoice_id:id};
    expect(await getInvoicePdfSource(id,identity,"999")).toMatchObject({number:"999",cancelled:true});
    expect(state.reads.find(r=>r.table==="reservation_invoice_events")?.filters).toMatchObject({property_id:"scope",invoice_id:id,number:"999",limit:1,order:{key:"revision",value:{ascending:false}}});
    state.event=null;expect(await getInvoicePdfSource(id,identity,"999")).toBeNull();
    state.event={...row("cancelled"),invoice_id:"other"};await expect(getInvoicePdfSource(id,identity,"999")).rejects.toThrow("FISCAL_FORBIDDEN");
  });
  it("aceita o administrador vindo do sistema principal sem consultar app_users, e não aceita o mesmo nome sem a marca",async()=>{
    state.row=row();state.user=null as never;
    const joao={username:"joao:admin@example.test",pageAccess:["reservations","fiscal_documents"],joao:true} as SessionIdentity;
    expect((await getInvoicePdfSource(id,joao))?.number).toBe("999");
    expect(state.reads.some(r=>r.table==="app_users")).toBe(false);
    await expect(getInvoicePdfSource(id,{...joao,joao:undefined})).rejects.toThrow("FISCAL_FORBIDDEN");
    await expect(getInvoicePdfSource(id,{...joao,pageAccess:["batches"]})).rejects.toThrow("FISCAL_FORBIDDEN");
  });
});
