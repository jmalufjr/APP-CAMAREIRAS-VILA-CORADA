import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
vi.mock("server-only",()=>({}));
const mocks=vi.hoisted(()=>({allowed:true,authorize:vi.fn(),prepare:vi.fn(),check:vi.fn()}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server",()=>({requestSessionIdentity:()=>({username:"synthetic"})}));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server",()=>({canStartFiscalSync:async()=>mocks.allowed}));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server",()=>({authorizeInvoice:mocks.authorize,prepareInvoice:mocks.prepare,checkInvoice:mocks.check}));
import {POST} from "./route";
const req=(body:unknown,origin="https://example.test")=>new NextRequest("https://example.test/api/fiscal/issuance",{method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
beforeEach(()=>{mocks.allowed=true;vi.clearAllMocks();});
describe("fiscal authorization route",()=>{
  it("rejects unauthorized users and cross-origin calls",async()=>{
    const body={action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true};
    expect((await POST(req(body,"https://other.test"))).status).toBe(403);
    mocks.allowed=false;expect((await POST(req(body))).status).toBe(403);expect(mocks.authorize).not.toHaveBeenCalled();
  });
  it("requires both explicit authorization and duplicate-invoice confirmation",async()=>{
    for(const fields of [{},{authorized:true},{notIssuedElsewhere:true}])expect((await POST(req({action:"authorize",reference:"QA",revision:1,...fields}))).status).toBe(409);
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect((await POST(req({action:"authorize",reference:"QA",revision:1,authorized:true,notIssuedElsewhere:true}))).status).toBe(200);
    expect(mocks.authorize).toHaveBeenCalledExactlyOnceWith("QA",1,"synthetic");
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
