import type { NextRequest } from "next/server";
import { checkClientInput } from "@/gestao/lib/clients/clients";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";
import { addReservationGuest } from "@/gestao/lib/clients/clients.server";
import { getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Preenche um lugar vazio de uma reserva com uma pessoa. Corpo: { reference, name, document?, passport?, phone?,
 * email? }. A reserva (e quantas pessoas ela tem) é conferida na Stays, nunca aceita do navegador. Os dados vão no
 * corpo, nunca no endereço.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request);
  const reference = typeof body?.reference === "string" ? body.reference : "";
  if (!body || !/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  const check = checkClientInput(body);
  if (!check.ok) return clientsJson({ ok: false, code: "CLIENT_INVALID", field: check.field, message: check.message }, 400);
  const stays = await getStaysReservationDetail(reference).catch(() => null);
  if (stays?.state !== "connected") return clientsFailure("STAYS_UNAVAILABLE", "Não deu para confirmar a reserva na Stays agora. Tente de novo em instantes.", 503);
  const result = await addReservationGuest({ detail: stays.detail, fields: check.value, actor: access.identity.username });
  switch (result.state) {
    case "added": return clientsJson({ ok: true, id: result.id });
    case "full": return clientsFailure("RESERVATION_FULL", `Esta reserva já tem as ${result.slots} pessoas preenchidas. Para trocar alguém, edite o cadastro dessa pessoa.`, 409);
    case "already": return clientsJson({ ok: false, code: "CLIENT_ALREADY", field: "document", message: "Esta pessoa já está nesta reserva." }, 409);
    case "company": return clientsJson({ ok: false, code: "CLIENT_INVALID", field: "document", message: "Hóspede tem CPF (ou passaporte), não CNPJ." }, 400);
    default: return clientsUnavailable(result.state);
  }
}
