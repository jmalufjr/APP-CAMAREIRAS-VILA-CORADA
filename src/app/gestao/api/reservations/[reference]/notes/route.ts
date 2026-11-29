import type { NextRequest } from "next/server";
import { requestHasDirectorSession, requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getReservationNotesPanel, reservationNotesErrorMessage } from "@/gestao/lib/integrations/fiscal/nfce-reservation-notes.server";
import { fiscalFailure, fiscalOk } from "@/gestao/lib/integrations/fiscal/nfce-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Resumo das notas de uma reserva para o painel "Notas fiscais": a nota de hospedagem e cada conta de consumo
 * com a prévia e a situação da sua nota. Só lê. canIssue diz se quem está logado pode emitir, consultar e cancelar.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  if (!requestHasDirectorSession(request)) return fiscalFailure("UNAUTHENTICATED", "Sua sessão terminou. Entre de novo para continuar.", 401);
  const { reference } = await params;
  try {
    const [panel, canIssue] = await Promise.all([getReservationNotesPanel(reference), canStartFiscalSync(requestSessionIdentity(request))]);
    // O XML da nota de hospedagem só baixa para administrador da área fiscal: quem não é não recebe o caminho.
    return fiscalOk({ canIssue, ...panel, lodging: canIssue ? panel.lodging : { ...panel.lodging, xmlHref: null } });
  } catch (error) {
    const { code, message, status } = reservationNotesErrorMessage(error);
    return fiscalFailure(code, message, status);
  }
}
