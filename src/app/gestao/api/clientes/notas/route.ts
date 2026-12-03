import type { NextRequest } from "next/server";
import type { ClientNoteKind } from "@/gestao/lib/clients/clients";
import { attachIssuedNote } from "@/gestao/lib/clients/client-notes.server";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFERENCE = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * Depois de uma nota EMITIDA, a confirmação de emissão chama esta rota para guardar no cadastro de quem é a nota.
 * Corpo: { reference, kind: "lodging" | "consumption", documentId, clientId? }.
 * Quem recebeu a nota é lido da própria nota, no servidor (ver attachIssuedNote). O cliente escolhido na tela só vale
 * se tiver o CPF/CNPJ que está na nota. Esta rota não mexe na nota nem no envio dela.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request);
  const invalid = () => clientsFailure("INVALID_INPUT", "Pedido inválido.", 400);
  if (!body || typeof body.reference !== "string" || !REFERENCE.test(body.reference)
    || (body.kind !== "lodging" && body.kind !== "consumption") || typeof body.documentId !== "string" || !UUID.test(body.documentId)) return invalid();
  const kind: ClientNoteKind = body.kind;
  const chosen = typeof body.clientId === "string" && UUID.test(body.clientId) ? body.clientId.toLowerCase() : null;

  const result = await attachIssuedNote({ kind, documentId: body.documentId.toLowerCase(), reference: body.reference, chosen, actor: access.identity.username });
  switch (result.state) {
    case "linked": return clientsJson({ ok: true, linked: true, clientId: result.clientId });
    case "no_recipient": return clientsJson({ ok: true, linked: false, reason: "NO_RECIPIENT" });
    case "not_issued": return clientsFailure("NOTE_NOT_ISSUED", "A nota ainda não consta como emitida.", 409);
    case "reservation_unconfirmed": return clientsJson({ ok: true, linked: false, reason: "RESERVATION_UNCONFIRMED" });
    case "client_not_saved": return clientsJson({ ok: true, linked: false, reason: "CLIENT_NOT_SAVED" });
    case "invalid": return invalid();
    default: return clientsUnavailable(result.state);
  }
}
