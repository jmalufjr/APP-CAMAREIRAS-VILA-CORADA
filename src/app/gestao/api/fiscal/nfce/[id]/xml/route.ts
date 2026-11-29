import type { NextRequest } from "next/server";
import { getNfceXml } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { FISCAL_HEADERS, fiscalAdmin, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** XML da nota de consumo, para guardar ou mandar à contabilidade. ?tipo=cancelamento baixa o XML do cancelamento. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  const { id } = await params;
  try {
    const { xml, filename } = await getNfceXml(id, request.nextUrl.searchParams.get("tipo") === "cancelamento" ? "cancellation" : "note");
    return new Response(xml, { headers: { ...FISCAL_HEADERS, "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"` } });
  } catch (error) {
    return nfceFailure(error);
  }
}
