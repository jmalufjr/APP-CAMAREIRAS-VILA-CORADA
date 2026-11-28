import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
vi.mock("server-only",()=>({}));
const state=vi.hoisted(()=>({reads:[] as {table:string;fields:string;filters:Record<string,unknown>}[],failure:false}));
vi.mock("./invoice.server",()=>({issuanceConfigured:()=>true,listInvoices:async()=>({available:true,invoices:new Map()})}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({from:(table:string)=>{
  const read={table,fields:"",filters:{} as Record<string,unknown>};state.reads.push(read);
  const query={select:(fields:string)=>{read.fields=fields;return query;},eq:(key:string,value:unknown)=>{read.filters[key]=value;return query;},in:()=>query,order:()=>query,
    single:async()=>({data:{id:"synthetic-scope"},error:null}),range:async()=>({data:[],error:state.failure?{}:null})};return query;
}})}));
import {getInvoiceArchive,adnCollectionConfigured} from "./invoice-archive.server";
beforeEach(()=>{state.reads=[];state.failure=false;vi.stubEnv("SUPABASE_URL","https://example.test");vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","synthetic");});
afterEach(()=>vi.unstubAllEnvs());
describe("invoice archive metadata isolation",()=>{
  it("scopes every fiscal read to the property and never selects encrypted payloads",async()=>{
    expect((await getInvoiceArchive()).state).toBe("ready");
    const read=state.reads.find(r=>r.table==="reservation_invoice_events")!;
    expect(read.filters.property_id).toBe("synthetic-scope");expect(read.fields).not.toContain("sealed");expect(read.fields).not.toBe("*");
  });
  it("does not turn database failure into zero documents",async()=>{
    state.failure=true;expect((await getInvoiceArchive()).state).toBe("unavailable");
  });
  it("does not confuse enabled issuance with a configured production ADN collector",()=>{
    vi.stubEnv("FISCAL_ADN_SYNC_ENABLED","false");expect(adnCollectionConfigured()).toBe(false);
    vi.stubEnv("FISCAL_ADN_SYNC_ENABLED","true");vi.stubEnv("FISCAL_ADN_ENVIRONMENT","restricted");expect(adnCollectionConfigured()).toBe(false);
  });
});
