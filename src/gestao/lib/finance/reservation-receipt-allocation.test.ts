import { describe, expect, it } from "vitest";
import { allocateReservationReceipt } from "./reservation-receipt-allocation";
import type { StayCharge } from "./receipt-distributions";

const charge = (id: string, kind: StayCharge["kind"], amountCents: number, distributedCents = 0,
  collectionMode: StayCharge["collectionMode"] = "direct") => ({ id, kind, amountCents, distributedCents,
    collectionMode, status: "active", revision: 1 }) as StayCharge;

describe("allocateReservationReceipt", () => {
  it("splits one entry among direct lodging, extras and consumption without creating extra money", () => {
    const result = allocateReservationReceipt(7000, [charge("consumption", "consumption", 3000), charge("extra", "extra", 2000),
      charge("lodging", "lodging", 9000, 5000)]);
    expect(result).toEqual([{ chargeId: "lodging", amountCents: 4000, revision: 1 },
      { chargeId: "extra", amountCents: 2000, revision: 1 }, { chargeId: "consumption", amountCents: 1000, revision: 1 }]);
  });
  it("never allocates OTA lodging directly and rejects money above direct balances", () => {
    const charges = [charge("ota", "lodging", 10000, 0, "ota"), charge("consumption", "consumption", 2000)];
    expect(allocateReservationReceipt(1500, charges)).toEqual([{ chargeId: "consumption", amountCents: 1500, revision: 1 }]);
    expect(allocateReservationReceipt(2500, charges)).toBeNull();
    expect(allocateReservationReceipt(0, charges)).toBeNull();
  });
});
