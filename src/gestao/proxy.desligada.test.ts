import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));

// As fábricas abaixo só rodam se o módulo for de fato importado. Com a área desligada, nenhuma pode rodar.
const loaded = vi.hoisted(() => ({ supabaseSsr: false, joaoSession: false }));
vi.mock("@supabase/ssr", () => {
  loaded.supabaseSsr = true;
  return { createServerClient: () => { throw new Error("não deveria ser chamado"); } };
});
vi.mock("./lib/auth/joao-session.server", () => {
  loaded.joaoSession = true;
  return { readJoaoSession: async () => { throw new Error("não deveria ser chamado"); } };
});

import { gestaoProxy } from "./proxy";

describe("área /gestao desligada", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("responde 404/204 sem importar nada do Supabase nem a leitura da sessão principal", async () => {
    for (const valor of [undefined, "false", "TRUE"]) {
      vi.stubEnv("GESTAO_ENABLED", valor);
      for (const path of ["", "/login", "/reservas", "/api/auth/login", "/api/lotes"]) {
        for (const method of ["GET", "POST"]) {
          expect((await gestaoProxy(new NextRequest(`https://production.example.test/gestao${path}`, { method }))).status).toBe(404);
        }
      }
      expect((await gestaoProxy(new NextRequest("https://production.example.test/gestao/api/fiscal/sync"))).status).toBe(204);
      expect((await gestaoProxy(new NextRequest("https://production.example.test/gestao/api/fiscal/coletar"))).status).toBe(204);
    }
    expect(loaded).toEqual({ supabaseSsr: false, joaoSession: false });
  });

  it("controle do próprio teste: com a área ligada a leitura da sessão principal é importada", async () => {
    vi.stubEnv("GESTAO_ENABLED", "true");
    // a fábrica simulada lança erro; o proxy responde 404, mas o import aconteceu
    expect((await gestaoProxy(new NextRequest("https://production.example.test/gestao/reservas"))).status).toBe(404);
    expect(loaded.joaoSession).toBe(true);
  });
});
