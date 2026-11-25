import { expect, it } from "vitest";
import { commissionAuditReason, parseCommissionInput } from "./reservation-commission";

const valid = { commissionCents: 1200, expectedRevision: 0,
  requestId: "b5c0e241-9e16-41dc-9a4a-728178a243c0" };
it("accepts zero and integer cents without a reason field", () => {
  expect(parseCommissionInput(valid)).toEqual(valid);
  expect(parseCommissionInput({ ...valid, commissionCents: 0 })).toMatchObject({ commissionCents: 0 });
  expect(parseCommissionInput({ ...valid, reason: "Conferida no extrato" })).toEqual({ ...valid, reason: "Conferida no extrato" });
});
it("rejects imprecise or negative amounts", () => {
  expect(parseCommissionInput({ ...valid, commissionCents: 12.5 })).toBeNull();
  expect(parseCommissionInput({ ...valid, commissionCents: -1 })).toBeNull();
  expect(parseCommissionInput({ ...valid, reason: "x" })).toBeNull();
});
it("records an automatic audit description without asking the operator", () => {
  expect(commissionAuditReason(valid)).toBe("Comissão definida na reserva");
  expect(commissionAuditReason({ ...valid, expectedRevision: 1 })).toBe("Comissão atualizada na reserva");
  expect(commissionAuditReason({ ...valid, reason: "Conferida no extrato" })).toBe("Conferida no extrato");
});
