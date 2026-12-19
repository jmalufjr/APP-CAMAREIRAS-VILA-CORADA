import type { NextRequest } from "next/server";
import { fiscalAdmin, fiscalFailure, fiscalOk } from "@/gestao/lib/integrations/fiscal/nfce-route.server";
import { applyExternalNoteLinks, attachExternalNoteByNumber, previewExternalNoteLinks } from "@/gestao/lib/integrations/fiscal/external-notes.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Notas de hospedagem emitidas fora do sistema (marcação "EMITIDA-EXTERNA" nas reservas com check-out até 30/11/2026).
 *   GET  /gestao/api/fiscal/notas-externas  prévia: que nota do acervo do portal nacional casa com cada reserva, e o que
 *                                            ficou sem casar (nada é gravado).
 *   POST /gestao/api/fiscal/notas-externas  grava os vínculos achados agora; depois disso a reserva abre o PDF e o XML.
 *        com { reference, number }: liga à reserva a NFS-e desse número que está no portal sem reserva (escolha de uma
 *        pessoa; vale também para a reserva cuja nota do sistema foi cancelada por duplicidade com essa).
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
  const body = await request.json().catch(() => null) as { reference?: unknown; number?: unknown } | null;
  if (body && (body.reference !== undefined || body.number !== undefined)) {
    if (typeof body.reference !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(body.reference) || typeof body.number !== "string" || !/^\d{1,20}$/.test(body.number))
      return fiscalFailure("INVALID_INPUT", "Informe o código da reserva e o número da NFS-e.", 400);
    try {
      return fiscalOk({ linked: await attachExternalNoteByNumber(body.reference, body.number, access.identity.username) });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages: Record<string, string> = {
        EXTERNAL_NOTE_NOT_FOUND: "Essa NFS-e não está no acervo do portal nacional (ou está cancelada). Nada foi ligado.",
        EXTERNAL_NOTE_LINK_EXISTS: "Essa NFS-e já está ligada a uma reserva, ou é uma nota do próprio sistema. Nada foi ligado.",
        INVOICE_LOCKED: "A nota desta reserva está emitida pelo sistema ou em andamento: não dá para ligar outra. Nada foi ligado.",
      };
      return fiscalFailure(messages[code] ? code : "UNAVAILABLE", messages[code] ?? "Não foi possível ligar a nota agora. Nada foi alterado; tente de novo em instantes.", messages[code] ? 409 : 503);
    }
  }
  try {
    return fiscalOk({ saved: await applyExternalNoteLinks(access.identity.username) });
  } catch {
    return fiscalFailure("UNAVAILABLE", "Não foi possível gravar os vínculos. Nada foi alterado; tente de novo em instantes.", 503);
  }
}
