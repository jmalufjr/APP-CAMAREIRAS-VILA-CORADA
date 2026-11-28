import { NextRequest } from "next/server";
import { requestSessionIdentity } from "@/gestao/lib/auth/manual-transaction-request-auth.server";
import { getSiegOriginal } from "@/gestao/lib/integrations/fiscal/sieg-archive.server";

export const runtime = "nodejs";

export async function GET(request: NextRequest, context: {
  params: Promise<{ id: string; format: string }>;
}) {
  const identity = requestSessionIdentity(request);
  if (!identity?.pageAccess.includes("fiscal_documents"))
    return new Response("Acesso não autorizado.", { status: 403, headers: { "Cache-Control": "private, no-store" } });
  const { id, format } = await context.params;
  if (format !== "xml" && format !== "pdf")
    return new Response("Formato inválido.", { status: 400, headers: { "Cache-Control": "private, no-store" } });
  try {
    const bytes = await getSiegOriginal(id, format);
    if (!bytes) return new Response("Documento indisponível.", { status: 404,
      headers: { "Cache-Control": "private, no-store" } });
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": format === "pdf" ? "application/pdf" : "application/xml; charset=utf-8",
      "Content-Disposition": `${format === "pdf" ? "inline" : "attachment"}; filename="documento-fiscal-${id}.${format}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return new Response("Original temporariamente indisponível.", { status: 503,
      headers: { "Cache-Control": "private, no-store" } });
  }
}
