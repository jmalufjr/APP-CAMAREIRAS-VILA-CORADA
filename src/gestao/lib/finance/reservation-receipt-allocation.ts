import type { StayCharge } from "./receipt-distributions";

const priority: Record<StayCharge["kind"], number> = { lodging: 0, extra: 1, consumption: 2 };

/** Allocate actual cash once, only to direct charges of this reservation. Never pay OTA lodging outside its batch. */
export function allocateReservationReceipt(amountCents: number, charges: readonly StayCharge[]) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return null;
  let remaining = amountCents;
  const items: { chargeId: string; amountCents: number; revision: number }[] = [];
  const eligible = charges.filter(charge => charge.status === "active" && charge.collectionMode === "direct"
    && Number.isSafeInteger(charge.amountCents) && Number.isSafeInteger(charge.distributedCents)
    && charge.amountCents > charge.distributedCents)
    .sort((left, right) => priority[left.kind] - priority[right.kind] || left.id.localeCompare(right.id));
  for (const charge of eligible) {
    const amount = Math.min(remaining, charge.amountCents - charge.distributedCents);
    if (amount > 0) items.push({ chargeId: charge.id, amountCents: amount, revision: charge.revision });
    remaining -= amount;
    if (remaining === 0) break;
  }
  return remaining === 0 ? items : null;
}
