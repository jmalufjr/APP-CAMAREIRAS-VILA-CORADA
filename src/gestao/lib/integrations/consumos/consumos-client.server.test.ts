import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { getConsumptionAccount, listConsumptionAccounts, listConsumptionRooms } from "./consumos-client.server";

const account = (id: string) => ({
  account_id: id, property_id: "vila-corada", currency: "BRL", room_id: "room-7", version: 1,
  status: "open", room_number: "7", guest_slot: "unica",
  reservation: { stays_id: null, link_status: "unlinked" },
  items: [{ id: "minibar:1", product_id: "1", category: "minibar", description: "Água", quantity: 2, total_cents: 1000, service_charge_cents: 0 }],
  payment_data_quality: "not_recorded",
  totals: { gross_cents: 1000, service_charge_cents: 0, total_cents: 1000, reported_paid_cents: null },
  updated_at: "2026-09-20T18:40:00Z",
});

describe("consulta de consumos em homologação", () => {
  beforeEach(() => {
    delete process.env.CONSUMOS_SOURCE;
    delete process.env.CONSUMOS_PRODUCTION_SERVICE_TOKEN;
    process.env.CONSUMOS_HOMOLOGATION_SERVICE_TOKEN = "synthetic-test-token";
    process.env.CONSUMOS_HOMOLOGATION_VERCEL_BYPASS = "synthetic-test-bypass";
  });
  afterEach(() => {
    delete process.env.CONSUMOS_SOURCE;
    delete process.env.CONSUMOS_PRODUCTION_SERVICE_TOKEN;
    delete process.env.CONSUMOS_HOMOLOGATION_SERVICE_TOKEN;
    delete process.env.CONSUMOS_HOMOLOGATION_VERCEL_BYPASS;
    vi.unstubAllGlobals();
  });

  it("não consulta nem inventa dados sem configuração", async () => {
    delete process.env.CONSUMOS_HOMOLOGATION_SERVICE_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await listConsumptionAccounts()).toEqual({ state: "unconfigured", source: "homologation" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lê todas as páginas sem gravar dados nem aceitar resposta parcial", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("a")], has_more: true, next_cursor: "next" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("b")], has_more: false, next_cursor: null }) });
    vi.stubGlobal("fetch", fetchMock);
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    if (result.state === "ready") expect(result.accounts.map(value => value.account_id)).toEqual(["a", "b"]);
    if (result.state === "ready") expect(result.accounts[0].items[0].product_id).toBe("1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store", redirect: "manual", headers: { Authorization: "Bearer synthetic-test-token" } });
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get("cursor")).toBe("next");
  });

  it("rejeita cursores repetidos e contas inválidas", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("a")], has_more: true, next_cursor: "repeat" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("b")], has_more: true, next_cursor: "repeat" }) }));
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "homologation", issue: "pagination_cursor" });
  });

  it("não aceita selo de vínculo sem o ID real da reserva", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      data: [{ ...account("a"), reservation: { stays_id: null, link_status: "linked" } }], has_more: false,
    }) }));
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "homologation", issue: "reservation_link" });
  });

  it("consulta uma conta atual e o mapeamento de suítes sem escrever na origem", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => account(id) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: "room-7", number: "7", property_id: "vila-corada", stays_listing_id: "listing-synthetic" }], has_more: false }) });
    vi.stubGlobal("fetch", fetchMock);
    expect((await getConsumptionAccount(id))?.account_id).toBe(id);
    expect(await listConsumptionRooms()).toEqual([{ id: "room-7", number: "7", stays_listing_id: "listing-synthetic" }]);
    expect(fetchMock.mock.calls.map(call => call[1].method ?? "GET")).toEqual(["GET", "GET"]);
  });

  it("não exibe um retrato parcial se a página seguinte falhar", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("a")], has_more: true, next_cursor: "next" }) })
      .mockResolvedValueOnce({ ok: false }));
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "homologation", issue: "http_0" });
  });

  it("repete uma falha transitória sem duplicar nem descartar a conta", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("recovered")], has_more: false }) });
    vi.stubGlobal("fetch", fetchMock);
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    if (result.state === "ready") expect(result.accounts).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("não repete recusa de autenticação", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    vi.stubGlobal("fetch", fetchMock);
    expect(await listConsumptionAccounts()).toEqual({ state: "unavailable", source: "homologation", issue: "http_401" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("repete uma interrupção de rede uma vez", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("synthetic timeout"), { name: "TimeoutError" }))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [account("recovered")], has_more: false }) });
    vi.stubGlobal("fetch", fetchMock);
    expect((await listConsumptionAccounts()).state).toBe("ready");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("exige token próprio para produção e nunca usa bypass de homologação", async () => {
    process.env.CONSUMOS_SOURCE = "production";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await listConsumptionAccounts()).toEqual({ state: "unconfigured", source: "production" });
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.CONSUMOS_PRODUCTION_SERVICE_TOKEN = "synthetic-production-token";
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [account("prod-a")], has_more: false }) });
    const result = await listConsumptionAccounts();
    expect(result.state).toBe("ready");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(url).origin).toBe("https://app-camareiras-vila-corada.vercel.app");
    expect(new URL(url).searchParams.has("x-vercel-protection-bypass")).toBe(false);
    expect(options.headers.Authorization).toBe("Bearer synthetic-production-token");
  });
});
