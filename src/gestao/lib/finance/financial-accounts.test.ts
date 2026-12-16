import { describe, expect, it } from "vitest";
import { accountAcceptsMethod, parseFinancialAccountInput, validateFinancialAccountInput } from "./financial-accounts";

const bank = { id: null, requestId: "b5c0e241-9e16-41dc-9a4a-728178a243c0", expectedRevision: 0,
  name: "Conta principal", kind: "bank", bankCode: "001", bankName: "Banco de teste", agency: "0001",
  accountNumber: "123", accountDigit: "0", accountType: "checking", holderName: "Titular de teste",
  holderDocument: "12345678901", pixKey: null, openingDate: "2026-09-01", openingBalanceCents: 10000,
  active: true };

describe("cadastro de contas", () => {
  it("aceita conta bancária com centavos inteiros e identidade de solicitação", () => {
    expect(parseFinancialAccountInput(bank)).toMatchObject({ id: null, bankCode: "001", openingBalanceCents: 10000, reason: "Cadastro de conta" });
  });
  it("aceita CNPJ formatado e não usa justificativa fornecida pelo navegador", () => {
    expect(parseFinancialAccountInput({ ...bank, holderDocument: "12.345.678/0001-90", reason: "texto arbitrário" }))
      .toMatchObject({ holderDocument: "12345678000190", reason: "Cadastro de conta" });
    expect(parseFinancialAccountInput({ ...bank, id: "5ba79d93-f581-44cc-8853-bf86b0303c1b" }))
      .toMatchObject({ reason: "Atualização de conta" });
  });
  it("não aceita conta sem identificadores bancários ou saldo decimal", () => {
    expect(parseFinancialAccountInput({ ...bank, agency: "" })).toBeNull();
    expect(parseFinancialAccountInput({ ...bank, openingBalanceCents: 10.5 })).toBeNull();
  });
  it("indica o campo inválido sem devolver os dados sensíveis", () => {
    expect(validateFinancialAccountInput({ ...bank, holderDocument: "123" })).toEqual({
      input: null, error: "Informe CPF com 11 dígitos ou CNPJ com 14 dígitos.",
    });
    expect(validateFinancialAccountInput({ ...bank, pixKey: "a" })).toEqual({
      input: null, error: "A chave Pix deve ter pelo menos 3 caracteres ou ficar em branco.",
    });
  });
  it("a conta do cartão só recebe cartão, e a Conta da Érika recebe qualquer método", () => {
    const methods = ["bank_transfer", "pix", "cash", "credit_card", "debit_card", "other"] as const;
    expect(methods.filter(method => accountAcceptsMethod("card", method))).toEqual(["credit_card", "debit_card"]);
    expect(methods.filter(method => accountAcceptsMethod("cash", method))).toEqual(["cash", "other"]);
    expect(methods.every(method => accountAcceptsMethod("other", method) && accountAcceptsMethod("bank", method))).toBe(true);
  });
  it("não mistura caixa e banco", () => {
    expect(parseFinancialAccountInput({ ...bank, kind: "cash" })).toBeNull();
    expect(parseFinancialAccountInput({ ...bank, kind: "other" })).toBeNull();
    expect(parseFinancialAccountInput({ ...bank, kind: "other", name: "Outros", bankCode: null, bankName: null, agency: null, accountNumber: null,
      accountDigit: null, accountType: null, holderName: null, holderDocument: null, pixKey: null })).toMatchObject({ kind: "other", name: "Outros" });
    expect(parseFinancialAccountInput({ ...bank, kind: "cash", bankCode: null, bankName: null,
      agency: null, accountNumber: null, accountDigit: null, accountType: null,
      holderName: null, holderDocument: null, pixKey: null })).not.toBeNull();
  });
});
