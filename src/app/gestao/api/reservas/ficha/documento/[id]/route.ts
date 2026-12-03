import { NextResponse, type NextRequest } from "next/server";
import { clientsAccess, clientsFailure } from "@/gestao/lib/clients/clients-route.server";
import { GUEST_FORM_FILE_EXTENSION } from "@/gestao/lib/guest-form/guest-form";
import { guestFormUnavailable } from "@/gestao/lib/guest-form/guest-form-route.server";
import { guestFormDocument } from "@/gestao/lib/guest-form/guest-form.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Documento anexado à ficha (decifrado na hora). Sempre como download, nunca aberto como página. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = clientsAccess(request, { write: false });
  if ("denied" in access) return access.denied;
  const { id } = await params;
  const result = await guestFormDocument(id);
  if (result.state === "not_found") return clientsFailure("NOT_FOUND", "Documento não encontrado.", 404);
  if (result.state !== "ready") return guestFormUnavailable(result.state);
  const name = `documento-reserva-${result.reference.replace(/[^A-Za-z0-9_-]/g, "")}.${GUEST_FORM_FILE_EXTENSION[result.mime]}`;
  return new NextResponse(new Uint8Array(result.bytes), { headers: {
    "Content-Type": result.mime,
    "Content-Disposition": `attachment; filename="${name}"`,
    "Content-Length": String(result.bytes.byteLength),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  } });
}
