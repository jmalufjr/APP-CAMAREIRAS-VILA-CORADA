import type { NextRequest } from "next/server";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";
import { getClientContact } from "@/gestao/lib/clients/clients.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * O cliente escolhido na confirmação da nota: nome, CPF/CNPJ, telefone e e-mail inteiros, para preencher "Quem recebe
 * a nota". Corpo: { id }. Um cliente por vez (a lista e a busca só mostram o documento em parte). POST de propósito:
 * nada no endereço.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: false });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request, 200);
  if (!body || typeof body.id !== "string") return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  const result = await getClientContact(body.id);
  if (result.state === "not_found") return clientsFailure("CLIENT_NOT_FOUND", "Cliente não encontrado.", 404);
  if (result.state !== "ready") return clientsUnavailable(result.state);
  return clientsJson({ ok: true, client: result.client });
}
