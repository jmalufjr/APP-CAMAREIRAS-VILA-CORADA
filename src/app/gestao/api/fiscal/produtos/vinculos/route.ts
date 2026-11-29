import type { NextRequest } from "next/server";
import { fiscalAdmin, fiscalBody, fiscalFailure, fiscalOk } from "@/gestao/lib/integrations/fiscal/nfce-route.server";
import {
  ProductMapError, approveProductLink, listProductLinks, productMapErrorMessage, removeProductLink,
} from "@/gestao/lib/integrations/fiscal/product-map.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function failure(error: unknown) {
  const { code, message } = productMapErrorMessage(error);
  const status = !(error instanceof ProductMapError) ? 503
    : error.code === "INVALID_INPUT" ? 400 : error.code === "PRODUCT_NOT_FOUND" || error.code === "LINK_NOT_FOUND" ? 404
    : error.code === "SOURCE_UNAVAILABLE" || error.code === "FISCAL_UNAVAILABLE" ? 503 : 409;
  return fiscalFailure(code, message, status);
}

/** Produtos reais do frigobar e do bar, com o vínculo em vigor, a situação e a sugestão por nome. */
export async function GET(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: false });
  if ("denied" in access) return access.denied;
  try {
    return fiscalOk(await listProductLinks());
  } catch (error) {
    return failure(error);
  }
}

/**
 * Aprova ou remove o vínculo de um produto. Corpo: { action: "approve" | "remove", category, productId,
 * catalogSourceRow (só no approve), expectedRevision, note? }. Nada é vinculado sem este pedido de uma pessoa.
 */
export async function POST(request: NextRequest) {
  const access = await fiscalAdmin(request, { write: true });
  if ("denied" in access) return access.denied;
  const body = await fiscalBody(request);
  if (!body || (body.action !== "approve" && body.action !== "remove")) return fiscalFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  const input = { category: body.category, productId: body.productId, expectedRevision: body.expectedRevision, note: body.note, actor: access.identity.username };
  try {
    const link = body.action === "approve" ? await approveProductLink({ ...input, catalogSourceRow: body.catalogSourceRow }) : await removeProductLink(input);
    return fiscalOk({ link });
  } catch (error) {
    return failure(error);
  }
}
