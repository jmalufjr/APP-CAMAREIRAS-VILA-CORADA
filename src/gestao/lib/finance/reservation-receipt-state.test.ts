import { describe, expect, it } from "vitest";
import {
  pendencyFilterMatches, receiptFilterMatches, receiptsMissingStatement, reservationBankCoverage, reservationReceiptState, statementFilterMatches,
  type ReservationReceiptLink,
} from "./reservation-receipt-state";

const link = (over: Partial<ReservationReceiptLink>): ReservationReceiptLink =>
  ({ receiptId: "r", code: "REC-1", cents: 1000, method: "pix", accountKind: "bank", matched: false, ...over });

describe("reservationReceiptState", () => {
  it("separa completo, parcial e sem recebimento", () => {
    expect(reservationReceiptState({ receivedCents: 0, expectedCents: 50000, chargesAvailable: true })).toBe("none");
    expect(reservationReceiptState({ receivedCents: 20000, expectedCents: 50000, chargesAvailable: true })).toBe("partial");
    expect(reservationReceiptState({ receivedCents: 50000, expectedCents: 50000, chargesAvailable: true })).toBe("full");
    expect(reservationReceiptState({ receivedCents: 50100, expectedCents: 50000, chargesAvailable: true })).toBe("full");
  });
  it("sem valor esperado conhecido, algum recebimento é parcial", () => {
    expect(reservationReceiptState({ receivedCents: 20000, expectedCents: null, chargesAvailable: true })).toBe("partial");
    expect(reservationReceiptState({ receivedCents: 20000, expectedCents: 0, chargesAvailable: true })).toBe("partial");
    expect(reservationReceiptState({ receivedCents: 0, expectedCents: null, chargesAvailable: true })).toBe("none");
  });
  it("leitura falha nunca vira sem recebimento", () => {
    expect(reservationReceiptState({ receivedCents: 0, expectedCents: 50000, chargesAvailable: false })).toBe("unknown");
    expect(receiptFilterMatches("unknown", "none")).toBe(false);
    expect(receiptFilterMatches("unknown", "")).toBe(true);
    expect(receiptFilterMatches("partial", "partial")).toBe(true);
  });
});

describe("reservationBankCoverage", () => {
  it("classifica pelo que passa pelo banco", () => {
    expect(reservationBankCoverage([])).toBe("no_receipt");
    expect(reservationBankCoverage([link({ matched: true }), link({ matched: true })])).toBe("all");
    expect(reservationBankCoverage([link({ matched: true }), link({})])).toBe("some");
    expect(reservationBankCoverage([link({}), link({ method: "bank_transfer" })])).toBe("none");
  });
  it("dinheiro não conta como falta de extrato", () => {
    expect(reservationBankCoverage([link({ method: "cash", accountKind: "cash" })])).toBe("cash");
    expect(reservationBankCoverage([link({ method: "other", accountKind: "cash" })])).toBe("cash");
    expect(reservationBankCoverage([link({ method: "pix", accountKind: "other" })])).toBe("cash");
    expect(reservationBankCoverage([link({ method: "cash", accountKind: "cash" }), link({ matched: true })])).toBe("all");
    expect(reservationBankCoverage([link({ method: "cash", accountKind: "cash" }), link({})])).toBe("none");
  });
  it("lista os códigos que faltam no extrato", () => {
    expect(receiptsMissingStatement([link({ code: "REC-1", matched: true }), link({ code: "REC-2" }), link({ code: "REC-3", method: "cash" })])).toEqual(["REC-2"]);
  });
  it("filtro com e sem extrato", () => {
    expect(statementFilterMatches("all", "com")).toBe(true);
    expect(statementFilterMatches("some", "com")).toBe(false);
    expect(statementFilterMatches("some", "sem")).toBe(true);
    expect(statementFilterMatches("none", "sem")).toBe(true);
    expect(statementFilterMatches("cash", "sem")).toBe(false);
    expect(statementFilterMatches("cash", "com")).toBe(false);
    expect(statementFilterMatches("no_receipt", "sem")).toBe(false);
    expect(statementFilterMatches(null, "sem")).toBe(false);
    expect(statementFilterMatches(null, "")).toBe(true);
  });
});

describe("pendencyFilterMatches", () => {
  it("mantém a regra do filtro de pendências", () => {
    const none = { financeiro: false, nota: false, consumo: false };
    expect(pendencyFilterMatches(none, "ok")).toBe(true);
    expect(pendencyFilterMatches(none, "any")).toBe(false);
    expect(pendencyFilterMatches({ ...none, nota: true }, "any")).toBe(true);
    expect(pendencyFilterMatches({ ...none, nota: true }, "nota")).toBe(true);
    expect(pendencyFilterMatches({ ...none, nota: true }, "financeiro")).toBe(false);
    expect(pendencyFilterMatches({ ...none, nota: true }, "")).toBe(true);
  });
});
