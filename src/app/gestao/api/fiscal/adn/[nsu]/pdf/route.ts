import type { NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getAdnPdfSource } from "@/gestao/lib/integrations/fiscal/adn-pdf-source.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "SAMEORIGIN",
};

export async function GET(request: NextRequest, context: { params: Promise<{ nsu: string }> }) {
  const identity = requestSessionIdentity(request);
  if (!identity) return new Response("Não autenticado.", { status: 401, headers });
  if (!identity.pageAccess.includes("fiscal_documents")) {
    return new Response("Acesso não autorizado.", { status: 403, headers });
  }
  const { nsu } = await context.params;
  if (!/^[1-9]\d{0,18}$/.test(nsu)) return new Response("Documento indisponível.", { status: 404, headers });
  try {
    const source = await getAdnPdfSource(nsu);
    if (!source) return new Response("Documento indisponível.", { status: 404, headers });
    const { parseDanfse, renderDanfse } = await import("@/gestao/lib/integrations/fiscal/danfse.server");
    // O acervo traz notas emitidas pela pousada e notas de terceiros: a faixa com a nossa logomarca só nas emitidas.
    const pdf = await renderDanfse(await parseDanfse(source.xml,
      { key: source.key, cancelled: source.cancelled }), { brandStrip: source.issuedByCompany === true });
    return new Response(new Uint8Array(pdf), { headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="nfse-adn-${nsu}.pdf"`,
    } });
  } catch {
    return new Response("Não foi possível preparar o PDF desta nota.", { status: 503, headers });
  }
}
