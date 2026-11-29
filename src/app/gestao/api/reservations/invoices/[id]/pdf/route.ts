import type { NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getInvoicePdfSource } from "@/gestao/lib/integrations/fiscal/invoice.server";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer", "X-Frame-Options":"SAMEORIGIN"};
export async function GET(request:NextRequest,context:{params:Promise<{id:string}>}) {
  const identity=requestSessionIdentity(request);
  if(!identity)return new Response("Não autenticado.",{status:401,headers});
  if(!identity.pageAccess.some(p=>p==="reservations"||p==="fiscal_documents"))return new Response("Acesso não autorizado.",{status:403,headers});
  const {id}=await context.params;
  if(!/^[0-9a-f-]{36}$/i.test(id))return new Response("Documento indisponível.",{status:404,headers});
  try {
    const requestedNumber=request.nextUrl.searchParams.get("number");
    const source=await getInvoicePdfSource(id,identity,requestedNumber??undefined);
    if(!source)return new Response("A nota ainda não tem emissão confirmada.",{status:404,headers});
    if(requestedNumber&&requestedNumber!==source.number)return new Response("A nota vinculada mudou. Atualize a página.",{status:409,headers});
    const {parseDanfse,renderDanfse}=await import("@/gestao/lib/integrations/fiscal/danfse.server");
    // Nota de hospedagem da reserva: sempre emitida pela pousada, então leva a faixa com a logomarca acima do quadro.
    const pdf=await renderDanfse(await parseDanfse(source.xml,source),{brandStrip:true});
    return new Response(new Uint8Array(pdf),{headers:{...headers,"Content-Type":"application/pdf",
      "Content-Disposition":`${request.nextUrl.searchParams.get("download")==="1"?"attachment":"inline"}; filename="nfse-${source.number}.pdf"`}});
  }catch(error){
    const forbidden=error instanceof Error&&error.message==="FISCAL_FORBIDDEN";
    return new Response(forbidden?"Acesso não autorizado.":"Não foi possível preparar o PDF. Tente novamente em instantes.",{status:forbidden?403:503,headers});
  }
}
