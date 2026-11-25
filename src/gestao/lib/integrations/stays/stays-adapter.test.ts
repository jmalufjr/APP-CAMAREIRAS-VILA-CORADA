import { describe, expect, it } from "vitest";
import { mockReceivables } from "../../hospitality/mock-lodging";
import { MockStaysReadAdapter } from "./stays-adapter";

describe("MockStaysReadAdapter", () => {
  it("deduplica reprocessamento pela chave de idempotência sem rede externa", async () => {
    const duplicate = {
      idempotencyKey: "reservation:VC-2407:v1",
      receivable: mockReceivables[0],
    };
    const adapter = new MockStaysReadAdapter([duplicate, duplicate]);

    const reservations = await adapter.listReservations();

    expect(reservations).toHaveLength(1);
    expect(reservations[0].receivable.id).toBe("VC-2407");
    expect(reservations[0].receivable).not.toBe(mockReceivables[0]);
  });
});
