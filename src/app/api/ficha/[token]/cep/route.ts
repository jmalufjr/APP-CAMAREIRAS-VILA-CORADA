import type { NextRequest } from "next/server";
import { gestaoEnabled } from "@/gestao/lib/flag";
import { BRAZIL_STATES, cepDigits, cleanFormText, isGuestFormToken } from "@/gestao/lib/guest-form/guest-form";
import { guestFormFailure, guestFormJson, guestFormRateLimited, sameOrigin } from "@/gestao/lib/guest-form/guest-form-route.server";
import { openGuestForm } from "@/gestao/lib/guest-form/guest-form.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Address = { street: string; district: string; city: string; state: string };

/** Endereço do CEP (ViaCEP; fora do ar, BrasilAPI). Só para preencher a ficha: o hóspede confere e corrige. */
async function lookup(cep: string): Promise<Address | null> {
  const sources: { url: string; read: (body: Record<string, unknown>) => Address | null }[] = [
    { url: `https://viacep.com.br/ws/${cep}/json/`, read: body => body.erro ? null
      : { street: String(body.logradouro ?? ""), district: String(body.bairro ?? ""), city: String(body.localidade ?? ""), state: String(body.uf ?? "") } },
    { url: `https://brasilapi.com.br/api/cep/v1/${cep}`, read: body => typeof body.city !== "string" ? null
      : { street: String(body.street ?? ""), district: String(body.neighborhood ?? ""), city: String(body.city ?? ""), state: String(body.state ?? "") } },
  ];
  for (const source of sources) {
    try {
      const response = await fetch(source.url, { signal: AbortSignal.timeout(4000), cache: "no-store", headers: { Accept: "application/json" } });
      if (response.status === 404 || response.status === 400) continue;
      if (!response.ok) continue;
      const body: unknown = await response.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) continue;
      const found = source.read(body as Record<string, unknown>);
      if (found) return found;
    } catch {
      // tenta a próxima
    }
  }
  return null;
}

/** POST { cep } → { ok, found, street, district, city, state }. Só com um link de ficha aberto. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!gestaoEnabled()) return guestFormFailure("NOT_FOUND", "Página não encontrada.", 404);
  const { token } = await params;
  if (!isGuestFormToken(token) || !sameOrigin(request)) return guestFormFailure("FORBIDDEN", "Pedido inválido.", 403);
  if (guestFormRateLimited(request, "cep", 20)) return guestFormFailure("RATE_LIMITED", "Muitas buscas seguidas. Preencha o endereço à mão.", 429);
  let cep = "";
  try {
    const text = await request.text();
    if (text.length <= 200) cep = cepDigits((JSON.parse(text) as { cep?: unknown }).cep);
  } catch {
    cep = "";
  }
  if (cep.length !== 8) return guestFormFailure("CEP_INVALID", "Confira o CEP (8 números).", 400, "cep");
  const open = await openGuestForm(token);
  if (open.state !== "open") return guestFormFailure("GUEST_FORM_CLOSED", "Este link não está aberto.", 403);
  const found = await lookup(cep);
  if (!found) return guestFormJson({ ok: true, found: false });
  const state = cleanFormText(found.state, 2).toUpperCase();
  return guestFormJson({ ok: true, found: true, street: cleanFormText(found.street, 120), district: cleanFormText(found.district, 80),
    city: cleanFormText(found.city, 80), state: BRAZIL_STATES.includes(state as typeof BRAZIL_STATES[number]) ? state : "" });
}
