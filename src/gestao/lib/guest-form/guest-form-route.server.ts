import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { GUEST_FORM_PENDING_MESSAGE, GUEST_FORM_UNAVAILABLE_MESSAGE } from "./guest-form";

/** Respostas das rotas da ficha: sempre { ok, ... }, sem cache, com a frase pronta para a tela. */
export const guestFormJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export const guestFormFailure = (code: string, message: string, status: number, field?: string) =>
  guestFormJson(field ? { ok: false, code, message, field } : { ok: false, code, message }, status);
export const guestFormUnavailable = (state: "missing" | "unavailable") => state === "missing"
  ? guestFormFailure("GUEST_FORM_PENDING", GUEST_FORM_PENDING_MESSAGE, 503)
  : guestFormFailure("GUEST_FORM_UNAVAILABLE", GUEST_FORM_UNAVAILABLE_MESSAGE, 503);

/** Pedido feito pela própria página (navegador manda Origin em todo POST): outro site não envia ficha em nome do hóspede. */
export const sameOrigin = (request: NextRequest) => request.headers.get("origin") === request.nextUrl.origin;

/**
 * Limite simples por endereço (memória da instância): segura repetição automática na página pública. O banco tem
 * os limites de verdade (link fecha ao enviar; no máximo 20 envios por link).
 */
const buckets = new Map<string, { count: number; resetAt: number }>();
export function guestFormRateLimited(request: NextRequest, scope: string, limit: number, windowMs = 60_000): boolean {
  const ip = (request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "local").trim().slice(0, 64);
  const key = `${scope}:${ip}`;
  const now = Date.now();
  if (buckets.size > 5000) for (const [entry, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(entry);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}
