import { NextRequest, NextResponse } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { InvoiceAmountChangedError, InvoiceCancellationRejectedError, PortalNoteExistsError, authorizeInvoice, cancelInvoice, checkInvoice, invoiceSource, prepareInvoice } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { parseRecipient } from "@/gestao/lib/integrations/fiscal/invoice";
export const runtime = "nodejs";
export const maxDuration = 120;
const headers = {"Cache-Control":"private, no-store"};
const money = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
/** Falha sempre em { ok:false, code, message }; "error" repete a frase para as telas que já liam esse campo. */
const failure = (code: string, message: string, status: number, extra: object = {}) =>
  NextResponse.json({ok:false,code,message,error:message,...extra},{status,headers});
const MESSAGES: Record<string,string> = {
  CHECKOUT_REQUIRED:"A emissão só é permitida depois da data e do horário do check-out.",
  COMPETENCE_INVALID:"Escolha a data de competência (dia do serviço): hoje ou um dia anterior, até 5 anos atrás. Nada foi emitido.",
  RECIPIENT_INVALID:"Confira o CPF/CNPJ, o nome e o e-mail de quem recebe a nota, ou deixe todos em branco.",
  RECIPIENT_REQUIRED:"A nota sai com os dados do hóspede: informe o CPF dele ou o CPF/CNPJ de quem paga. Hóspede estrangeiro só com passaporte: ligue \"Só passaporte\". Nada foi emitido.",
  TOTAL_CHANGED:"Os dados da reserva mudaram. Revise e salve a preparação novamente.",
  INVOICE_CHANGED:"Esta nota foi atualizada. Recarregue a página antes de continuar.",
  INVOICE_LOCKED:"Esta nota já foi enviada e não pode ser alterada ou emitida novamente.",
  INVOICE_NOT_APPLICABLE:"Reserva cancelada: não há nota de hospedagem a emitir.",
  INVOICE_NO_AMOUNT:"Esta reserva não tem valor para nota de hospedagem.",
  INVOICE_EXTERNAL_NOTE_LINKED:"Esta reserva já tem nota de hospedagem, emitida fora do sistema e ligada a ela. Nada foi emitido.",
  INVOICE_WAIVED:"Esta reserva está marcada como cortesia 100% (sem nota de hospedagem). Para emitir, desfaça a cortesia antes. Nada foi emitido.",
  CERTIFICATE_MISSING:"A emissão ainda não está habilitada no servidor.",
  CERTIFICATE_SIGNING_FAILED:"Não foi possível validar o certificado no servidor. Nenhuma nota foi enviada.",
  READBACK_PENDING:"O portal nacional ainda não confirmou a nota. Consulte novamente; não será feito outro envio.",
  READBACK_UNAVAILABLE:"O portal nacional não respondeu à consulta. A nota não foi alterada; tente novamente em instantes.",
  CANCELLATION_INVALID:"O evento recebido não confirmou um cancelamento válido desta nota. A emissão continua bloqueada; confira no portal e tente consultar novamente.",
  FISCAL_TRANSPORT_FAILED:"Não foi possível conectar ao portal nacional. Nenhuma nota foi emitida ou cancelada por esta consulta.",
  CANCEL_REASON_INVALID:"Escolha o motivo e explique o cancelamento com 15 a 255 caracteres, sem emojis. Nada foi enviado.",
  CANCELLATION_KEY_INVALID:"A chave desta nota não é de uma nota da Vila Corada. Nada foi enviado.",
  CANCELLATION_UNCONFIRMED:"O pedido de cancelamento foi enviado, mas o portal nacional não confirmou. Atualize a página em instantes: se a nota ainda aparecer emitida, pode pedir o cancelamento de novo, porque o sistema confere no portal antes de enviar.",
};
/** Recusa do portal ao pedido de cancelamento: o que fazer em cada regra conhecida, e o texto do portal nas outras. */
function cancellationRejected(error: InvoiceCancellationRejectedError) {
  const codes = error.errors.map(entry => entry.code);
  if (codes.includes("E0822")) return "Passou o prazo da prefeitura para cancelar esta nota direto. Agora o cancelamento só sai por análise fiscal, pedida no portal nacional. A nota continua emitida.";
  if (codes.includes("E0823")) return "A prefeitura não permite cancelar direto uma nota com esse valor. O cancelamento só sai por análise fiscal, pedida no portal nacional. A nota continua emitida.";
  if (codes.includes("E0824")) return "A prefeitura não permite cancelar direto uma nota sem tomador identificado. O cancelamento só sai por análise fiscal, pedida no portal nacional. A nota continua emitida.";
  const detail = error.errors.map(entry => [entry.code, entry.description].filter(Boolean).join(": ")).join("; ");
  return `O portal nacional recusou o cancelamento${detail ? ` (${detail})` : ""}. A nota continua emitida.`;
}
const FALLBACK = "Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar novamente.";
/**
 * Nota de hospedagem (NFS-e): preparar, emitir, consultar e cancelar.
 * expectedAmountCents é o valor que a pessoa VIU na confirmação. Em "authorize" ele é obrigatório; em "prepare" é
 * conferido quando vem. Se o valor recalculado agora for outro, nada é gravado nem enviado e a resposta é
 * 409 { ok:false, code:"AMOUNT_CHANGED", message, amountCents }, para a tela pedir a confirmação com o valor novo.
 */
