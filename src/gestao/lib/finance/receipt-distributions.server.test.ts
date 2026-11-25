import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), source: vi.fn(), results: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: mock.from, rpc: mock.rpc }) }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: mock.source }));
import { replaceReceiptDistributions, saveImportedConsumptionEdit } from "./receipt-distributions.server";
import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
const reservation = parseStaysReservations([{ _id: "synthetic", id: "QA", _idlisting: "suite", type: "booked", checkInDate: "2026-09-20", checkOutDate: "2026-09-23", guests: 1, price: { currency: "BRL", _f_total: 100 }, stats: { _f_totalPaid: 0 } }])[0];
const input = { expectedVersion: 0, requestId: "99000000-0000-4000-8000-000000000001", reason: "Synthetic", items: [{ chargeId: "charge", amountCents: 1000 }] };
beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  mock.results.length = 0;
  mock.rpc.mockReset().mockResolvedValue({ data: 1, error: null }); mock.source.mockReset();
  mock.from.mockReset().mockImplementation(() => {
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in"]) chain[method] = vi.fn(() => chain);
    chain.single = () => Promise.resolve(mock.results.shift());
    chain.then = (resolve: (value: unknown) => void) => Promise.resolve(mock.results.shift()).then(resolve);
    return chain;
  });
});
describe("distribution source validation", () => {
  it("saves item corrections only through the scoped, audited RPC", async () => {
    mock.results.push({ data: { id: "property" } }, { data: { id: "charge", source_key: "consumption-account:synthetic",
      source_version: "1", source_amount_cents: 1000,
      source_items: [{ id: "item", category: "minibar", description: "Synthetic", quantity: 1, totalCents: 1000, serviceChargeCents: 0 }] } });
    mock.rpc.mockResolvedValueOnce({ data: "charge", error: null });
    const result = await saveImportedConsumptionEdit("QA", { chargeId: "charge", expectedRevision: 1,
      requestId: input.requestId, competenceDate: "2026-09-23", reason: "Synthetic correction",
      items: [{ id: "item", category: "minibar", description: "Corrected", quantity: 1, totalCents: 900 }] }, "qa");
    expect(result).toBe("charge");
    expect(mock.rpc).toHaveBeenCalledWith("save_imported_consumption_adjustment", expect.objectContaining({
      target_property: "property", target_charge: "charge", reservation_reference_text: "QA",
      adjustment: expect.objectContaining({ items: [expect.objectContaining({ totalCents: 900 })] }),
    }));
    expect(mock.source).not.toHaveBeenCalled();
  });
  it("can reverse allocations while Stays is offline", async () => {
    mock.results.push({ data: { id: "property" } });
    expect(await replaceReceiptDistributions("receipt", { ...input, items: [] }, "qa")).toBe(1);
    expect(mock.source).not.toHaveBeenCalled();
    expect(mock.rpc).toHaveBeenCalledWith("replace_receipt_distributions", expect.objectContaining({ target_property: "property", desired_items: [] }));
  });
  it("revalidates increased lodging allocations from one complete scoped snapshot", async () => {
    mock.results.push({ data: { id: "property" } }, { data: [{ id: "charge", source: "stays", reservation_external_id: "synthetic" }] }, { data: [] });
    mock.source.mockResolvedValue({ state: "connected", complete: true, syncedAt: "2026-09-23T12:00:00Z", reservations: [reservation], listings: [{ externalId: "suite", internalName: "Synthetic" }] });
    await replaceReceiptDistributions("receipt", input, "qa");
    expect(mock.source).toHaveBeenCalledTimes(1);
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual(["prepare_stays_charge", "replace_receipt_distributions"]);
    expect(mock.rpc.mock.calls[0][1].snapshot.amount_cents).toBe(10000);
    expect(mock.from.mock.results[1].value.eq).toHaveBeenCalledWith("property_id", "property");
  });
  it("does not increase lodging allocation after cancellation in Stays", async () => {
    mock.results.push({ data: { id: "property" } }, { data: [{ id: "charge", source: "stays", reservation_external_id: "synthetic" }] }, { data: [] });
    mock.source.mockResolvedValue({ state: "connected", complete: true, syncedAt: "2026-09-23T12:00:00Z", reservations: [{ ...reservation, status: "canceled" }], listings: [{ externalId: "suite", internalName: "Synthetic" }] });
    await expect(replaceReceiptDistributions("receipt", input, "qa")).rejects.toThrow("CHARGE_UNAVAILABLE");
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("reduces existing distributions without requiring external availability", async () => {
    mock.results.push({ data: { id: "property" } }, { data: [{ id: "charge", source: "stays", reservation_external_id: "synthetic" }] }, { data: [{ charge_id: "charge", amount_cents: 2000 }] });
    await replaceReceiptDistributions("receipt", input, "qa");
    expect(mock.source).not.toHaveBeenCalled();
  });
});
