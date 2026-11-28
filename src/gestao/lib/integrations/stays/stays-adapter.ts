import type { LodgingReceivable } from "../../hospitality/lodging";

export interface StaysReservationEvent {
  idempotencyKey: string;
  receivable: LodgingReceivable;
}

export interface StaysReadAdapter {
  listReservations(): Promise<readonly StaysReservationEvent[]>;
}

export class MockStaysReadAdapter implements StaysReadAdapter {
  constructor(private readonly events: readonly StaysReservationEvent[]) {}

  async listReservations(): Promise<readonly StaysReservationEvent[]> {
    const uniqueEvents = new Map<string, StaysReservationEvent>();
    for (const event of this.events) {
      if (!uniqueEvents.has(event.idempotencyKey)) {
        uniqueEvents.set(event.idempotencyKey, structuredClone(event));
      }
    }
    return [...uniqueEvents.values()];
  }
}
