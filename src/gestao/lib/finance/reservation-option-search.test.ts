import { expect, it } from "vitest";
import { matchingPendingReservations } from "./reservation-option-search";

it("keeps every pending match available beyond the initial visible block", () => {
  const options = Array.from({ length: 37 }, (_, index) => ({ reference: `SYN-${index + 1}`, guestName: "Hóspede Sintético" }));
  expect(matchingPendingReservations(options, "sintetico")).toHaveLength(37);
  expect(matchingPendingReservations(options, "SYN-37")).toEqual([options[36]]);
});
