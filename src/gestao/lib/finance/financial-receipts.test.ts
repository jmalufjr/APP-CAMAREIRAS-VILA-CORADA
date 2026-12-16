import { describe, expect, it } from "vitest";
import { agingBucket, currentFortalezaDate, isOffBankMethod, parseEditedFinancialReceiptInput, parseFinancialReceiptInput, parseNewFinancialReceiptInput, parseReceiptTransitionInput, registeredReceiptHref } from "./financial-receipts";

describe("entradas financeiras", () => {

  it("aceita crédito manual em centavos e exige justificativa", () => {
    expect(parseFinancialReceiptInput({ effectiveDate: "2026-08-01", amountCents: 25_001, method: "bank_transfer", financialAccount: "Banco do Brasil", externalReference: "REF-1", description: "Repasse sintético", reason: "Registro conferido" })).toMatchObject({ amountCents: 25_001 });
    expect(parseFinancialReceiptInput({ effectiveDate: "2026-08-01", amountCents: 25_001, method: "bank_transfer", financialAccount: "Banco do Brasil", reason: "" })).toBeNull();
  });

  it("aceita a forma Conta da Érika e recusa forma desconhecida", () => {
    const fields = { effectiveDate: "2026-12-15", amountCents: 12_500, financialAccount: "Conta Principal" };
    expect(parseNewFinancialReceiptInput({ ...fields, method: "erika_account" })).toMatchObject({ method: "erika_account" });
    expect(parseNewFinancialReceiptInput({ ...fields, method: "erica" })).toBeNull();
    expect(["cash", "erika_account", "pix", "bank_transfer", "other"].filter(isOffBankMethod)).toEqual(["cash", "erika_account"]);
  });

  it("cria entrada com observacao opcional, sem pedir referencia ou justificativa", () => {
    const fields = { effectiveDate: "2026-09-27", amountCents: 12_500, method: "pix", financialAccount: "Banco do Brasil" };
    expect(parseNewFinancialReceiptInput(fields)).toMatchObject({
      amountCents: 12_500, externalReference: null, description: null, reason: "Registro de entrada financeira",
    });
    expect(parseNewFinancialReceiptInput({ ...fields, externalReference: "ignorar", description: "  Crédito conferido  ", reason: "ignorar" }))
      .toMatchObject({ externalReference: null, description: "Crédito conferido", reason: "Registro de entrada financeira" });
    expect(parseNewFinancialReceiptInput({ ...fields, description: "   " })).toMatchObject({ description: null });
    expect(parseNewFinancialReceiptInput({ ...fields, description: "x".repeat(201) })).toBeNull();
  });

  it("edita sem pedir referencia ou justificativa e gera motivo auditavel", () => {
    const fields = { effectiveDate: "2026-09-27", amountCents: 12_500, method: "pix", financialAccount: "Banco do Brasil", description: "Ajuste sintético" };
    expect(parseEditedFinancialReceiptInput(fields)).toMatchObject({
      amountCents: 12_500, externalReference: null, description: "Ajuste sintético", reason: "Atualização de entrada financeira",
    });
    expect(parseEditedFinancialReceiptInput({ ...fields, externalReference: "alterar", reason: "ignorar" }))
      .toMatchObject({ externalReference: null, reason: "Atualização de entrada financeira" });
    expect(parseEditedFinancialReceiptInput({ ...fields, amountCents: -1 })).toBeNull();
  });

  it("mostra a entrada recem-criada sem manter filtros antigos ou virar a data em Fortaleza", () => {
    expect(registeredReceiptHref("99000000-0000-4000-8000-000000000001"))
      .toBe("/gestao/financeiro/transacoes?receiptId=99000000-0000-4000-8000-000000000001&registered=1");
    expect(currentFortalezaDate(new Date("2026-09-28T02:30:00Z"))).toBe("2026-09-27");
  });

  it("usa a mesma entidade para Pix integral, Pix parcial e dinheiro", () => {
    for (const [method, amountCents] of [["pix", 10_000], ["pix", 4_000], ["cash", 6_000]] as const) {
      expect(parseFinancialReceiptInput({
        effectiveDate: "2026-08-01",
        amountCents,
        method,
        financialAccount: "Banco do Brasil",
        externalReference: null,
        description: "Crédito sintético",
        reason: "Homologação do recebimento direto",
      })).toMatchObject({ method, amountCents });
    }
  });

  it("exige motivo para conciliar, reabrir ou cancelar", () => {
    expect(parseReceiptTransitionInput({ action: "reopen", reason: "Diferença encontrada" })).not.toBeNull();
    expect(parseReceiptTransitionInput({ action: "cancel", reason: "Crédito duplicado" })).toEqual({ action: "cancel", reason: "Crédito duplicado" });
    expect(parseReceiptTransitionInput({ action: "reconcile", reason: "" })).toBeNull();
  });

  it("classifica aging em faixas auditáveis", () => {
    expect(agingBucket(null, "2026-08-01")).toBe("a_vencer");
    expect(agingBucket("2026-07-20", "2026-08-01")).toBe("0_30");
    expect(agingBucket("2026-06-01", "2026-08-01")).toBe("61_90");
    expect(agingBucket("2026-01-01", "2026-08-01")).toBe("90_plus");
  });
});
