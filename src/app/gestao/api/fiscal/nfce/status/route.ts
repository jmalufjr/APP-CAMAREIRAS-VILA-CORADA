import type { NextRequest } from "next/server";
import { getNfceServiceStatus, nfceIssuanceReadiness } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { fiscalAdmin, fiscalFailure, fiscalOk } from "@/gestao/lib/integrations/fiscal/nfce-route.server";
import type { NfceServiceState } from "@/gestao/lib/integrations/fiscal/nfce/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LABELS: Record<NfceServiceState, string> = {
  online: "O serviço da SEFAZ para notas de consumo está funcionando.",
  paused: "O serviço da SEFAZ para notas de consumo está parado no momento. Tente mais tarde.",
  offline: "O serviço da SEFAZ para notas de consumo está fora do ar, sem previsão de volta.",
  unreachable: "Não foi possível falar com a SEFAZ agora.",
  unconfigured: "A emissão de notas de consumo ainda não está configurada no servidor.",
};

/** Sonda de conexão com a SEFAZ (notas de consumo) e o que falta no servidor para emitir. Não emite nada. */
export async function GET(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  try {
    const status = await getNfceServiceStatus();
    const readiness = nfceIssuanceReadiness();
    return fiscalOk({ status, label: LABELS[status.state], issuance: readiness });
  } catch {
    return fiscalFailure("FISCAL_UNAVAILABLE", "Não foi possível verificar a conexão agora. Tente de novo em instantes.", 503);
  }
}
