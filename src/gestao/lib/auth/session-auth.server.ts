import "server-only";

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { allPageKeys, normalizePageAccess, type AppPageKey } from "./app-access";

export const SESSION_COOKIE = "vila_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
/**
 * Validade do cookie da area quando ele e emitido a partir da sessao do sistema principal (sem login proprio).
 * Curta de proposito: ao vencer, o proxy confere de novo a sessao principal; quem saiu de la perde a area em ate 15 min.
 */
export const JOAO_SESSION_TTL_SECONDS = 15 * 60;

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * `joao`: identidade emitida pelo proxy da area a partir de um administrador ativo do sistema principal.
 * `binding`: resumo assinado dos cookies de sessao do sistema principal no momento da emissao (ver supabaseSessionBinding).
 */
export type SessionIdentity = { username: string; pageAccess: readonly AppPageKey[]; readOnly?: boolean; legacy?: boolean; joao?: boolean; binding?: string };

type CookiePair = { name: string; value: string };
const SUPABASE_AUTH_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

/**
 * Resumo (HMAC) dos cookies de sessao do sistema principal (sb-...-auth-token e seus pedacos .0, .1...).
 * O cookie da area guarda este resumo; se o usuario sair do sistema principal ou outro usuario entrar no
 * mesmo navegador, os cookies mudam, o resumo deixa de bater e o cookie da area para de valer na hora.
 * Devolve null quando nao ha cookie de sessao do sistema principal no pedido.
 */
export function supabaseSessionBinding(cookies: Iterable<CookiePair>, secret: string | undefined): string | null {
  if (!secret) return null;
  const parts = [...cookies]
    .filter((cookie) => SUPABASE_AUTH_COOKIE.test(cookie.name) && cookie.value !== "")
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .sort();
  if (!parts.length) return null;
  return createHmac("sha256", secret).update(`gestao-binding\n${parts.join("\n")}`).digest("base64url");
}

/**
 * A unica identidade que a area aceita: cookie da area assinado, dentro da validade, com a marca "emitido pela
 * sessao principal" e preso aos cookies de sessao do sistema principal presentes NESTE pedido.
 * Usada pelo proxy (primeira trava) e por layout, paginas e rotas (segunda trava).
 */
export function getBoundSessionIdentity(
  cookies: Iterable<CookiePair>,
  secret: string | undefined = process.env.APP_SESSION_SECRET,
  nowMs = Date.now(),
): SessionIdentity | null {
  const all = [...cookies];
  const identity = getSessionIdentity(all.find((cookie) => cookie.name === SESSION_COOKIE)?.value, secret, process.env, nowMs);
  if (!identity || identity.joao !== true || !identity.binding) return null;
  const binding = supabaseSessionBinding(all, secret);
  return binding !== null && equal(identity.binding, binding) ? identity : null;
}

export function verifyDirectorCredentials(
  username: string,
  password: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  if (environment.APP_ACCESS_ENABLED !== "true" || !environment.APP_ACCESS_USERNAME || !environment.APP_ACCESS_PASSWORD_HASH) return false;
  const [algorithm, salt, expected] = environment.APP_ACCESS_PASSWORD_HASH.split("$");
  if (algorithm !== "scrypt" || !salt || !expected) return false;
  return equal(username.trim().toLowerCase(), environment.APP_ACCESS_USERNAME.trim().toLowerCase())
    && equal(scryptSync(password, salt, 64).toString("base64url"), expected);
}

export function configuredAdministratorIdentity(
  username: string,
  password: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): SessionIdentity | null {
  if (!verifyDirectorCredentials(username, password, environment)) return null;
  return {
    username: environment.APP_ACCESS_USERNAME!.trim().toLowerCase(),
    pageAccess: allPageKeys,
    legacy: true,
  };
}

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("base64url")}`;
}

export function verifyPassword(password: string, passwordHash: string) {
  const [algorithm, salt, expected] = passwordHash.split("$");
  return algorithm === "scrypt" && Boolean(salt) && Boolean(expected)
    && equal(scryptSync(password, salt, 64).toString("base64url"), expected);
}

export function createSessionToken(
  secret: string,
  identityOrNow: SessionIdentity | number = { username: "legacy-director", pageAccess: allPageKeys },
  nowOrTtl = Date.now(),
  ttlSeconds = SESSION_TTL_SECONDS,
) {
  // Assinatura antiga mantida somente para sessões já emitidas e testes de compatibilidade.
  if (typeof identityOrNow === "number") {
    const expiresAt = String(Math.floor(identityOrNow / 1000) + nowOrTtl);
    return `${expiresAt}.${signature(expiresAt, secret)}`;
  }
  const identity = identityOrNow;
  const nowMs = nowOrTtl;
  const payload = Buffer.from(JSON.stringify({
    e: Math.floor(nowMs / 1000) + ttlSeconds,
    u: identity.username,
    p: identity.pageAccess,
    r: identity.readOnly === true,
    ...(identity.joao === true ? { j: true } : {}),
    ...(identity.binding ? { b: identity.binding } : {}),
  })).toString("base64url");
  return `v2.${payload}.${signature(payload, secret)}`;
}

export function getSessionIdentity(
  token: string | undefined,
  secret: string | undefined,
  environment: Readonly<Record<string, string | undefined>> = process.env,
  nowMs = Date.now(),
): SessionIdentity | null {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length === 3 && parts[0] === "v2") {
    const [, payload, receivedSignature] = parts;
    if (!equal(receivedSignature, signature(payload, secret))) return null;
    try {
      const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { e?: unknown; u?: unknown; p?: unknown; r?: unknown; j?: unknown; b?: unknown };
      if (typeof decoded.e !== "number" || !Number.isSafeInteger(decoded.e) || decoded.e <= Math.floor(nowMs / 1000) || typeof decoded.u !== "string" || !Array.isArray(decoded.p)) return null;
      const pageAccess = normalizePageAccess(decoded.p.filter((value): value is string => typeof value === "string"));
      return pageAccess.length ? { username: decoded.u, pageAccess, ...(decoded.r === true ? { readOnly: true } : {}), ...(decoded.j === true ? { joao: true } : {}), ...(typeof decoded.b === "string" && decoded.b ? { binding: decoded.b } : {}) } : null;
    } catch { return null; }
  }
  // Mantém a sessão do diretor atual válida durante a migração para contas gerenciáveis.
  if (parts.length !== 2) return null;
  const [expiresAt, receivedSignature] = parts;
  const expires = Number(expiresAt);
  if (!Number.isSafeInteger(expires) || expires <= Math.floor(nowMs / 1000) || !equal(receivedSignature, signature(expiresAt, secret))) return null;
  return { username: environment.APP_ACCESS_USERNAME?.toLowerCase() || "legacy-director", pageAccess: allPageKeys, legacy: true };
}

export function verifySessionToken(token: string | undefined, secret: string | undefined, nowMs = Date.now()) {
  return getSessionIdentity(token, secret, process.env, nowMs) !== null;
}
