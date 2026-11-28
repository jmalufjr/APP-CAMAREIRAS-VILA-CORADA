import "server-only";

import { getStaysHospitalitySnapshot } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { listImportedConsumptionCharges, listPotentialConsumptionDuplicates } from "./consumption-charge.server";
import { getConsumptionAccount, listConsumptionAccounts, listConsumptionRooms } from "./consumos-client.server";
import { listConsumptionExclusions, listConsumptionReviews, changeConsumptionReview } from "./consumption-review.server";

const BATCH_SIZE = 4;
type SyncResult = { state: "ready" | "unavailable"; associated: number; remaining: number };

/** Only exact Stays ID + verified room matches may create a local charge. Source APIs remain GET-only. */
export async function syncConsumptionAssociations(): Promise<SyncResult> {
  if (process.env.CONSUMOS_SOURCE !== "production" || process.env.CONSUMOS_CHARGE_IMPORT_ENABLED !== "true")
    return { state: "unavailable", associated: 0, remaining: 0 };
  const [source, rooms, stays] = await Promise.all([
    listConsumptionAccounts(), listConsumptionRooms(), getStaysHospitalitySnapshot(),
  ]);
  if (source.state !== "ready" || source.source !== "production" || !rooms
    || stays.state !== "connected" || !stays.complete)
    return { state: "unavailable", associated: 0, remaining: 0 };
  const ids = source.accounts.map(account => account.account_id);
  const [reviews, charges, exclusions, manualConsumption] = await Promise.all([
    listConsumptionReviews(ids), listImportedConsumptionCharges(ids), listConsumptionExclusions(ids),
    listPotentialConsumptionDuplicates(source.accounts.flatMap(account => account.reservation.stays_id
      ? [account.reservation.stays_id] : [])),
  ]);
  if (reviews.state !== "connected" || charges.state !== "connected" || exclusions.state !== "connected"
    || manualConsumption.state !== "connected")
    return { state: "unavailable", associated: 0, remaining: 0 };
  const reviewById = new Map(reviews.reviews.map(item => [item.accountId, item]));
  const chargeById = new Map(charges.charges.map(item => [item.accountId, item]));
  const excluded = new Set(exclusions.exclusions.filter(item => item.excluded).map(item => item.accountId));
  const reservations = new Map(stays.reservations.map(item => [item.externalId, item]));
  const roomById = new Map(rooms.map(item => [item.id, item]));
  const eligible = source.accounts.filter(account => {
    if (account.status !== "open" && account.totals.total_cents === 0) return false;
    if (!account.reservation.stays_id || account.reservation.link_status !== "linked"
      || excluded.has(account.account_id) || reviewById.has(account.account_id)
      || manualConsumption.manualReservationIds.has(account.reservation.stays_id)
      || manualConsumption.extraAmountKeys.has(`${account.reservation.stays_id}:${account.totals.total_cents}`)
      || chargeById.has(account.account_id)) return false;
    const reservation = reservations.get(account.reservation.stays_id);
    const room = roomById.get(account.room_id);
    return Boolean(reservation && ["reserved", "booked", "contract"].includes(reservation.status)
      && reservation.currency === "BRL" && room?.number === account.room_number
      && room.stays_listing_id === reservation.listingId
      && stays.listings.some(listing => listing.externalId === reservation.listingId));
  });
  const offset = eligible.length > BATCH_SIZE
    ? (Math.floor(Date.now() / 60_000) + Math.floor(Date.now() / 86_400_000))
      % Math.ceil(eligible.length / BATCH_SIZE) * BATCH_SIZE : 0;
  const outcomes = await Promise.all(eligible.slice(offset, offset + BATCH_SIZE).map(async account => {
    const current = await getConsumptionAccount(account.account_id);
    const reservation = current?.reservation.stays_id ? reservations.get(current.reservation.stays_id) : null;
    const room = current ? roomById.get(current.room_id) : null;
    if (!current || !reservation || current.reservation.stays_id !== account.reservation.stays_id
      || current.version !== account.version || current.totals.total_cents !== account.totals.total_cents
      || room?.number !== current.room_number || room.stays_listing_id !== reservation.listingId) return false;
    try {
      await changeConsumptionReview({ accountId: current.account_id, reference: reservation.reference,
        action: "link", expectedRevision: 0, expectedVersion: current.version,
        expectedTotalCents: current.totals.total_cents, actor: "sincronizacao-consumo" });
      return true;
    } catch {
      // A concurrent review, changed source or financial conflict is left for human review.
      return false;
    }
  }));
  const associated = outcomes.filter(Boolean).length;
  return { state: "ready", associated, remaining: Math.max(0, eligible.length - BATCH_SIZE) };
}
