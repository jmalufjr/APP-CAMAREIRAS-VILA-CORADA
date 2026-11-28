import { describe, expect, it } from "vitest";
import { editReceivableDraft, newReceivableDraft, receivableFormPayload } from "./receivable-form";
import { parseReceivableCreateInput, parseReceivableEditInput, receivablePaymentMethods, type ReceivablePaymentMethod, type ReservationReceivable } from "./reservation-receivables";

describe("simplified reservation transaction form", () => {
  it.each(Object.keys(receivablePaymentMethods) as ReceivablePaymentMethod[])("round trips payment dates and %s independently from forecasts", paymentMethod => {
    const draft = { ...newReceivableDraft("booking", "2026-09-21"), gross: "100", commission: "15", paymentMethod,
      platformEventDate: "2026-09-22", expectedPaymentDate: "2026-10-01", expectedPaymentWindowEnd: "2026-10-07" };
    const payload = receivableFormPayload(draft, "edit");
    expect(parseReceivableEditInput(payload)).toEqual(expect.objectContaining({
      paymentMethod, platformEventDate: "2026-09-22", competenceDate: "2026-09-21",
      expectedPaymentDate: "2026-10-01", expectedPaymentWindowEnd: "2026-10-07", commissionCents: 1500,
      platformStatus: "pending",
    }));
    expect(editReceivableDraft(payload)).toMatchObject({ paymentMethod, platformEventDate: "2026-09-22", competenceDate: "2026-09-21" });
  });

  it("does not invent payment dates or methods for unknown data", () => {
    const payload = receivableFormPayload({ ...newReceivableDraft("booking", "2026-09-23"), gross: "100" }, "create");
    expect(payload).toMatchObject({ paymentMethod: null, platformEventDate: null });
    expect(parseReceivableCreateInput({ ...payload, paymentMethod: "invalid" })).toBeNull();
    expect(parseReceivableCreateInput({ ...payload, paymentMethod: "toString" })).toBeNull();
  });

  it("creates a valid direct receipt without requiring removed fields", () => {
    const payload = receivableFormPayload({ ...newReceivableDraft("direct", "2026-09-23"), gross: "123.45" }, "create");
    expect(parseReceivableCreateInput(payload)).toEqual(payload);
    expect(payload).toMatchObject({ grossCents: 12345, commissionCents: 0, deductionCents: 0, adjustmentCents: 0, platformStatus: "pending", expectedPaymentDate: null });
    expect(payload.reason.length).toBeGreaterThan(3);
  });

  it.each(["booking", "airbnb", "decolar", "expedia"] as const)("keeps %s as the reservation channel and missing commission unknown", channel => {
    const payload = receivableFormPayload({ ...newReceivableDraft(channel, "2026-09-23"), gross: "100" }, "create");
    expect(parseReceivableCreateInput(payload)).toEqual(payload);
    expect(payload.channel).toBe(channel);
    expect(payload.commissionCents).toBeNull();
  });

  it("preserves hidden operational data when changing the amount", () => {
    const existing = {
      channel: "booking", grossCents: 10000, commissionCents: 1500, deductionCents: 500, adjustmentCents: -100,
      competenceDate: "2026-09-23", expectedPaymentDate: "2026-10-01", expectedPaymentWindowEnd: "2026-10-07",
      platformEventDate: "2026-09-22", platformStatus: "confirmed", status: "awaiting_payout",
    } as ReservationReceivable;
    const draft = editReceivableDraft(existing);
    const payload = receivableFormPayload({ ...draft, gross: "110.00" }, "edit");
    expect(parseReceivableEditInput(payload)).not.toBeNull();
    expect(payload).toMatchObject({ ...existing, grossCents: 11000 });
    expect(draft.gross).toBe("100.00");
  });

  it("does not confirm or reopen an existing cancelled entry", () => {
    const payload = receivableFormPayload({ ...newReceivableDraft("direct", "2026-09-23"), gross: "100", status: "cancelled", platformStatus: "cancelled" }, "edit");
    expect(payload.status).toBe("cancelled");
    expect(payload.platformStatus).toBe("cancelled");
  });

  it("still rejects invalid financial values", () => {
    const draft = { ...newReceivableDraft("booking", "2026-09-23"), gross: "100", commission: "101" };
    expect(parseReceivableCreateInput(receivableFormPayload(draft, "create"))).toBeNull();
  });
});