export async function POST(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  if (request.headers.get("origin") !== request.nextUrl.origin || !await canStartFiscalSync(identity))
    return failure("FORBIDDEN","Você não tem permissão para emitir notas.",403);
  try {
    const text = await request.text();
    if (text.length>8000) return failure("INVALID_INPUT","Formulário inválido.",400);
    const body = JSON.parse(text);
    if (!body || typeof body.reference!=="string" || !/^[A-Za-z0-9_-]{1,80}$/.test(body.reference)
      || !Number.isSafeInteger(body.revision) || body.revision<0) throw new Error("INVALID_INPUT");
    const hasExpected = body.expectedAmountCents !== undefined && body.expectedAmountCents !== null;
    if (hasExpected && (!Number.isSafeInteger(body.expectedAmountCents) || body.expectedAmountCents < 1)) throw new Error("INVALID_INPUT");
    const expectedAmountCents: number|undefined = hasExpected ? body.expectedAmountCents : undefined;
    if (body.action === "prepare") {
      const recipient = parseRecipient(body.recipient); if (!recipient) throw new Error("RECIPIENT_INVALID");
      if (body.foreignGuest!==undefined && typeof body.foreignGuest!=="boolean") throw new Error("INVALID_INPUT");
      // Competência escolhida na confirmação (opcional: sem ela vale o check-out). Conferida de novo em prepareInvoice.
      if (body.competence!==undefined && typeof body.competence!=="string") throw new Error("COMPETENCE_INVALID");
      await prepareInvoice(body.reference,recipient,body.revision,identity!.username,expectedAmountCents,{requireRecipient:true,foreignGuest:body.foreignGuest===true,
        ...(typeof body.competence==="string" ? {competence:body.competence} : {})});
    } else if (body.action === "authorize" && body.authorized === true && body.notIssuedElsewhere === true) {
      // Sem o valor confirmado não há emissão: a resposta leva o valor de agora para a tela mostrar e confirmar.
      if (expectedAmountCents === undefined) throw new InvoiceAmountChangedError((await invoiceSource(body.reference)).amountCents);
      await authorizeInvoice(body.reference,body.revision,identity!.username,expectedAmountCents);
    } else if (body.action === "check") {
      if(body.invoiceId!==undefined&&(typeof body.invoiceId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.invoiceId)))throw new Error("INVALID_INPUT");
      const result=await checkInvoice(body.reference,identity!.username,body.invoiceId);
      return NextResponse.json({ok:true,...result},{headers});
    } else if (body.action === "cancel" && body.confirmed === true) {
      // Cancelamento de verdade no portal: exige o id da nota que a pessoa viu, o motivo (1, 2 ou 9) e o texto.
      if(typeof body.invoiceId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.invoiceId))throw new Error("INVALID_INPUT");
      if(typeof body.cancelCode!=="string"||typeof body.cancelReason!=="string")throw new Error("CANCEL_REASON_INVALID");
      const result=await cancelInvoice(body.reference,body.revision,identity!.username,{code:body.cancelCode,text:body.cancelReason},body.invoiceId);
      return NextResponse.json({ok:true,...result},{headers});
    }
    else throw new Error("INVALID_INPUT");
    return NextResponse.json({ok:true},{headers});
  } catch (error) {
    if (error instanceof InvoiceAmountChangedError)
      return failure("AMOUNT_CHANGED",`O valor da nota mudou para ${money(error.amountCents)}. Confira e confirme de novo.`,409,{amountCents:error.amountCents});
    if (error instanceof PortalNoteExistsError)
      return failure("PORTAL_NOTE_EXISTS",`Esta estadia já tem nota no portal nacional, emitida fora do sistema: NFS-e ${error.number}. Para não duplicar, nada foi emitido. Peça para ligar essa nota à reserva.`,409,{number:error.number});
    if (error instanceof InvoiceCancellationRejectedError)
      return failure("CANCELLATION_REJECTED",cancellationRejected(error),409,{portalCodes:error.errors.map(entry => entry.code)});
    const code = error instanceof Error ? error.message : "";
    return failure(MESSAGES[code] ? code : "ISSUANCE_FAILED",MESSAGES[code] ?? FALLBACK,409);
  }
}
