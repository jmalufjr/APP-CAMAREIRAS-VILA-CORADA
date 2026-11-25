import { expect, it } from "vitest";
import { increasesOtaLodging } from "./receipt-distributions";

const line = [{ chargeId: "charge", amountCents: 500 }];
it("requires a lot for new OTA lodging allocation but permits direct consumption", () => {
  expect(increasesOtaLodging({ id: "charge", kind: "lodging", collectionMode: "ota" }, line, 0)).toBe(true);
  expect(increasesOtaLodging({ id: "charge", kind: "consumption", collectionMode: "direct" }, line, 0)).toBe(false);
  expect(increasesOtaLodging({ id: "charge", kind: "lodging", collectionMode: "direct" }, line, 0)).toBe(false);
});
it("allows reducing a legacy OTA allocation but not increasing it", () => {
  const ota = { id: "charge", kind: "lodging" as const, collectionMode: "ota" as const };
  expect(increasesOtaLodging(ota, line, 500)).toBe(false);
  expect(increasesOtaLodging(ota, line, 600)).toBe(false);
  expect(increasesOtaLodging(ota, [{ ...line[0], amountCents: 601 }], 600)).toBe(true);
});
