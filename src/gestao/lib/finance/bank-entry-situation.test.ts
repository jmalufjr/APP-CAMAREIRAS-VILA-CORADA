import { describe, expect, it } from "vitest";
import { bankSituation } from "./bank-entry-situation";

describe("bankSituation", () => {
  it("separa conciliado, saída, aplicação e crédito a conciliar", () => {
    expect(bankSituation({ amountCents: 100, description: "Pix - Recebido · 02/08", matchedAt: "x" })).toBe("matched");
    expect(bankSituation({ amountCents: -100, description: "Pix - Enviado", matchedAt: null })).toBe("debit");
    expect(bankSituation({ amountCents: 100, description: "BB Rende Fácil · Rende Facil", matchedAt: null })).toBe("internal");
    expect(bankSituation({ amountCents: 100, description: "Pix-Envio devolvido · 10/09", matchedAt: null })).toBe("internal");
    expect(bankSituation({ amountCents: 100, description: "Estorno de Débito", matchedAt: null })).toBe("internal");
    expect(bankSituation({ amountCents: 100, description: "TED-Crédito em Conta · 755", matchedAt: null })).toBe("credit");
  });
});
