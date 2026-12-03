import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ source: vi.fn(), from: vi.fn(), rpc: vi.fn(), pricing: vi.fn(), commissions: vi.fn(), history: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: mock.from, rpc: mock.rpc }) }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: mock.source, getStaysReservationCores: vi.fn(async () => new Map()) }));
vi.mock("./reservation-pricing.server", () => ({ listPriceBooks: mock.pricing }));
vi.mock("./reservation-commission.server", () => ({ listReservationCommissions: mock.commissions }));

import { parseStaysReservations } from "@/gestao/lib/integrations/stays/stays-contract";
import { syncAutomaticOtaBatches } from "./auto-ota-batches.server";

import { removeCancelledFromOpenBatches } from "./auto-ota-batches.server";

const reservation = parseStaysReservations([{ _id: "synthetic-booking", id: "QA", _idlisting: "room", type: "booked",
  checkInDate: "2026-10-27", checkOutDate: "2026-10-31", guests: 1, partner: { name: "Booking.com" },
  price: { currency: "BRL", _f_total: 100, hostingDetails: { _f_total: 100 }, extrasDetails: { _f_total: 0 } },
  stats: { _f_totalPaid: 0 } }])[0];

describe("agrupamento automático OTA", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-key");
    mock.history = [];
    mock.source.mockReset().mockResolvedValue({ state: "connected", complete: true, reservations: [reservation],
      listings: [{ externalId: "room", internalName: "Suíte sintética" }], syncedAt: "2026-10-04T12:00:00Z" });
    mock.pricing.mockReset().mockResolvedValue({ state: "connected", books: new Map() });
    mock.commissions.mockReset().mockResolvedValue({ state: "connected", commissions: new Map() });
    mock.from.mockReset().mockImplementation((table: string) => {
      const chain = { select: () => chain, eq: () => chain,
        single: async () => ({ data: { id: "property" }, error: null }),
        range: async () => ({ data: table === "ota_settlement_items" ? mock.history : [], error: null }),
      };
      return chain;
    });
    mock.rpc.mockReset().mockImplementation(async (name: string) => ({ data: name === "prepare_stays_charge"
      ? "90000000-0000-4000-8000-000000000001" : { state: "updated", added: 1, full: false }, error: null }));
  });

  it("não escreve quando a cobertura da Stays está incompleta", async () => {
    mock.source.mockResolvedValue({ state: "unavailable" });
    expect(await syncAutomaticOtaBatches()).toEqual({ state: "unavailable" });
    expect(mock.from).not.toHaveBeenCalled();
  });

  it("inclui a hospedagem no mês do checkout sem confirmar comissão ausente", async () => {
    expect(await syncAutomaticOtaBatches()).toEqual({ state: "ready", added: 1, batchesTouched: 1, reviewCount: 0, removed: 0 });
    const call = mock.rpc.mock.calls.find(([name]) => name === "append_automatic_ota_batch")![1];
    expect(call).toMatchObject({ target_key: "booking:2026-10:1", target_date: "2026-11-06",
      candidate_items: [{ source_cents: 10000, commission_cents: 0, commission_confirmed: false }] });
  });

  it("respeita uma reserva já colocada ou retirada manualmente de um lote", async () => {
    mock.history = [{ charge: { reservation_external_id: reservation.externalId } }];
    expect(await syncAutomaticOtaBatches()).toEqual({ state: "ready", added: 0, batchesTouched: 0, reviewCount: 0, removed: 0 });
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});

describe("reserva cancelada sai do lote aberto", () => {
  const batch = (items: unknown[]) => ({ id: "b1", version: 7, title: "Booking · check-outs 2026-11", channel: "booking", expected_date: "2026-12-04", items });
  const item = (charge: string, ext: string, ref: string, active = true) => ({ charge_id: charge, source_cents: 10000, commission_cents: 1800,
    commission_confirmed: true, active, charge: { reservation_external_id: ext, reservation_reference: ref } });
  const fakeClient = (rows: unknown[]) => {
    const rpc = vi.fn(async () => ({ data: "b1", error: null }));
    const chain = { select: () => chain, eq: () => chain, range: async () => ({ data: rows, error: null }) };
    return { client: { from: () => chain, rpc } as never, rpc };
  };

  it("tira só a cancelada sem pagamento e mantém as outras com os mesmos valores", async () => {
    const { client, rpc } = fakeClient([batch([item("c1", "r1", "QA01"), item("c2", "r2", "QA02"), item("c3", "r3", "QA03", false)])]);
    const result = await removeCancelledFromOpenBatches(client, "property", [
      { externalId: "r1", status: "canceled", paidCents: 0 }, { externalId: "r2", status: "booked", paidCents: 0 }]);
    expect(result).toEqual({ state: "ready", removed: 1 });
    const [name, args] = rpc.mock.calls[0] as unknown as [string, { payload: unknown } & Record<string, unknown>];
    expect(name).toBe("mutate_ota_batch_reviewed");
    expect(args).toMatchObject({ target_batch: "b1", expected_version: 7, action_name: "save", actor_name: "Sistema Vila Corada",
      reason_text: "Reserva cancelada na Stays, sem pagamento: QA01" });
    expect(args.payload).toMatchObject({ title: "Booking · check-outs 2026-11", channel: "booking", expected_date: "2026-12-04",
      items: [{ charge_id: "c2", source_cents: 10000, commission_cents: 1800, commission_confirmed: true }] });
  });

  it("cancelada com pagamento (multa, não reembolsável) continua no lote", async () => {
    const { client, rpc } = fakeClient([batch([item("c1", "r1", "QA01")])]);
    expect(await removeCancelledFromOpenBatches(client, "property", [{ externalId: "r1", status: "canceled", paidCents: 5000 }]))
      .toEqual({ state: "ready", removed: 0 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("lote sem cancelada não grava nada nem consulta a Stays", async () => {
    const { client, rpc } = fakeClient([batch([item("c2", "r2", "QA02")])]);
    const lookup = vi.fn(async () => new Map());
    expect(await removeCancelledFromOpenBatches(client, "property", [{ externalId: "r2", status: "booked", paidCents: 0 }], lookup))
      .toEqual({ state: "ready", removed: 0 });
    expect(rpc).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("a listagem da Stays não traz cancelada: a reserva do lote que sumiu dela é consultada pelo código", async () => {
    const { client, rpc } = fakeClient([batch([item("c1", "r1", "QA01"), item("c2", "r2", "QA02"), item("c4", "r4", "QA04")])]);
    const lookup = vi.fn(async (refs: readonly string[]) => new Map([["QA01", { externalId: "r1", status: "canceled", paidCents: 0 }],
      ["QA04", { externalId: "outra-reserva", status: "canceled", paidCents: 0 }]].filter(([ref]) => refs.includes(ref as string)) as [string, { externalId: string; status: string; paidCents: number }][]));
    const result = await removeCancelledFromOpenBatches(client, "property", [{ externalId: "r2", status: "booked", paidCents: 0 }], lookup);
    expect(lookup).toHaveBeenCalledWith(["QA01", "QA04"]);
    // QA04 voltou com outro identificador: não é a mesma reserva, fica no lote.
    expect(result).toEqual({ state: "ready", removed: 1 });
    const args = (rpc.mock.calls[0] as unknown as [string, { payload: { items: { charge_id: string }[] } }])[1];
    expect(args.payload.items.map(i => i.charge_id)).toEqual(["c2", "c4"]);
  });
});
