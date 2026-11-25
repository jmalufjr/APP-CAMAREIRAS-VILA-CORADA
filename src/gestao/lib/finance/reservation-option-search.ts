export type SearchableReservationOption = { reference: string; guestName: string };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ");

/** Return every match. The UI reveals long result sets progressively, never discarding a reservation. */
export function matchingPendingReservations<T extends SearchableReservationOption>(options: readonly T[], query: string): T[] {
  const term = normalize(query);
  if (term.length < 2) return [];
  return options.filter(option => normalize(`${option.guestName} ${option.reference}`).includes(term));
}
