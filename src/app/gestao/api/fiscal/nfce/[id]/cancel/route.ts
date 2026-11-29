import type { NextRequest } from "next/server";
import { cancelNfce } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk, nfceFailure } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Cancela uma nota de consumo emitida. O motivo (15 a 255 caracteres) vai para a SEFAZ junto com o pedido. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const { id } = await params;
  const body = await fiscalBody(request);
  if (!body || typeof body.reason !== "string") return fiscalFailure("CANCEL_REASON_INVALID", "Escreva o motivo do cancelamento com 15 a 255 caracteres.", 400);
  try {
    return fiscalOk(await cancelNfce(id, body.reason, access.identity.username));
  } catch (error) {
    return nfceFailure(error);
  }
}
