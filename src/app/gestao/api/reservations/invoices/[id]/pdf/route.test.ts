import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
vi.mock("server-only",()=>({}));
const mocks=vi.hoisted(()=>({identity:{username:"synthetic",pageAccess:["reservations"],readOnly:true} as {username:string;pageAccess:string[];readOnly:boolean}|null,source:vi.fn(),parse:vi.fn(),render:vi.fn()}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server",()=>({requestSessionIdentity:()=>mocks.identity}));
vi.mock("@/gestao/lib/integrations/fiscal/invoice.server",()=>({getInvoicePdfSource:mocks.source}));
vi.mock("@/gestao/lib/integrations/fiscal/danfse.server",()=>({parseDanfse:mocks.parse,renderDanfse:mocks.render}));
import {GET} from "./route";
const id="11111111-1111-4111-8111-111111111111";
const context={params:Promise.resolve({id})};
const request=(query="")=>new NextRequest(`https://example.test/api/reservations/invoices/${id}/pdf${query}`);
beforeEach(()=>{vi.clearAllMocks();mocks.identity={username:"synthetic",pageAccess:["reservations"],readOnly:true};mocks.source.mockResolvedValue({xml:"synthetic",number:"999",key:"1".repeat(50),cancelled:false});mocks.parse.mockResolvedValue({});mocks.render.mockResolvedValue(Buffer.from("%PDF-synthetic"));});
describe("read-only invoice PDF endpoint",()=>{
  it("requires an authenticated reservation or fiscal grant",async()=>{
    mocks.identity=null;expect((await GET(request(),context)).status).toBe(401);
    mocks.identity={username:"synthetic",pageAccess:["consumption"],readOnly:true};expect((await GET(request(),context)).status).toBe(403);
    expect(mocks.source).not.toHaveBeenCalled();
  });
  it("allows read-only viewers, responds privately and supports inline/download",async()=>{
    const response=await GET(request(),context);expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe('inline; filename="nfse-999.pdf"');
    expect((await GET(request("?download=1"),context)).headers.get("content-disposition")).toContain("attachment;");
  });
  it("nota da reserva é sempre emitida pela pousada: pede a faixa com a logomarca acima do quadro",async()=>{
    mocks.parse.mockResolvedValue({nNFSe:"999"});
    expect((await GET(request(),context)).status).toBe(200);
    expect(mocks.render).toHaveBeenCalledExactlyOnceWith({nNFSe:"999"},{brandStrip:true});
  });
  it("does not create a document for a pending/missing invoice and redacts failures",async()=>{
    mocks.source.mockResolvedValueOnce(null);expect((await GET(request(),context)).status).toBe(404);
    mocks.source.mockRejectedValueOnce(new Error("sensitive upstream text"));const failed=await GET(request(),context);
    expect(failed.status).toBe(503);expect(await failed.text()).not.toContain("sensitive");
    mocks.source.mockRejectedValueOnce(new Error("FISCAL_FORBIDDEN"));expect((await GET(request(),context)).status).toBe(403);
  });
  it("never opens a newly issued note from a stale button for the cancelled predecessor",async()=>{
    expect((await GET(request("?number=998"),context)).status).toBe(409);expect(mocks.render).not.toHaveBeenCalled();
    expect((await GET(request("?number=999"),context)).status).toBe(200);
  });
});
