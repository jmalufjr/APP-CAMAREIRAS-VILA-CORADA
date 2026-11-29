import type { NextRequest } from "next/server";
import { queryNfce } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 60;

/** "Consultar resultado": pergunta à SEFAZ pela nota e atualiza a situação. Nunca envia nem reenvia. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const { id } = await params;
  try {
    return fiscalOk(await queryNfce(id, access.identity.username));
  } catch (error) {
    return nfceFailure(error);
  }
}
