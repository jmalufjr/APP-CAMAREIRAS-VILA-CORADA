import type { NextRequest } from "next/server";
import { getNfcePdf } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { FISCAL_HEADERS, fiscalAdmin, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** PDF da nota de consumo (DANFE), gerado na hora a partir do XML guardado. ?download=1 baixa em vez de abrir. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  const { id } = await params;
  try {
    const { pdf, filename } = await getNfcePdf(id);
    const disposition = request.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(new Uint8Array(pdf), { headers: { ...FISCAL_HEADERS, "X-Frame-Options": "SAMEORIGIN",
      "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="${filename}"` } });
  } catch (error) {
    return nfceFailure(error);
  }
}
