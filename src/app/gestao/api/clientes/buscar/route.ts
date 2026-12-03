import type { NextRequest } from "next/server";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";
import { listClients } from "@/gestao/lib/clients/clients.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Busca de clientes. Corpo: { busca?, reserva? }. busca = parte do nome ou o CPF/CNPJ/telefone COMPLETO (só o valor exato); reserva =
 * código da reserva (só os clientes dela). POST de propósito: o CPF digitado na busca não fica em endereço nenhum.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: false });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request, 1000);
  if (!body || (body.busca !== undefined && typeof body.busca !== "string") || (body.reserva !== undefined && typeof body.reserva !== "string"))
    return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  const reference = typeof body.reserva === "string" && body.reserva ? body.reserva : null;
  const result = await listClients({ search: body.busca, reference, limit: reference ? 40 : 30, withActivity: !reference });
  if (result.state !== "ready") return clientsUnavailable(result.state);
  return clientsJson({ ok: true, clients: result.clients, truncated: result.truncated, ...(result.incomplete ? { incomplete: true } : {}) });
}
