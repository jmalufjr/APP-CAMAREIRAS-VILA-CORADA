import type { NextRequest } from "next/server";
import { importNotesBatch, importStaysBatch, type ImportPeriod, type StaysCursor } from "@/gestao/lib/clients/clients-import.server";
import { clientsAccess, clientsBody, clientsFailure, clientsJson, clientsUnavailable } from "@/gestao/lib/clients/clients-route.server";
import type { PendingNotesCursor } from "@/gestao/lib/clients/clients.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Um lote da importação do cadastro de clientes (ver clients-import.server). Corpo:
 *   { etapa: "stays", periodo: "full" | "recent", cursor?: { month, skip } }  reservas da Stays
 *   { etapa: "notas", cursor?: { kind, after } }                               notas já emitidas
 * A resposta traz o cursor do próximo lote (null = etapa terminada) e quanto entrou. Só para quem pode alterar o
 * cadastro de clientes.
 */
export async function POST(request: NextRequest) {
  const access = clientsAccess(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await clientsBody(request, 1000);
  const invalid = () => clientsFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  if (!body) return invalid();

  if (body.etapa === "stays") {
    const period: ImportPeriod | null = body.periodo === "full" || body.periodo === "recent" ? body.periodo : null;
    const cursor = body.cursor === undefined || body.cursor === null ? null
      : isRecord(body.cursor) && typeof body.cursor.month === "string" && typeof body.cursor.skip === "number"
        ? { month: body.cursor.month, skip: body.cursor.skip } satisfies StaysCursor : undefined;
    if (!period || cursor === undefined) return invalid();
    const result = await importStaysBatch(period, cursor);
    switch (result.state) {
      case "done": case "next": return clientsJson({ ok: true, ...result });
      case "invalid": return invalid();
      case "stays_unavailable": return clientsFailure("STAYS_UNAVAILABLE", "A Stays não respondeu agora. Espere um pouco e continue a importação de onde parou.", 503);
      default: return clientsUnavailable(result.state);
    }
  }

  if (body.etapa === "notas") {
    const cursor = body.cursor === undefined || body.cursor === null ? null
      : isRecord(body.cursor) && (body.cursor.kind === "lodging" || body.cursor.kind === "consumption") && (body.cursor.after === null || typeof body.cursor.after === "string")
        ? { kind: body.cursor.kind, after: body.cursor.after } satisfies PendingNotesCursor : undefined;
    if (cursor === undefined) return invalid();
    const result = await importNotesBatch(cursor, access.identity.username);
    switch (result.state) {
      case "done": case "next": return clientsJson({ ok: true, ...result });
      case "invalid": return invalid();
      default: return clientsUnavailable(result.state);
    }
  }
  return invalid();
}
