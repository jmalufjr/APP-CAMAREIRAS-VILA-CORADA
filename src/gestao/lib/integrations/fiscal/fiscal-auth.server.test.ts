import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionIdentity } from "@/gestao/lib/auth/session-auth.server";
vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ user: null as null | { role: string; is_active: boolean }, clients: 0 }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    state.clients += 1;
    return {
      from: (table: string) => {
        const query = {
          select: () => query, eq: () => query,
          maybeSingle: async () => ({ data: table === "properties" ? { id: "scope" } : state.user, error: null }),
        };
        return query;
      },
    };
  },
}));

import { canStartFiscalSync } from "./fiscal-auth.server";

const joao: SessionIdentity = { username: "joao:admin@example.test", pageAccess: ["fiscal_documents"], joao: true };

describe("quem pode emitir e sincronizar notas", () => {
  beforeEach(() => {
    state.user = null;
    state.clients = 0;
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
    vi.stubEnv("APP_ACCESS_ENABLED", "false");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("o administrador vindo do sistema principal pode, sem existir em app_users", async () => {
    await expect(canStartFiscalSync(joao)).resolves.toBe(true);
    expect(state.clients).toBe(0);
  });

  it("a marca não dispensa a página fiscal nem vale para somente leitura", async () => {
    await expect(canStartFiscalSync({ ...joao, pageAccess: ["reservations"] })).resolves.toBe(false);
    await expect(canStartFiscalSync({ ...joao, readOnly: true })).resolves.toBe(false);
    await expect(canStartFiscalSync(null)).resolves.toBe(false);
  });

  it("sem a marca continua valendo o cadastro da área", async () => {
    const semMarca = { ...joao, joao: undefined };
    await expect(canStartFiscalSync(semMarca)).resolves.toBe(false);
    state.user = { role: "administrator", is_active: true };
    await expect(canStartFiscalSync(semMarca)).resolves.toBe(true);
    state.user = { role: "operator", is_active: true };
    await expect(canStartFiscalSync(semMarca)).resolves.toBe(false);
  });
});
