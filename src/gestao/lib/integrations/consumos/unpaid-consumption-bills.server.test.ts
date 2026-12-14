import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ directClient: vi.fn(), readAccountsFor: vi.fn(), imported: vi.fn(), exclusions: vi.fn() }));
vi.mock("./consumos-client.server", () => ({ directClient: mock.directClient }));
vi.mock("./consumos-direct-reader.server", async importOriginal => ({
  ...(await importOriginal<typeof import("./consumos-direct-reader.server")>()), readAccountsFor: mock.readAccountsFor }));
vi.mock("./consumption-charge.server", () => ({ listImportedConsumptionCharges: mock.imported }));
vi.mock("./consumption-review.server", () => ({ listConsumptionExclusions: mock.exclusions }));

import { listPendingConsumptionForReservations, listUnpaidConsumptionAfterCheckout, pendingConsumptionCentsByReservation } from "./unpaid-consumption-bills.server";

type Row = Record<string, unknown>;
function fakeClient(rows: Row[], options: { error?: boolean; count?: number } = {}) {
  const calls: [string, unknown[]][] = [];
  const builder = {
    select: (...args: unknown[]) => { calls.push(["select", args]); return builder; },
    neq: (...args: unknown[]) => { calls.push(["neq", args]); return builder; },
    not: (...args: unknown[]) => { calls.push(["not", args]); return builder; },
    in: (...args: unknown[]) => { calls.push(["in", args]); return builder; },
    lt: (...args: unknown[]) => { calls.push(["lt", args]); return builder; },
    order: () => builder, limit: () => builder,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(options.error
      ? { data: null, error: { message: "x" }, count: null } : { data: rows, error: null, count: options.count ?? rows.length }).then(resolve),
  };
  return { client: { from: () => builder }, calls };
}
const row = (id: string, extra: Row = {}): Row => ({ id, room_id: "room-6", status: "aberta", stays_reservation_id: "stays-1",
  guest_name_hint: "Klara", stay_check_in: "2026-12-08", stay_check_out: "2026-12-11", rooms: { number: "6" }, ...extra });
const account = (id: string, total: number, status = "open") => ({ account_id: id, status, room_number: "6",
  items: total ? [{ id: "minibar:agua", description: "Água com gás", quantity: 2, total_cents: total }] : [],
  totals: { total_cents: total } });

describe("contas do app não pagas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.imported.mockResolvedValue({ state: "connected", charges: [] });
    mock.exclusions.mockResolvedValue({ state: "connected", exclusions: [] });
  });

  it("lista a conta aberta com valor da reserva e ignora conta zerada", async () => {
    const db = fakeClient([row("a"), row("b")]);
    mock.directClient.mockReturnValue(db.client);
    mock.readAccountsFor.mockResolvedValue([account("a", 1320), account("b", 0)]);
    const read = await listPendingConsumptionForReservations(["stays-1"]);
    expect(read).toEqual({ state: "ready", bills: [expect.objectContaining({ accountId: "a", roomNumber: "6", status: "open",
      reservationExternalId: "stays-1", guestName: "Klara", stayCheckOut: "2026-12-11", totalCents: 1320 })] });
    expect(db.calls).toContainEqual(["neq", ["status", "paga"]]);
    expect(db.calls).toContainEqual(["in", ["stays_reservation_id", ["stays-1"]]]);
    expect(pendingConsumptionCentsByReservation(read.state === "ready" ? read.bills : [])).toEqual(new Map([["stays-1", 1320]]));
  });

  it("não conta de novo a conta que já virou cobrança nem a excluída localmente", async () => {
    mock.directClient.mockReturnValue(fakeClient([row("a"), row("b"), row("c")]).client);
    mock.readAccountsFor.mockResolvedValue([account("a", 1000, "closed_pending_payment"), account("b", 500), account("c", 700)]);
    mock.imported.mockResolvedValue({ state: "connected", charges: [{ accountId: "a", status: "active" }] });
    mock.exclusions.mockResolvedValue({ state: "connected", exclusions: [{ accountId: "b", excluded: true }] });
    const read = await listPendingConsumptionForReservations(["stays-1"]);
    expect(read.state === "ready" && read.bills.map(bill => bill.accountId)).toEqual(["c"]);
  });

  it("falha de leitura nunca vira lista vazia", async () => {
    mock.directClient.mockReturnValue(fakeClient([], { error: true }).client);
    expect(await listPendingConsumptionForReservations(["stays-1"])).toEqual({ state: "unavailable", issue: "database_error" });
    mock.directClient.mockReturnValue(fakeClient([row("a")], { count: 2 }).client);
    expect(await listUnpaidConsumptionAfterCheckout("2026-12-14")).toEqual({ state: "unavailable", issue: "bills_incomplete" });
    mock.directClient.mockReturnValue(fakeClient([row("a")]).client);
    mock.readAccountsFor.mockResolvedValue([account("a", 1320)]);
    mock.imported.mockResolvedValue({ state: "unavailable", charges: [] });
    expect((await listPendingConsumptionForReservations(["stays-1"])).state).toBe("unavailable");
    mock.directClient.mockReturnValue(null);
    expect(await listUnpaidConsumptionAfterCheckout("2026-12-14")).toEqual({ state: "unavailable", issue: "database_unconfigured" });
  });

  it("alerta usa check-out antes de hoje", async () => {
    const db = fakeClient([row("a")]);
    mock.directClient.mockReturnValue(db.client);
    mock.readAccountsFor.mockResolvedValue([account("a", 1320)]);
    const read = await listUnpaidConsumptionAfterCheckout("2026-12-14");
    expect(read.state === "ready" && read.bills).toHaveLength(1);
    expect(db.calls).toContainEqual(["lt", ["stay_check_out", "2026-12-14"]]);
    expect(mock.imported).not.toHaveBeenCalled();
  });

  it("sem reserva pedida não consulta o banco", async () => {
    expect(await listPendingConsumptionForReservations([])).toEqual({ state: "ready", bills: [] });
    expect(mock.directClient).not.toHaveBeenCalled();
  });
});
