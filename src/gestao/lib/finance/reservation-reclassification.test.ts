import { expect, it } from "vitest";
import { parseReclassificationInput } from "./reservation-reclassification";

const base = { source: "extra", itemId: "manual-extra-one", expectedBookRevision: 1,
  sourceKey: "source", requestId: "a0000000-0000-4000-8000-000000000001", description: "Synthetic item",
  amountCents: 1200, competenceDate: "2026-09-23", reason: "Correct category" };

it("accepts explicit category correction with a positive amount", () => {
  expect(parseReclassificationInput(base)?.source).toBe("extra");
  expect(parseReclassificationInput({ ...base, source: "consumption", itemId: "a0000000-0000-4000-8000-000000000002", expectedChargeRevision: 0 })?.source).toBe("consumption");
});

it("rejects negative consumption and missing charge version", () => {
  expect(parseReclassificationInput({ ...base, amountCents: -100 })).toBeNull();
  expect(parseReclassificationInput({ ...base, source: "consumption" })).toBeNull();
});

it("requires an imported charge version and only links extra to consumption", () => {
  const targetImportedChargeId = "a0000000-0000-4000-8000-000000000003";
  expect(parseReclassificationInput({ ...base, targetImportedChargeId })).toBeNull();
  expect(parseReclassificationInput({ ...base, targetImportedChargeId, expectedImportedChargeRevision: 2 })?.targetImportedChargeId).toBe(targetImportedChargeId);
  expect(parseReclassificationInput({ ...base, source: "consumption", itemId: targetImportedChargeId,
    expectedChargeRevision: 0, targetImportedChargeId, expectedImportedChargeRevision: 2 })).toBeNull();
});
