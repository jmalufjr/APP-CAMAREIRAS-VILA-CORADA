import { expect, it } from "vitest";
import type { MapFinancial } from "./reservation-map";
import { receptionPayment } from "./reception-payment";

const base: MapFinancial = {
  status: "pending", totalCents: 10000, lodgingCents: 10000, extrasCents: 0, consumptionCents: 0,
  commissionCents: null, commissionOrigin: "not_applicable", expectedCents: 10000,
  previewExpectedCents: null, receivedCents: 0, remainingCents: 10000, isOta: false,
};

it("marks an entirely pending direct receipt red at zero percent", () => {
  expect(receptionPayment(base)).toMatchObject({ state: "pending", amountCents: 10000, percent: 0 });
});

it("sizes a partial payment from distributed money", () => {
  expect(receptionPayment({ ...base, receivedCents: 3750, remainingCents: 6250 }))
    .toMatchObject({ state: "partial", amountCents: 6250, percent: 38 });
});

it("only marks a confirmed completed payment green", () => {
  expect(receptionPayment({ ...base, status: "completed", receivedCents: 10000, remainingCents: 0 }))
    .toMatchObject({ state: "paid", amountCents: 0, percent: 100 });
  expect(receptionPayment({ ...base, receivedCents: 10000, remainingCents: 0 }))
    .toMatchObject({ state: "partial", amountCents: 0, percent: 100 });
});

it("shows the OTA estimate without calling it settled", () => {
  expect(receptionPayment({ ...base, isOta: true, expectedCents: null, previewExpectedCents: 8500,
    commissionCents: 1500, commissionOrigin: "stays", remainingCents: null }))
    .toMatchObject({ state: "pending", amountCents: 8500, expectedCents: 8500, preview: true, percent: 0 });
});

it("keeps missing financial data unknown instead of inventing zero", () => {
  expect(receptionPayment({ ...base, expectedCents: null, previewExpectedCents: null, remainingCents: null }))
    .toMatchObject({ state: "unknown", amountCents: null, percent: null });
  expect(receptionPayment({ ...base, totalCents: null, expectedCents: null, previewExpectedCents: 8500 }))
    .toMatchObject({ state: "unknown", amountCents: null, percent: null });
});
