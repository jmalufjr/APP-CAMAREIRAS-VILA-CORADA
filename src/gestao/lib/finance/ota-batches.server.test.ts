import { beforeEach, describe, it, expect, vi } from "vitest";
const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), source: vi.fn(), commissions: vi.fn(), results: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: mock.from, rpc: mock.rpc }) }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: mock.source }));
vi.mock("./manual-reservation-transactions.server", () => ({ listKnownGuestNamesByReservation: vi.fn(async () => new Map()) }));
vi.mock("./reservation-pricing.server", () => ({ listPriceBooks: vi.fn(async () => ({ state: "connected", books: new Map() })) }));
vi.mock("./reservation-commission.server", () => ({ listReservationCommissions: mock.commissions }));
import { getOtaBatch, mutateOtaBatch, listOtaBatches, batchOptions } from "./ota-batches.server";
import { parseBatchInput } from "./ota-batches";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
const id = "98000000-0000-4000-8000-000000000001";
const input = parseBatchInput({ id: null, requestId: id, expectedVersion: 0, action: "save", title: "Synthetic", channel: "booking", expectedDate: null, items: [{ reference: "QA", commissionCents: 1000, sourceCents: 10000 }], reason: "Synthetic save" })!;
const reservation = parseStaysReservations([{ _id: "synthetic", id: "QA", _idlisting: "room", type: "booked", checkInDate: "2026-09-20", checkOutDate: "2026-09-23", guests: 1, partner: { name: "Booking.com" }, price: { currency: "BRL", _f_total: 100, hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } }, stats: { _f_totalPaid: 0 } }])[0];
beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic"); mock.results.length = 0;
  mock.rpc.mockReset().mockResolvedValue({ data: id }); mock.source.mockReset();
  mock.commissions.mockReset().mockResolvedValue({ state: "connected", commissions: new Map() });
  mock.from.mockReset().mockImplementation(() => { const chain: Record<string, unknown> = {}; for (const m of ["select", "eq", "in", "order", "range"]) chain[m] = vi.fn(() => chain);
    chain.single = chain.maybeSingle = () => Promise.resolve(mock.results.shift()); chain.then = (resolve: (value: unknown) => void) => Promise.resolve(mock.results.shift()).then(resolve); return chain; });
});
describe("batch source and retry boundaries", () => {
  it("retries successful requests even when Stays is unavailable", async () => { mock.results.push({ data: { id: "property" } }, { data: { batch_id: id, request_payload: { actor: "qa", payload: { client_input: JSON.parse(JSON.stringify(input)) } } } }); expect(await mutateOtaBatch(input, "qa")).toBe(id); expect(mock.rpc).not.toHaveBeenCalled(); expect(mock.source).not.toHaveBeenCalled(); });
  it("rejects changed retry payload", async () => { mock.results.push({ data: { id: "property" } }, { data: { batch_id: id, request_payload: { actor: "qa", payload: { client_input: input } } } }); await expect(mutateOtaBatch({ ...input, title: "Changed" }, "qa")).rejects.toThrow("IDEMPOTENCY_CONFLICT"); });
  it.each(["changed", "cancelled", "wrong-channel", "partial"])("refuses %s source before committing a batch", async mode => { mock.results.push({ data: { id: "property" } }, { data: null }); mock.source.mockResolvedValue({ state: "connected", complete: mode !== "partial", reservations: [{ ...reservation, grossCents: mode === "changed" ? 11000 : 10000, status: mode === "cancelled" ? "canceled" : "booked", originName: mode === "wrong-channel" ? "Airbnb" : "Booking.com" }], listings: [{ externalId: "room", internalName: "Synthetic room" }], syncedAt: "2026-09-23T12:00:00Z" }); await expect(mutateOtaBatch(input, "qa")).rejects.toThrow(); expect(mock.rpc).not.toHaveBeenCalled(); });
  it("prepares only one charge per reservation from server values", async () => { mock.results.push({ data: { id: "property" } }, { data: null }); mock.source.mockResolvedValue({ state: "connected", complete: true, reservations: [{ ...reservation, originName: "Booking.com" }], listings: [{ externalId: "room", internalName: "Synthetic room" }], syncedAt: "2026-09-23T12:00:00Z" }); await mutateOtaBatch(input, "qa"); expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(["prepare_stays_charge", "mutate_ota_batch_reviewed"]); expect(mock.rpc.mock.calls[1][1].payload.items).toEqual([{ charge_id: id, source_cents: 10000, commission_cents: 1000, commission_confirmed: false }]); });
  it("retains last composition for excluded lots without returning audit payloads", async () => { mock.results.push({ data: { id: "property" } }, { data: [{ id, status: "cancelled", items: [{ id: "old", active: false, charge_id: id, source_cents: 10000, gross_cents: 10000, commission_cents: 1000, net_cents: 9000, charge: { reservation_reference: "QA", listing_name: "Synthetic" } }], history: [{ action: "cancel", reason: "Synthetic", created_at: "2026-09-23", before_state: { items: [{ id: "old" }] } }] }], count: 1 }); const result = await listOtaBatches(); expect(result.batches[0].items).toHaveLength(1); expect(result.batches[0].history[0]).not.toHaveProperty("before_state"); });
  it("reads one lot by id, whatever its situation", async () => {
    mock.results.push({ data: { id: "property" } }, { data: [{ id, status: "received", receipt_id: "r1", items: [], history: [] }], count: 1 },
      { data: [{ id: "r1", receipt_code: "REC-1", effective_date: "2026-09-23", amount_cents: 9000, distributed_cents: 9000 }] });
    expect(await getOtaBatch(id)).toMatchObject({ id, status: "received", receipt: { receipt_code: "REC-1" } });
    const filters = (mock.from.mock.results[1].value.eq as ReturnType<typeof vi.fn>).mock.calls;
    expect(filters).toEqual([["property_id", "property"], ["id", id]]);
    mock.results.push({ data: { id: "property" } }, { data: [], count: 0 });
    expect(await getOtaBatch(id)).toBeNull();
  });
  it("suggests the saved manual commission only while the lodging base matches", async () => {
    mock.source.mockResolvedValue({ state: "connected", complete: true, reservations: [reservation], listings: [{ externalId: "room", internalName: "Synthetic room" }], syncedAt: "2026-09-23T12:00:00Z" });
    mock.results.push({ data: { id: "property" } }, { data: [] });
    mock.commissions.mockResolvedValue({ state: "connected", commissions: new Map([[reservation.externalId, { channel: "booking", lodgingCents: 10000, commissionCents: 1800, revision: 1 }]]) });
    expect((await batchOptions("QA"))[0].commissionCents).toBe(1800);
    mock.results.push({ data: { id: "property" } }, { data: [] });
    mock.commissions.mockResolvedValue({ state: "connected", commissions: new Map([[reservation.externalId, { channel: "booking", lodgingCents: 9000, commissionCents: 1800, revision: 1 }]]) });
    expect((await batchOptions("QA"))[0].commissionCents).toBeNull();
  });
});
