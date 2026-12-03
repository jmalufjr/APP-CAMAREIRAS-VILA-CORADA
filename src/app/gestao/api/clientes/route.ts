import type { NextRequest } from "next/server";
import { checkClientInput } from "@/gestao/lib/clients/clients";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";
import { saveClient } from "@/gestao/lib/clients/clients.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cria ou corrige um cliente. Corpo: { id?, revision?, name, document?, passport?, phone?, email? } (document = CPF ou
 * CNPJ, com ou sem máscara). Sem id = cliente novo; se o documento já for de outro cadastro, nada é gravado e a
 * resposta traz o id dele (existing: true), para a tela usar o mesmo cliente. Os dados vão no corpo, nunca no endereço.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request);
  if (!body) return clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  const id = typeof body.id === "string" && body.id ? body.id : null;
  const revision = typeof body.revision === "number" ? body.revision : null;
  const check = checkClientInput(body);
  if (!check.ok) return clientsJson({ ok: false, code: "CLIENT_INVALID", field: check.field, message: check.message }, 400);
  const result = await saveClient({ id, revision, fields: check.value, actor: access.identity.username });
  switch (result.state) {
    case "saved": return clientsJson({ ok: true, id: result.id, revision: result.revision, created: result.created, existing: false });
    case "exists": return clientsJson({ ok: true, id: result.id, revision: result.revision, created: false, existing: true });
    case "changed": return clientsFailure("CLIENT_CHANGED", "Este cadastro foi alterado por outra pessoa. Recarregue a página e confira.", 409);
    case "duplicate": return clientsFailure("CLIENT_DUPLICATE", "Já existe outro cliente com este documento.", 409);
    case "not_found": return clientsFailure("CLIENT_NOT_FOUND", "Cliente não encontrado.", 404);
    case "invalid": return clientsFailure("CLIENT_INVALID", "Confira os dados do cliente.", 400);
    default: return clientsUnavailable(result.state);
  }
}
