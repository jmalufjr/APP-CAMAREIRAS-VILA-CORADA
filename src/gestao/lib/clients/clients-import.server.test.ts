import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const sync = vi.fn();
const pending = vi.fn();
const attach = vi.fn();
vi.mock("./clients.server", () => ({ syncReservationClients: (...args: unknown[]) => sync(...args), pendingIssuedNotes: (...args: unknown[]) => pending(...args) }));
vi.mock("./client-notes.server", () => ({ attachIssuedNote: (...args: unknown[]) => attach(...args) }));
vi.mock("@/gestao/lib/integrations/stays/stays-connection.server", () => ({
  resolveStaysConnection: () => ({ state: "ready", baseUrl: "https://example.stays.net", login: "synthetic-login", password: "synthetic-password" }),
}));

import { importNotesBatch, importRange, importStaysBatch } from "./clients-import.server";

// Dados sintéticos (ninguém de verdade).
const NOW = new Date("2026-12-03T15:00:00Z");
const reservation = (n: number) => ({ _id: `res-${n}`, id: `R${n}`, _idlisting: "listing-1", _idclient: n % 2 ? "client-1" : `client-${n}`,
  checkInDate: "2023-12-10", checkOutDate: "2023-12-12", type: "booked", guests: 1, price: { _f_total: 100 }, stats: { _f_totalPaid: 0 } });
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

describe("importRange", () => {
  it("tudo = 36 meses para trás; últimos meses = 2; as próximas chegadas (12 meses) sempre", () => {
    expect(importRange("full", NOW)).toEqual({ first: "2023-12", last: "2027-12" });
    expect(importRange("recent", NOW)).toEqual({ first: "2026-10", last: "2027-12" });
    // Virada de ano no fuso de Brasília: 1º de janeiro às 01h UTC ainda é 31 de dezembro aqui.
    expect(importRange("recent", new Date("2027-01-01T01:00:00Z")).first).toBe("2026-10");
  });
});

describe("importStaysBatch", () => {
  let calls: string[];
  beforeEach(() => {
    calls = [];
    sync.mockReset().mockResolvedValue({ state: "saved", count: 2 });
    vi.stubGlobal("fetch", vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      calls.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/external/v1/booking/reservations") {
        const skip = Number(url.searchParams.get("skip"));
        return json(skip === 0 ? Array.from({ length: 20 }, (_, index) => reservation(index + 1)) : [reservation(21)]);
      }
      if (url.pathname.includes("/clients/")) return json({ name: "Cliente Sintético" });
      return json({ guestsDetails: { list: [{ name: "Cliente Sintético", primary: true }] } });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lê a página de chegadas do mês, grava cada reserva e devolve o próximo lote", async () => {
    const first = await importStaysBatch("full", null, NOW);
    expect(first).toMatchObject({ state: "next", next: { month: "2023-12", skip: 20 }, reservations: 20, people: 40, failed: 0,
      progress: { step: 1, total: 49, label: "dez/2023" } });
    expect(calls[0]).toBe("/external/v1/booking/reservations?from=2023-12-01&to=2023-12-31&dateType=arrival&skip=0&limit=20");
    // O cadastro do titular repetido (client-1) é lido uma vez só no lote.
    expect(calls.filter(call => call === "/external/v1/booking/clients/client-1")).toHaveLength(1);
    expect(sync).toHaveBeenCalledTimes(20);
    expect(sync.mock.calls[0][1]).toBe("importacao");

    const second = await importStaysBatch("full", { month: "2023-12", skip: 20 }, NOW);
    expect(second).toMatchObject({ state: "next", next: { month: "2024-01", skip: 0 }, reservations: 1 });
    const last = await importStaysBatch("full", { month: "2027-12", skip: 20 }, NOW);
    expect(last).toMatchObject({ state: "done", next: null, progress: { step: 49, total: 49 } });
  });

  it("recusa cursor fora do período ou torto (sem chamar a Stays)", async () => {
    for (const cursor of [{ month: "2020-01", skip: 0 }, { month: "2023-13", skip: 0 }, { month: "2024-01", skip: -1 }, { month: "2024-01", skip: 1.5 }])
      expect(await importStaysBatch("full", cursor, NOW)).toEqual({ state: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("banco sem o cadastro: para e avisa; reserva que a Stays não abre só conta como falha", async () => {
    sync.mockResolvedValue({ state: "missing" });
    expect(await importStaysBatch("recent", null, NOW)).toEqual({ state: "missing" });
    sync.mockResolvedValue({ state: "saved", count: 1 });
    vi.stubGlobal("fetch", vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname === "/external/v1/booking/reservations") return json([reservation(1), reservation(2)]);
      if (url.pathname.endsWith("/R2")) return new Response("{}", { status: 404 });
      return json({});
    }));
    expect(await importStaysBatch("recent", null, NOW)).toMatchObject({ state: "next", reservations: 1, failed: 1, next: { month: "2026-11", skip: 0 } });
  });
});

describe("importNotesBatch", () => {
  beforeEach(() => { pending.mockReset(); attach.mockReset(); });
  it("liga cada nota pendente e segue o cursor; o que não deu para ligar só fica de fora", async () => {
    pending.mockResolvedValue({ state: "ready", scanned: 3, next: { kind: "consumption", after: null }, notes: [
      { kind: "lodging", id: "00000000-0000-4000-8000-000000000001", externalId: "res-1", reference: "R1" },
      { kind: "lodging", id: "00000000-0000-4000-8000-000000000002", externalId: "res-2", reference: null },
    ] });
    attach.mockResolvedValueOnce({ state: "linked", clientId: "x" }).mockResolvedValueOnce({ state: "reservation_unconfirmed" });
    expect(await importNotesBatch(null, "ana")).toEqual({ state: "next", next: { kind: "consumption", after: null }, linked: 1, skipped: 1, scanned: 3 });
    expect(pending).toHaveBeenCalledWith({ kind: "lodging", after: null });
    expect(attach.mock.calls[0][0]).toMatchObject({ kind: "lodging", reference: "R1", actor: "ana", askStays: false });
  });
  it("cursor torto não consulta nada; banco fora do ar para a importação", async () => {
    expect(await importNotesBatch({ kind: "lodging", after: "x'; drop" }, "ana")).toEqual({ state: "invalid" });
    expect(pending).not.toHaveBeenCalled();
    pending.mockResolvedValue({ state: "ready", scanned: 1, next: null, notes: [{ kind: "consumption", id: "00000000-0000-4000-8000-000000000003", externalId: "e", reference: "R3" }] });
    attach.mockResolvedValue({ state: "unavailable" });
    expect(await importNotesBatch({ kind: "consumption", after: null }, "ana")).toEqual({ state: "unavailable" });
  });
});
