import type { NextRequest } from "next/server";
import { checkClientInput, type ClientNoteKind } from "@/gestao/lib/clients/clients";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";
import { linkClientNote, saveClient, syncReservationClients, type LinkNoteResult } from "@/gestao/lib/clients/clients.server";
import { issuedInvoiceRecipient } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { issuedNfceRecipient } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFERENCE = /^[A-Za-z0-9_-]{1,120}$/;

type NoteRecipient = { externalId: string; reference: string | null; document: string; name: string; phone: string; email: string };

/** Quem recebeu a nota, lido da PRÓPRIA nota emitida (nunca o que a tela mandou). recipient null = nota sem CPF/CNPJ. */
async function readRecipient(kind: ClientNoteKind, documentId: string):
  Promise<{ state: "ok"; recipient: NoteRecipient | null } | { state: "not_issued" } | { state: "unavailable" }> {
  if (kind === "lodging") {
    const note = await issuedInvoiceRecipient(documentId);
    if (note.state !== "issued") return note;
    const document = note.recipient.document.replace(/\D/g, "");
    return { state: "ok", recipient: /^(\d{11}|\d{14})$/.test(document)
      ? { externalId: note.externalId, reference: null, document, name: note.recipient.name, phone: note.recipient.phone ?? "", email: note.recipient.email ?? "" } : null };
  }
  const note = await issuedNfceRecipient(documentId);
  if (note.state !== "issued") return note;
  return { state: "ok", recipient: note.consumer ? { externalId: note.externalId, reference: note.reference, document: note.consumer.document,
    name: note.consumer.name ?? "", phone: note.consumer.phone ?? "", email: note.consumer.email ?? "" } : null };
}

/** O cliente que tem o CPF/CNPJ da nota: achado pelo documento ou criado com os dados da nota (telefone/e-mail tortos ficam de fora). */
async function clientForRecipient(recipient: NoteRecipient, actor: string) {
  const full = checkClientInput({ name: recipient.name, document: recipient.document, phone: recipient.phone, email: recipient.email });
  const check = full.ok ? full : checkClientInput({ name: recipient.name, document: recipient.document });
  if (!check.ok) return { state: "invalid" as const };
  return saveClient({ fields: check.value, actor });
}

/**
 * Depois de uma nota EMITIDA, a confirmação de emissão chama esta rota para guardar no cadastro de quem é a nota.
 * Corpo: { reference, kind: "lodging" | "consumption", documentId, clientId? }.
 * Quem recebeu a nota é lido da própria nota, no servidor. O cliente escolhido na tela só vale se tiver o CPF/CNPJ que
 * está na nota (o banco confere de novo); senão, vale o cliente com esse documento (achado ou criado com os dados da
 * nota). A reserva também é conferida: a nota de consumo guarda a referência; na de hospedagem, a referência tem de
 * ser da reserva da nota (quando o banco ainda não sabe, o cadastro da reserva é completado com a Stays, que confirma
 * a referência, e o vínculo é tentado de novo). Esta rota não mexe na nota nem no envio dela.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request);
  const invalid = () => clientsFailure("INVALID_INPUT", "Pedido inválido.", 400);
  if (!body || typeof body.reference !== "string" || !REFERENCE.test(body.reference)
    || (body.kind !== "lodging" && body.kind !== "consumption") || typeof body.documentId !== "string" || !UUID.test(body.documentId)) return invalid();
  const kind: ClientNoteKind = body.kind;
  const documentId = body.documentId.toLowerCase();
  const chosen = typeof body.clientId === "string" && UUID.test(body.clientId) ? body.clientId.toLowerCase() : null;
  const actor = access.identity.username;

  const read = await readRecipient(kind, documentId);
  if (read.state === "not_issued") return clientsFailure("NOTE_NOT_ISSUED", "A nota ainda não consta como emitida.", 409);
  if (read.state === "unavailable") return clientsUnavailable("unavailable");
  const recipient = read.recipient;
  if (!recipient) return clientsJson({ ok: true, linked: false, reason: "NO_RECIPIENT" });
  // Na nota de consumo vale a referência guardada na própria nota.
  const reference = recipient.reference ?? body.reference;

  async function attempt(): Promise<LinkNoteResult | { state: "client_not_saved" }> {
    const link = (clientId: string) => linkClientNote({ clientId, kind, documentId, reference, taxId: recipient!.document, actor });
    if (chosen) {
      const linked = await link(chosen);
      if (linked.state !== "document_mismatch" && linked.state !== "not_found") return linked;
    }
    const saved = await clientForRecipient(recipient!, actor);
    if (saved.state === "missing" || saved.state === "unavailable") return saved;
    if (saved.state !== "saved" && saved.state !== "exists") return { state: "client_not_saved" };
    return link(saved.id);
  }

  let linked = await attempt();
  if (linked.state === "reference_unknown") {
    const detail = await getStaysReservationDetail(reference).catch(() => null);
    if (detail?.state === "connected" && detail.detail.externalId === recipient.externalId) {
      await syncReservationClients(detail.detail);
      linked = await attempt();
    }
  }
  switch (linked.state) {
    case "linked": return clientsJson({ ok: true, linked: true, clientId: linked.clientId });
    case "not_issued": return clientsFailure("NOTE_NOT_ISSUED", "A nota ainda não consta como emitida.", 409);
    case "reference_unknown": return clientsJson({ ok: true, linked: false, reason: "RESERVATION_UNCONFIRMED" });
    case "document_mismatch": case "not_found": case "client_not_saved": return clientsJson({ ok: true, linked: false, reason: "CLIENT_NOT_SAVED" });
    case "invalid": return invalid();
    default: return clientsUnavailable(linked.state);
  }
}
