import { after, type NextRequest } from "next/server";
import { gestaoEnabled } from "@/gestao/lib/flag";
import {
  cleanFileName, detectGuestFormFile, GUEST_FORM_BODY_MAX, GUEST_FORM_FILE_MAX, isGuestFormToken, parseGuestFormInput,
  type GuestFormData,
} from "@/gestao/lib/guest-form/guest-form";
import { guestFormFailure, guestFormJson, guestFormRateLimited, guestFormUnavailable, sameOrigin } from "@/gestao/lib/guest-form/guest-form-route.server";
import { linkGuestFormToClient, submitGuestForm } from "@/gestao/lib/guest-form/guest-form.server";
import { getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEXT_FIELDS = ["name", "documentType", "cpf", "passport", "email", "phone", "country", "cep", "street", "number", "complement", "district",
  "city", "state", "countryName", "addressText", "invoiceMode", "invoiceName", "invoiceDocument", "consent"] as const;
const CLOSED = "Este link não aceita mais a ficha (já foi enviada, venceu ou foi desativado). Peça um novo link à recepção.";

/**
 * Envio da ficha pelo hóspede (multipart: os campos de texto + "document", o arquivo opcional). Sem sessão: vale o
 * código do endereço. Só texto conhecido é lido; o arquivo é conferido pelos primeiros bytes; tudo vai cifrado.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!gestaoEnabled()) return guestFormFailure("NOT_FOUND", "Página não encontrada.", 404);
  const { token } = await params;
  if (!isGuestFormToken(token)) return guestFormFailure("GUEST_FORM_UNKNOWN", "Link inválido. Confira o endereço recebido.", 404);
  if (!sameOrigin(request)) return guestFormFailure("FORBIDDEN", "Envie a ficha pela página do link.", 403);
  if (guestFormRateLimited(request, "submit", 10)) return guestFormFailure("RATE_LIMITED", "Muitas tentativas seguidas. Aguarde um minuto e tente de novo.", 429);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length <= 0 || length > GUEST_FORM_BODY_MAX)
    return guestFormFailure("TOO_LARGE", "O envio ficou grande demais. O arquivo do documento pode ter até 4 MB.", 413, "file");
  if (!(request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) return guestFormFailure("INVALID_INPUT", "Pedido inválido. Atualize a página.", 400);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return guestFormFailure("INVALID_INPUT", "Pedido inválido. Atualize a página e tente de novo.", 400);
  }
  const raw: Record<string, string> = {};
  for (const key of TEXT_FIELDS) {
    const value = form.get(key);
    if (typeof value === "string") raw[key] = value.slice(0, 400);
  }
  const check = parseGuestFormInput(raw);
  if (!check.ok) return guestFormFailure("GUEST_FORM_INVALID", check.message, 400, check.field);

  let file: { mime: NonNullable<ReturnType<typeof detectGuestFormFile>>; bytes: Uint8Array } | null = null;
  let fileName: string | null = null;
  const upload = form.get("document");
  if (upload && typeof upload !== "string" && upload.size > 0) {
    if (upload.size > GUEST_FORM_FILE_MAX) return guestFormFailure("GUEST_FORM_INVALID", "O arquivo do documento pode ter até 4 MB.", 400, "file");
    const bytes = new Uint8Array(await upload.arrayBuffer());
    const mime = detectGuestFormFile(bytes);
    if (!mime) return guestFormFailure("GUEST_FORM_INVALID", "Anexe o documento em PDF, JPG ou PNG.", 400, "file");
    file = { mime, bytes };
    fileName = cleanFileName(upload.name);
  }

  const data: GuestFormData = { ...check.value, submittedAt: new Date().toISOString(), fileName };
  const result = await submitGuestForm(token, data, file);
  switch (result.state) {
    case "saved": {
      // Depois da resposta: completa o cadastro do titular com a reserva lida da Stays (melhor esforço).
      after(async () => {
        const read = await getStaysReservationDetail(result.reference).catch(() => null);
        if (read?.state === "connected" && read.detail.externalId === result.externalId) await linkGuestFormToClient(result.submissionId, read.detail, data);
      });
      return guestFormJson({ ok: true });
    }
    case "closed": return guestFormFailure("GUEST_FORM_CLOSED", CLOSED, 409);
    case "unknown": return guestFormFailure("GUEST_FORM_UNKNOWN", "Link inválido. Confira o endereço recebido.", 404);
    default: return guestFormUnavailable(result.state);
  }
}
