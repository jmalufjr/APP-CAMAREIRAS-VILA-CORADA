import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { authorizeInvoice, checkInvoice, prepareInvoice } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { parseRecipient } from "@/gestao/lib/integrations/fiscal/invoice";
export const runtime = "nodejs";
export const maxDuration = 120;
const headers = {"Cache-Control":"private, no-store"};
export async function POST(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  if (request.headers.get("origin") !== request.nextUrl.origin || !await canStartFiscalSync(identity))
    return NextResponse.json({error:"Você não tem permissão para emitir notas."},{status:403,headers});
  try {
    const text = await request.text();
    if (text.length>8000) return NextResponse.json({error:"Formulário inválido."},{status:400,headers});
    const body = JSON.parse(text);
    if (!body || typeof body.reference!=="string" || !/^[A-Za-z0-9_-]{1,80}$/.test(body.reference)
      || !Number.isSafeInteger(body.revision) || body.revision<0) throw new Error("INVALID_INPUT");
    if (body.action === "prepare") {
      const recipient = parseRecipient(body.recipient); if (!recipient) throw new Error("RECIPIENT_INVALID");
      await prepareInvoice(body.reference,recipient,body.revision,identity!.username);
    } else if (body.action === "authorize" && body.authorized === true && body.notIssuedElsewhere === true) {
      await authorizeInvoice(body.reference,body.revision,identity!.username);
    } else if (body.action === "check") {
      if(body.invoiceId!==undefined&&(typeof body.invoiceId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.invoiceId)))throw new Error("INVALID_INPUT");
      const result=await checkInvoice(body.reference,identity!.username,body.invoiceId);
      return NextResponse.json({ok:true,...result},{headers});
    }
    else throw new Error("INVALID_INPUT");
    return NextResponse.json({ok:true},{headers});
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const messages: Record<string,string> = {
      CHECKOUT_REQUIRED:"A emissão só é permitida depois da data e do horário do check-out.",
      RECIPIENT_INVALID:"Confira o CPF/CNPJ, o nome e o e-mail do tomador, ou deixe todos em branco.",
      TOTAL_CHANGED:"Os dados da reserva mudaram. Revise e salve a preparação novamente.",
      INVOICE_CHANGED:"Esta nota foi atualizada. Recarregue a página antes de continuar.",
      INVOICE_LOCKED:"Esta nota já foi enviada e não pode ser alterada ou emitida novamente.",
      CERTIFICATE_MISSING:"A emissão ainda não está habilitada no servidor.",
      CERTIFICATE_SIGNING_FAILED:"Não foi possível validar o certificado no servidor. Nenhuma nota foi enviada.",
      READBACK_PENDING:"A API ainda não confirmou a nota. Consulte novamente; não será feito outro envio.",
      READBACK_UNAVAILABLE:"A SEFIN não respondeu à consulta. A nota não foi alterada; tente novamente em instantes.",
      CANCELLATION_INVALID:"O evento recebido não confirmou um cancelamento válido desta nota. A emissão continua bloqueada; confira no portal e tente consultar novamente.",
      FISCAL_TRANSPORT_FAILED:"Não foi possível conectar à SEFIN. Nenhuma nota foi emitida ou cancelada por esta consulta.",
    };
    return NextResponse.json({error:messages[code] ?? "Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar novamente."},{status:409,headers});
  }
}
