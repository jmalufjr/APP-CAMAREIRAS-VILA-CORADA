import { NextResponse, type NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getDfeDocument, getDfeDocumentXml } from "@/gestao/lib/integrations/fiscal/notes-read.server";

/**
 * PDF de conferência (DANFE simplificado) de uma NF-e recebida COMPLETA.
 * Nota que só chegou em resumo, CT-e e evento não têm PDF: a resposta é 404 com a explicação.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "SAMEORIGIN",
};
const failure = (status: number, code: string, message: string) => NextResponse.json({ ok: false, code, message }, { status, headers });

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const identity = requestSessionIdentity(request);
  if (!identity) return failure(401, "UNAUTHENTICATED", "Entre no sistema para ver este PDF.");
  if (!identity.pageAccess.includes("fiscal_documents")) return failure(403, "FORBIDDEN", "Você não tem permissão para ver as notas.");
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return failure(404, "NOT_FOUND", "Documento não encontrado.");
  }
  try {
    // Confere o tipo antes de abrir o conteúdo cifrado.
    const summary = await getDfeDocument(id);
    if (!summary) return failure(404, "NOT_FOUND", "Documento não encontrado.");
    if (summary.source !== "nfe") return failure(404, "PDF_UNAVAILABLE", "Este tipo de documento ainda não tem PDF. Baixe o XML.");
    if (summary.kind !== "full" || !summary.accessKey) {
      return failure(404, "PDF_UNAVAILABLE", "O PDF só fica disponível quando a nota completa chega da SEFAZ. Por enquanto só há o resumo.");
    }
    if (summary.model !== "55") return failure(404, "PDF_UNAVAILABLE", "Este tipo de nota ainda não tem PDF. Baixe o XML.");
    const found = await getDfeDocumentXml(id);
    if (!found || found.document.kind !== "full" || found.document.accessKey !== summary.accessKey) {
      return failure(404, "NOT_FOUND", "Documento não encontrado.");
    }
    const { parseDanfe, renderDanfe } = await import("@/gestao/lib/integrations/fiscal/dfe/dfe-danfe.server");
    const pdf = await renderDanfe(parseDanfe(found.xml.toString("utf8"),
      { accessKey: summary.accessKey, cancelled: found.document.situation === "cancelled" }));
    return new Response(new Uint8Array(pdf), { headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="nfe-${summary.accessKey}.pdf"`,
    } });
  } catch (caught) {
    if (caught instanceof Error && caught.message === "FISCAL_ARCHIVE_KEY_MISSING") {
      return failure(503, "ARCHIVE_UNCONFIGURED", "O arquivo das notas ainda não está configurado no servidor.");
    }
    return failure(503, "UNAVAILABLE", "Não foi possível preparar o PDF desta nota. Baixe o XML ou tente de novo em instantes.");
  }
}
