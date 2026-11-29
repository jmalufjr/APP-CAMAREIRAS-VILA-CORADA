import type { NextRequest } from "next/server";
import { getInvoiceXmlSource } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { FISCAL_HEADERS, fiscalAdmin, fiscalFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * XML da nota de hospedagem (NFS-e) autorizada, para guardar ou mandar à contabilidade. Só administrador da área
 * fiscal. ?tipo=cancelamento baixa o XML do cancelamento; ?number= escolhe a nota original quando ela foi cancelada
 * e a reserva ganhou outra. Só lê o que já está guardado: não consulta o portal e não emite nada.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  const { id } = await params;
  const unavailable = () => fiscalFailure("DOCUMENT_UNAVAILABLE", "O arquivo desta nota não está disponível.", 404);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return unavailable();
  const requestedNumber = request.nextUrl.searchParams.get("number");
  const kind = request.nextUrl.searchParams.get("tipo") === "cancelamento" ? "cancellation" : "note";
  try {
    const source = await getInvoiceXmlSource(id, kind, requestedNumber ?? undefined);
    if (!source) return unavailable();
    if (requestedNumber && requestedNumber !== source.number)
      return fiscalFailure("INVOICE_CHANGED", "A nota vinculada mudou. Atualize a página.", 409);
    return new Response(source.xml, { headers: { ...FISCAL_HEADERS, "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${source.filename}"` } });
  } catch {
    // Nunca devolver texto cru de erro: pode conter dado da nota.
    return fiscalFailure("FISCAL_UNAVAILABLE", "Não foi possível preparar o XML agora. Tente de novo em instantes.", 503);
  }
}
