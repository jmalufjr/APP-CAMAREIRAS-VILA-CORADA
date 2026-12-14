import type { NextRequest } from "next/server";
import { fiscalAdmin, fiscalFailure, fiscalOk } from "@/gestao/lib/integrations/fiscal/nfce-route.server";
import { applyExternalNoteLinks, previewExternalNoteLinks } from "@/gestao/lib/integrations/fiscal/external-notes.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Notas de hospedagem emitidas fora do sistema (marcação "EMITIDA-EXTERNA" nas reservas com check-out até 30/11/2026).
 *   GET  /gestao/api/fiscal/notas-externas  prévia: que nota do acervo do portal nacional casa com cada reserva, e o que
 *                                            ficou sem casar (nada é gravado).
 *   POST /gestao/api/fiscal/notas-externas  grava os vínculos achados agora; depois disso a reserva abre o PDF e o XML.
 * Só administrador da área fiscal; o POST só da própria origem.
 */
export async function GET(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  try {
    return fiscalOk(await previewExternalNoteLinks());
  } catch {
    return fiscalFailure("UNAVAILABLE", "Não foi possível ler as notas do portal agora. Tente de novo em instantes.", 503);
  }
}
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  try {
    return fiscalOk({ saved: await applyExternalNoteLinks(access.identity.username) });
  } catch {
    return fiscalFailure("UNAVAILABLE", "Não foi possível gravar os vínculos. Nada foi alterado; tente de novo em instantes.", 503);
  }
}
