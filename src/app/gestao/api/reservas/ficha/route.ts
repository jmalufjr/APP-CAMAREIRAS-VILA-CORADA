import type { NextRequest } from "next/server";
import { clientsAccess, clientsBody, clientsFailure, clientsJson } from "@/gestao/lib/clients/clients-route.server";
import { isGuestFormDays, type GuestFormDays } from "@/gestao/lib/guest-form/guest-form";
import { guestFormUnavailable } from "@/gestao/lib/guest-form/guest-form-route.server";
import { guestFormLinkForScreen, reviewGuestForm, setGuestFormLink } from "@/gestao/lib/guest-form/guest-form.server";
import { getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
/**
 * Link da ficha do hóspede de uma reserva. Corpo:
 *  - { action: "issue" | "reactivate", reference, days, revision } — gera (código novo) ou reabre o link;
 *  - { action: "deactivate", reference, revision } — fecha o link;
 *  - { action: "review", submissionId, reviewed } — marca (ou desmarca) a ficha recebida como conferida.
 * A reserva é conferida na Stays (o id dela nunca vem do navegador).
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request);
  if (!body) return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  const actor = access.identity.username;

  if (body.action === "review") {
    if (typeof body.submissionId !== "string" || typeof body.reviewed !== "boolean") return clientsFailure("INVALID_INPUT", "Pedido inválido.", 400);
    const result = await reviewGuestForm(body.submissionId, body.reviewed, actor);
    if (result.state === "saved") return clientsJson({ ok: true });
    if (result.state === "not_found") return clientsFailure("NOT_FOUND", "Ficha não encontrada.", 404);
    return guestFormUnavailable(result.state);
  }

  const action = body.action;
  if (action !== "issue" && action !== "reactivate" && action !== "deactivate") return clientsFailure("INVALID_INPUT", "Pedido inválido.", 400);
  const reference = typeof body.reference === "string" ? body.reference : "";
  const revision = body.revision === null ? null : typeof body.revision === "number" && Number.isInteger(body.revision) ? body.revision : undefined;
  const days: GuestFormDays | null = action === "deactivate" ? 7 : isGuestFormDays(body.days) ? body.days : null;
  if (!REFERENCE.test(reference) || revision === undefined || days === null) return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página.", 400);
  const stays = await getStaysReservationDetail(reference).catch(() => null);
  if (stays?.state !== "connected") return clientsFailure("STAYS_UNAVAILABLE", "Não deu para confirmar a reserva na Stays agora. Tente de novo em instantes.", 503);
  const result = await setGuestFormLink({ externalId: stays.detail.externalId, reference: stays.detail.reference, action, days, revision, actor });
  switch (result.state) {
    case "saved": return clientsJson({ ok: true, link: guestFormLinkForScreen(result.link, request.nextUrl.origin) });
    case "changed": return clientsFailure("GUEST_FORM_LINK_CHANGED", "O link foi alterado por outra pessoa. Recarregue a página.", 409);
    case "invalid": return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página.", 400);
    default: return guestFormUnavailable(result.state);
  }
}
