import type { NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { buildAccountingFile } from "@/gestao/lib/integrations/fiscal/accounting/accounting-export.server";
import { isAccountingMonth } from "@/gestao/lib/integrations/fiscal/accounting/accounting-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/**
 * GET /gestao/api/fiscal/contabilidade?tipo=consumo|hospedagem&mes=AAAA-MM&formato=xlsx|zip[&base=emissao|competencia]
 *
 * Relatório do mês (planilha) ou pacote com a planilha e todos os XML, para a contabilidade. Basta ter acesso à
 * área fiscal: é só consulta (GET), então vale também para um acesso somente de consulta da contabilidade.
 */
export async function GET(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  if (!identity) return new Response("Sua sessão terminou. Entre de novo para continuar.", { status: 401, headers });
  if (!identity.pageAccess.includes("fiscal_documents")) return new Response("Acesso não autorizado.", { status: 403, headers });

  const params = request.nextUrl.searchParams;
  const kind = params.get("tipo");
  const month = params.get("mes");
  const format = params.get("formato") ?? "xlsx";
  const basis = params.get("base") === "competencia" ? "competencia" : "emissao";
  if ((kind !== "consumo" && kind !== "hospedagem") || !isAccountingMonth(month) || (format !== "xlsx" && format !== "zip")) {
    return new Response("Pedido inválido: escolha o tipo de nota, o mês e o formato.", { status: 400, headers });
  }
  try {
    const file = await buildAccountingFile(kind, month, format, basis);
    return new Response(file.bytes as BodyInit, { headers: {
      ...headers,
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${file.filename}"`,
    } });
  } catch {
    return new Response("Não foi possível preparar o arquivo agora. Tente de novo em alguns minutos.", { status: 503, headers });
  }
}
