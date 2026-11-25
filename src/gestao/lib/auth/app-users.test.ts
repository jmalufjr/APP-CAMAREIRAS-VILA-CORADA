import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const query = vi.hoisted(() => ({ select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() }));
const from = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from }) }));

import { verifyManagedUserCredentials } from "./app-users.server";
import { hashPassword } from "./session-auth.server";

const password = "synthetic-test-password";
const row = {
  username: "synthetic-operator", display_name: "Synthetic operator", role: "operator",
  password_hash: hashPassword(password), is_active: true,
  page_access: ["reservations", "lodging_revenue", "financial_receipts", "bar_pdv"],
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://synthetic.example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service-key");
  from.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
});
afterEach(() => vi.unstubAllEnvs());

describe("login gerenciado preservado sem a antiga gestão de usuários", () => {
  it("autentica por propriedade, somente em leitura e sem expor hash", async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: { id: "synthetic-property" } })
      .mockResolvedValueOnce({ data: row });
    const result = await verifyManagedUserCredentials(" SYNTHETIC-OPERATOR ", password);
    expect(result?.pageAccess).toEqual(["reservations", "financial_receipts", "consumption"]);
    expect(result).not.toHaveProperty("password_hash");
    expect(from.mock.calls.map(([table]) => table)).toEqual(["properties", "app_users"]);
    expect(query.eq).toHaveBeenCalledWith("property_id", "synthetic-property");
    expect(query.eq).toHaveBeenCalledWith("username_normalized", "synthetic-operator");
  });

  it("marca o usuário viewer como somente leitura com todas as páginas permitidas", async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: { id: "synthetic-property" } })
      .mockResolvedValueOnce({ data: { ...row, role: "viewer", page_access: ["reservations", "consumption", "batches", "financial_accounts", "financial_receipts"] } });
    const result = await verifyManagedUserCredentials(row.username, password);
    expect(result?.readOnly).toBe(true);
    expect(result?.pageAccess).toEqual(["reservations", "consumption", "batches", "financial_accounts", "financial_receipts"]);
  });

  it.each(["inactive", "wrong-password"])("recusa acesso %s", async (scenario) => {
    query.maybeSingle.mockResolvedValueOnce({ data: { id: "synthetic-property" } })
      .mockResolvedValueOnce({ data: { ...row, is_active: scenario !== "inactive" } });
    expect(await verifyManagedUserCredentials(row.username, scenario === "wrong-password" ? "wrong" : password)).toBeNull();
  });

  it("falha fechado quando a propriedade não está disponível", async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: null });
    expect(await verifyManagedUserCredentials(row.username, password)).toBeNull();
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("não consulta banco sem configuração", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await verifyManagedUserCredentials(row.username, password)).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });
});
