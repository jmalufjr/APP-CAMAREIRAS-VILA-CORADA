import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));

import { allPageKeys } from "./app-access";
import { requestHasDirectorSession, requestSessionIdentity } from "./manual-transaction-request-auth.server";
import { createSessionToken, getBoundSessionIdentity, SESSION_COOKIE, supabaseSessionBinding } from "./session-auth.server";

const SECRET = "synthetic-session-secret";
const SB = "sb-synthetic-auth-token";
const sessao = (value: string) => [{ name: SB, value }];

describe("vínculo do cookie da área com a sessão do sistema principal", () => {
  beforeEach(() => { vi.stubEnv("APP_SESSION_SECRET", SECRET); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("o resumo depende só dos cookies sb-*-auth-token (e pedaços), do valor e do segredo", () => {
    const base = supabaseSessionBinding(sessao("a"), SECRET);
    expect(base).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(supabaseSessionBinding(sessao("a"), SECRET)).toBe(base);
    expect(supabaseSessionBinding(sessao("b"), SECRET)).not.toBe(base);
    expect(supabaseSessionBinding(sessao("a"), "outro-segredo")).not.toBe(base);
    // outros cookies não entram na conta
    expect(supabaseSessionBinding([...sessao("a"), { name: "vila_session", value: "x" }, { name: "tema", value: "escuro" },
      { name: `${SB}-code-verifier`, value: "y" }], SECRET)).toBe(base);
    // pedaços: ordem não importa, conteúdo importa
    const pedacos = supabaseSessionBinding([{ name: `${SB}.0`, value: "a" }, { name: `${SB}.1`, value: "b" }], SECRET);
    expect(supabaseSessionBinding([{ name: `${SB}.1`, value: "b" }, { name: `${SB}.0`, value: "a" }], SECRET)).toBe(pedacos);
    expect(pedacos).not.toBe(base);
    // pedaço apagado (valor vazio) conta como ausente
    expect(supabaseSessionBinding([...sessao("a"), { name: `${SB}.0`, value: "" }], SECRET)).toBe(base);
    // sem sessão principal, ou sem segredo: não há resumo
    expect(supabaseSessionBinding([], SECRET)).toBeNull();
    expect(supabaseSessionBinding(sessao(""), SECRET)).toBeNull();
    expect(supabaseSessionBinding([{ name: "vila_session", value: "x" }], SECRET)).toBeNull();
    expect(supabaseSessionBinding(sessao("a"), undefined)).toBeNull();
  });

  it("o resumo não revela o valor do cookie de sessão", () => {
    const valor = "valor-secreto-do-token";
    const resumo = supabaseSessionBinding(sessao(valor), SECRET)!;
    expect(resumo).not.toContain(valor);
    expect(Buffer.from(resumo, "base64url").toString("latin1")).not.toContain(valor);
  });

  const token = (identity: Partial<Parameters<typeof createSessionToken>[1] & object> = {}, now = Date.now()) => createSessionToken(SECRET, {
    username: "joao:admin@example.test", pageAccess: allPageKeys, joao: true, binding: supabaseSessionBinding(sessao("admin"), SECRET)!, ...identity,
  }, now, 900);
  const cookies = (area: string, sb = "admin") => [{ name: SESSION_COOKIE, value: area }, ...sessao(sb)];

  it("getBoundSessionIdentity só aceita cookie marcado, dentro da validade e preso à sessão principal do pedido", () => {
    expect(getBoundSessionIdentity(cookies(token()), SECRET)?.username).toBe("joao:admin@example.test");
    // outra pessoa logada no mesmo navegador
    expect(getBoundSessionIdentity(cookies(token(), "camareira"), SECRET)).toBeNull();
    // saiu do sistema principal
    expect(getBoundSessionIdentity([{ name: SESSION_COOKIE, value: token() }], SECRET)).toBeNull();
    // sem a marca (login próprio antigo de 8 h) e token antigo de duas partes
    expect(getBoundSessionIdentity(cookies(createSessionToken(SECRET, { username: "operador", pageAccess: allPageKeys })), SECRET)).toBeNull();
    expect(getBoundSessionIdentity(cookies(createSessionToken(SECRET, Date.now(), 60)), SECRET)).toBeNull();
    // com a marca, sem vínculo (versão anterior desta mudança)
    expect(getBoundSessionIdentity(cookies(token({ binding: undefined })), SECRET)).toBeNull();
    // vencido
    expect(getBoundSessionIdentity(cookies(token({}, Date.now() - 16 * 60 * 1000)), SECRET)).toBeNull();
    // segredo errado ou ausente
    expect(getBoundSessionIdentity(cookies(token()), "outro-segredo")).toBeNull();
    expect(getBoundSessionIdentity([], SECRET)).toBeNull();
  });

  it("a segunda trava das rotas (requestSessionIdentity / requestHasDirectorSession) usa a mesma regra", () => {
    const pedido = (area: string, sb: string | null = "admin", path = "/gestao/api/financeiro/contas") => new NextRequest(`https://production.example.test${path}`, {
      headers: { cookie: [`${SESSION_COOKIE}=${area}`, sb === null ? null : `${SB}=${sb}`].filter(Boolean).join("; ") },
    });
    expect(requestSessionIdentity(pedido(token()))?.username).toBe("joao:admin@example.test");
    expect(requestHasDirectorSession(pedido(token()))).toBe(true);
    for (const recusado of [
      pedido(token(), "camareira"),
      pedido(token(), null),
      pedido(createSessionToken(SECRET, { username: "operador", pageAccess: allPageKeys })),
      pedido(createSessionToken(SECRET, Date.now(), 60)),
      pedido(token({ binding: undefined })),
    ]) {
      expect(requestSessionIdentity(recusado)).toBeNull();
      expect(requestHasDirectorSession(recusado)).toBe(false);
    }
    // a permissão por página continua valendo
    expect(requestHasDirectorSession(pedido(token({ pageAccess: ["reservations"] })))).toBe(false);
    expect(requestHasDirectorSession(pedido(token({ pageAccess: ["reservations"] }), "admin", "/gestao/api/reservations/map"))).toBe(true);
  });
});
