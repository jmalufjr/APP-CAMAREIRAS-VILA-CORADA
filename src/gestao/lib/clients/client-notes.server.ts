import "server-only";
import { issuedInvoiceRecipient } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { issuedNfceRecipient } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { checkClientInput, type ClientNoteKind } from "./clients";
import { linkClientNote, saveClient, syncReservationClients, type LinkNoteResult } from "./clients.server";

/**
 * Guardar no cadastro de quem é uma nota JÁ EMITIDA. Usado logo depois da emissão (rota /api/clientes/notas) e pela
 * importação das notas que já existiam. Quem recebeu a nota é lido da PRÓPRIA nota, no servidor (nunca o que a tela
 * mandou); nenhum dado pessoal vai para log.
 */

type NoteRecipient = { externalId: string; reference: string | null; document: string; name: string; phone: string; email: string };

/** Quem recebeu a nota, lido da nota emitida. recipient null = nota sem CPF/CNPJ (não entra no cadastro). */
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

export type AttachNoteResult =
  | { state: "linked"; clientId: string }
  | { state: "no_recipient" | "not_issued" | "reservation_unconfirmed" | "client_not_saved" | "invalid" }
  | { state: "missing" | "unavailable" };

/**
 * Vincula a nota ao cliente. chosen = o cliente escolhido na confirmação: só vale se tiver o CPF/CNPJ que está na nota
 * (o banco confere de novo); senão, vale o cliente com esse documento (achado ou criado com os dados da nota).
 * reference = a reserva (na nota de consumo vale a guardada na própria nota). askStays = quando o banco ainda não
 * liga a nota de hospedagem a essa reserva, completa o cadastro da reserva com a Stays (que confirma a referência) e
 * tenta de novo.
 */
export async function attachIssuedNote(input: { kind: ClientNoteKind; documentId: string; reference: string | null; chosen?: string | null;
  actor: string; askStays?: boolean }): Promise<AttachNoteResult> {
  const read = await readRecipient(input.kind, input.documentId);
  if (read.state !== "ok") return read;
  const recipient = read.recipient;
  if (!recipient) return { state: "no_recipient" };
  const reference = recipient.reference ?? input.reference;
  if (!reference) return { state: "reservation_unconfirmed" };

  async function attempt(): Promise<LinkNoteResult | { state: "client_not_saved" }> {
    const link = (clientId: string) => linkClientNote({ clientId, kind: input.kind, documentId: input.documentId, reference: reference!, taxId: recipient!.document, actor: input.actor });
    if (input.chosen) {
      const linked = await link(input.chosen);
      if (linked.state !== "document_mismatch" && linked.state !== "not_found") return linked;
    }
    const saved = await clientForRecipient(recipient!, input.actor);
    if (saved.state === "missing" || saved.state === "unavailable") return saved;
    if (saved.state !== "saved" && saved.state !== "exists") return { state: "client_not_saved" };
    return link(saved.id);
  }

  let linked = await attempt();
  if (linked.state === "reference_unknown" && input.askStays !== false) {
    const detail = await getStaysReservationDetail(reference).catch(() => null);
    if (detail?.state === "connected" && detail.detail.externalId === recipient.externalId) {
      await syncReservationClients(detail.detail);
      linked = await attempt();
    }
  }
  switch (linked.state) {
    case "linked": return linked;
    case "not_issued": return { state: "not_issued" };
    case "reference_unknown": return { state: "reservation_unconfirmed" };
    case "document_mismatch": case "not_found": case "client_not_saved": return { state: "client_not_saved" };
    case "invalid": return { state: "invalid" };
    default: return { state: linked.state };
  }
}
