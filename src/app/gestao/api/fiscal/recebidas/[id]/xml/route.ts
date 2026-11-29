import { NextResponse, type NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getDfeDocumentXml } from "@/gestao/lib/integrations/fiscal/notes-read.server";

/** XML original de um documento recebido (NF-e ou CT-e), como chegou da SEFAZ. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const failure = (status: number, code: string, message: string) => NextResponse.json({ ok: false, code, message }, { status, headers });
const KIND_NAMES = { summary: "resumo", full: "nota", event: "evento", unreadable: "documento" } as const;

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const identity = requestSessionIdentity(request);
  if (!identity) return failure(401, "UNAUTHENTICATED", "Entre no sistema para baixar este arquivo.");
  if (!identity.pageAccess.includes("fiscal_documents")) return failure(403, "FORBIDDEN", "Você não tem permissão para ver as notas.");
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return failure(404, "NOT_FOUND", "Documento não encontrado.");
  }
  try {
    const found = await getDfeDocumentXml(id);
    if (!found) return failure(404, "NOT_FOUND", "Documento não encontrado.");
    const { document, xml } = found;
    const name = `${document.source}-${KIND_NAMES[document.kind] ?? "documento"}-${document.accessKey ?? document.nsu}.xml`.replace(/[^\w.-]/g, "");
    return new Response(new Uint8Array(xml), { headers: {
      ...headers,
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
    } });
  } catch (caught) {
    if (caught instanceof Error && caught.message === "FISCAL_ARCHIVE_KEY_MISSING") {
      return failure(503, "ARCHIVE_UNCONFIGURED", "O arquivo das notas ainda não está configurado no servidor.");
    }
    return failure(503, "UNAVAILABLE", "Não foi possível abrir este arquivo agora. Tente de novo em instantes.");
  }
}
