import { describe, expect, it } from "vitest";
import { expectedPaymentForChannel } from "./receivable-policy";

describe("expectedPaymentForChannel", () => {
  it("preserva regras de Airbnb e Expedia em dias corridos", () => {
    expect(expectedPaymentForChannel("airbnb", { checkInDate: "2026-02-28", checkOutDate: "2026-03-03" })).toEqual({ kind: "date", date: "2026-03-01", source: "policy" });
    expect(expectedPaymentForChannel("expedia", { checkInDate: "2026-02-28", checkOutDate: "2026-03-03" })).toEqual({ kind: "date", date: "2026-04-02", source: "policy" });
  });

  it("alinha Booking e Decolar às datas dos lotes automáticos", () => {
    expect(expectedPaymentForChannel("booking", { checkInDate: "2026-07-29", checkOutDate: "2026-07-31" })).toEqual({ kind: "date", date: "2026-08-06", source: "policy" });
    expect(expectedPaymentForChannel("decolar", { checkInDate: "2026-07-29", checkOutDate: "2026-07-31" })).toEqual({ kind: "date", date: "2026-08-28", source: "policy" });
  });
});
