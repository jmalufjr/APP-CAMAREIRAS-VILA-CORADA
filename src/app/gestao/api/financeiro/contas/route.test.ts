import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ allowed: true, save: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({
  requestHasDirectorSession: () => mock.allowed,
  requestSessionIdentity: () => ({ username: "operador-sintetico" }),
}));
vi.mock("@/gestao/lib/finance/financial-accounts.server", () => ({ saveFinancialAccount: mock.save }));

import { POST } from "./route";

const account = {
  id: null, requestId: "b5c0e241-9e16-41dc-9a4a-728178a243c0", expectedRevision: 0,
  name: "Conta sintética", kind: "bank", bankCode: "001", bankName: "Banco do Brasil",
  agency: "0001", accountNumber: "12345", accountDigit: "6", accountType: "checking",
  holderName: "Titular sintético", holderDocument: "12.345.678/0001-90", pixKey: "",
  openingDate: "2026-09-01", openingBalanceCents: 0, active: true,
};
const request = (body: unknown) => new NextRequest("https://example.invalid/api/financeiro/contas", {
  method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
});

beforeEach(() => { mock.allowed = true; mock.save.mockReset(); });

describe("cadastro de contas", () => {
  it("não alcança o banco sem sessão autorizada", async () => {
    mock.allowed = false;
    expect((await POST(request(account))).status).toBe(401);
    expect(mock.save).not.toHaveBeenCalled();
  });

  it("salva sem justificativa digitada e mantém motivo de auditoria automático", async () => {
    mock.save.mockResolvedValue("5ba79d93-f581-44cc-8853-bf86b0303c1b");
    const response = await POST(request(account));
    expect(response.status).toBe(200);
    expect(mock.save).toHaveBeenCalledWith(expect.objectContaining({
      holderDocument: "12345678000190", reason: "Cadastro de conta", openingBalanceCents: 0,
    }), "operador-sintetico");
  });

  it("indica o campo incorreto sem persistir a tentativa", async () => {
    const response = await POST(request({ ...account, holderDocument: "123" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Informe CPF com 11 dígitos ou CNPJ com 14 dígitos." });
    expect(mock.save).not.toHaveBeenCalled();
  });
});
