import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { StaysApiError, StaysReadOnlyClient } from "./stays-client.server";
import { parseStaysReservations } from "./stays-contract";

const config = {
  baseUrl: "https://example.stays.net",
  login: "synthetic-login",
  password: "synthetic-password",
  timeoutMs: 20,
  maxAttempts: 2,
};

const listing = {
  _id: "listing-1",
  id: "L1",
  status: "active",
  internalName: "Suíte sintética",
  _mstitle: { pt_BR: "Suíte sintética" },
  _t_propertyTypeMeta: { _mstitle: { pt_BR: "Pousada" } },
  subtype: "entire_home",
  _i_maxGuests: 2,
  _i_rooms: 1,
  _i_beds: 1,
  _f_bathrooms: 1,
  _f_square: 25,
  deff_curr: "BRL",
  instantBooking: true,
};
const reservation = {
  _id: "reservation-1",
  id: "R1",
  _idlisting: "listing-1",
  _idclient: "client-1",
  checkInDate: "2026-08-01",
  checkOutDate: "2026-08-03",
  type: "booked",
  guests: 2,
  guestsDetails: { list: [{ name: "Hóspede principal", primary: true }] },
  price: { _f_total: 500 },
  stats: { _f_totalPaid: 100 },
};

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

describe("StaysReadOnlyClient", () => {
  it.each([true, false])("recupera extras incompletos por GET e isola falha complementar (%s)", available => {
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      expect(init?.method).toBe("GET");
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/extra-services")) return available ? json([{ _id: "service", _msname: { pt_BR: "Extra sintético" }, _f_val: 100 }]) : json({}, 404);
      if (path.endsWith("/payments")) return json([]);
      if (path.includes("/clients/")) return json({ name: "Hóspede sintético" });
      return json({ ...reservation, price: { _f_total: 600, hostingDetails: { _f_total: 500 }, extrasDetails: { _f_total: 100, fees: [], discounts: [] } } });
    });
    return new StaysReadOnlyClient(config, fetchMock as typeof fetch).getReservationDetail("R1").then(detail => {
      expect(detail).toMatchObject({ grossCents: 60000, extrasCents: 10000, paymentsState: "available", extrasBreakdown: { state: available ? "available" : "partial" } });
      expect(detail.extrasBreakdown?.items).toHaveLength(available ? 1 : 0);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });
  });
  it("carrega detalhe, cliente e pagamentos exclusivamente por GET", async () => {
    const requests: { method: string; pathname: string }[] = [];
    const detailed = {
      ...reservation,
      checkInTime: "14:00",
      checkOutTime: "10:00",
      creationDateTime: "2026-07-01T10:30:00Z",
      guestsDetails: {
        adults: 2, children: 0, infants: 0,
        list: [{ name: "Hóspede Teste", email: "teste@example.test", primary: true, type: "adult", phones: [{ iso: "BR" }] }],
      },
      price: {
        currency: "BRL", _f_total: 500,
        hostingDetails: { _f_nightPrice: 250, _f_total: 500 },
        extrasDetails: { _f_total: 0 },
      },
      agent: { name: "Canal Teste" },
      partner: { name: "API booking.com" },
    };
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({ method: init?.method ?? "GET", pathname: url.pathname });
      if (url.pathname.endsWith("/payments")) return json([{
        _id: "payment-1", type: "credit", status: "completed", _f_val: 100,
        expirationDate: "2026-07-01", paymentDate: "2026-07-01",
      }]);
      if (url.pathname.includes("/clients/")) return json({
        _id: "client-1", name: "Hóspede Teste", email: "teste@example.test",
        clientSource: "website", creationDate: "2026-06-30",
      });
      return json(detailed);
    });
    const detail = await new StaysReadOnlyClient(config, fetchMock as typeof fetch).getReservationDetail("R1");
    expect(detail).toMatchObject({
      reference: "R1", originName: "API booking.com", agentName: "Canal Teste", nightlyCents: 25_000,
      client: { name: "Hóspede Teste", source: "website" },
      payments: [{ externalId: "payment-1", amountCents: 10_000, status: "completed" }],
      paymentsState: "available",
      guestsList: [{ name: "Hóspede Teste", primary: true }],
    });
    expect(requests).toHaveLength(3);
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("rejeita referência insegura antes de consultar a rede", async () => {
    const fetchMock = vi.fn();
    await expect(new StaysReadOnlyClient(config, fetchMock as typeof fetch).getReservationDetail("../segredo"))
      .rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserva o núcleo validado na listagem quando o detalhe vem parcial", async () => {
    const fallback = parseStaysReservations([reservation])[0];
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/payments")) return json([]);
      if (url.pathname.includes("/clients/")) return json({ name: "Titular cadastrado" });
      return json({
        ...reservation,
        stats: {},
        guestsDetails: { list: {} },
      });
    });
    const detail = await new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getReservationDetail("R1", fallback);
    expect(detail).toMatchObject({
      reference: "R1",
      externalId: "reservation-1",
      client: { name: "Titular cadastrado" },
      guestsList: [],
    });
  });

  it("lê somente o hóspede principal sem buscar cliente ou pagamentos", async () => {
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      void args;
      return json({
        ...reservation,
        guestsDetails: {
          list: [
            { name: "Acompanhante", primary: false },
            { name: "Hóspede principal", primary: true },
          ],
        },
      });
    });
    await expect(new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getReservationPrimaryGuestName("R1")).resolves.toBe("Hóspede principal");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
  });

  it("aceita o único hóspede quando Stays omite a marca primary", async () => {
    const fetchMock = vi.fn(async () => json({
      ...reservation,
      guests: 1,
      guestsDetails: { list: [{ name: "Hóspede único sem marcação" }] },
    }));
    await expect(new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getReservationPrimaryGuestName("R1")).resolves.toBe("Hóspede único sem marcação");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("usa o cadastro do cliente quando o detalhe não traz a lista de hóspedes", async () => {
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("/clients/")) return json({ name: "Titular cadastrado" });
      return json({ ...reservation, guestsDetails: { adults: 2 } });
    });
    await expect(new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getReservationPrimaryGuestName("R1")).resolves.toBe("Titular cadastrado");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("usa o clientId da listagem quando o detalhe parcial não pode ser parseado", async () => {
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("/clients/")) return json({ name: "Titular cadastrado" });
      return json({ ...reservation, stats: {}, guestsDetails: { list: {} } });
    });
    await expect(new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getReservationPrimaryGuestName("R1", "client-1")).resolves.toBe("Titular cadastrado");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("preserva o detalhe da reserva quando cliente ou pagamentos estão indisponíveis", async () => {
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/payments")) return json({ message: "temporary" }, 503);
      if (url.pathname.includes("/clients/")) return json({ message: "not found" }, 404);
      return json(reservation);
    });
    const detail = await new StaysReadOnlyClient(config, fetchMock as typeof fetch).getReservationDetail("R1");
    expect(detail).toMatchObject({
      reference: "R1", client: null, payments: [], paymentsState: "unavailable",
    });
  });

  it("lê financeiro pelo mesmo detalhe completo usado na reserva", async () => {
    const requests: string[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push(url.pathname);
      expect(init?.method).toBe("GET");
      if (url.pathname.endsWith("/payments")) return json([{
        _id: "payment-1", _idpaymentProvider: "provider-1", type: "credit",
        status: "completed", _f_val: 100, expirationDate: "2026-07-01",
        paymentDate: "2026-07-01",
      }]);
      return json(reservation);
    });
    const financial = await new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getReservationFinancialDetail("R1");
    expect(financial).toMatchObject({
      reservation: { externalId: "reservation-1" },
      guestName: "Hóspede principal",
      payments: [{ externalId: "payment-1", amountCents: 10_000 }],
    });
    expect(requests).toEqual([
      "/external/v1/booking/reservations/R1",
      "/external/v1/booking/reservations/R1/payments",
      "/external/v1/booking/clients/client-1",
    ]);
  });

  it("usa somente GET, paginação limitada e retorna cobertura sanitizada", async () => {
    const requests: { method: string; url: URL; authorization: string | null }[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({ method: init?.method ?? "GET", url, authorization: new Headers(init?.headers).get("authorization") });
      return json(url.pathname.includes("listings") ? [listing] : [reservation]);
    });
    const coverage = await new StaysReadOnlyClient(config, fetchMock as typeof fetch).getCoverage({
      from: "2026-08-01",
      to: "2026-08-31",
    });
    expect(coverage.listings).toHaveLength(1);
    expect(coverage.reservations).toHaveLength(1);
    expect(coverage.reservations[0].grossCents).toBe(50_000);
    expect(coverage.reservations[0].primaryGuestName).toBe("Hóspede principal");
    expect(requests).toHaveLength(5);
    for (const request of requests) {
      expect(request.method).toBe("GET");
      expect(request.url.searchParams.get("skip")).toBe("0");
      expect(request.url.searchParams.get("limit")).toBe("20");
      expect(request.authorization).toMatch(/^Basic /);
    }
    const listingStatuses = requests
      .filter((request) => request.url.pathname.includes("listings"))
      .map((request) => request.url.searchParams.get("status"));
    expect(listingStatuses.sort()).toEqual(["active", "draft", "hidden", "inactive"]);
  });

  it("preserva a ordem recebida da Stays para as reservas", async () => {
    const laterInSource = {
      ...reservation,
      _id: "reservation-2",
      id: "R2",
      creationDateTime: "2026-08-02T10:00:00Z",
    };
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      return json(url.pathname.includes("listings") ? [listing] : [laterInSource, reservation]);
    });
    const coverage = await new StaysReadOnlyClient(config, fetchMock as typeof fetch).getCoverage({
      from: "2026-08-01", to: "2026-08-31",
    });
    expect(coverage.reservations.map((item) => item.reference)).toEqual(["R2", "R1"]);
  });

  it("repete GET transitório e não repete erro 4xx", async () => {
    let listingAttempts = 0;
    const sleep = vi.fn(async () => undefined);
    const transientFetch = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("listings") && url.searchParams.get("status") === "active" && listingAttempts++ === 0) return json({ message: "temporary" }, 503);
      return json(url.pathname.includes("listings") ? [listing] : [reservation]);
    });
    await expect(new StaysReadOnlyClient(config, transientFetch as typeof fetch, sleep).getCoverage({
      from: "2026-08-01",
      to: "2026-08-31",
    })).resolves.toMatchObject({
      listings: [{ externalId: "listing-1", reference: "L1", status: "active" }],
    });
    expect(listingAttempts).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);

    const clientErrorFetch = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      return url.pathname.includes("reservations") ? json({ message: "invalid" }, 400) : json([listing]);
    });
    await expect(new StaysReadOnlyClient(config, clientErrorFetch as typeof fetch).getCoverage({
      from: "2026-08-01",
      to: "2026-08-31",
    })).rejects.toMatchObject({ code: "STAYS_HTTP_ERROR", status: 400 });
    expect(clientErrorFetch).toHaveBeenCalledTimes(5);
  });

  it("espera bem mais quando a Stays avisa que há chamadas demais (429)", async () => {
    const waits = async (headers: Record<string, string>, maxAttempts: number) => {
      let limited = 0;
      const sleep = vi.fn(async () => undefined);
      const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
        const url = new URL(String(input));
        if (url.pathname.includes("reservations") && limited < maxAttempts - 1) {
          limited += 1;
          return new Response("{}", { status: 429, headers });
        }
        return json(url.pathname.includes("listings") ? [listing] : [reservation]);
      });
      const coverage = await new StaysReadOnlyClient({ ...config, maxAttempts }, fetchMock as typeof fetch, sleep)
        .getCoverage({ from: "2026-08-01", to: "2026-08-31" });
      expect(coverage.reservations).toHaveLength(1);
      return sleep.mock.calls.map((call) => (call as unknown[])[0]);
    };
    // Sem orientação da Stays: 1,5 s na primeira espera, 3 s na segunda (antes: 0,1 s e 0,2 s).
    expect(await waits({}, 3)).toEqual([1_500, 3_000]);
    // Com Retry-After: respeita o pedido, limitado a 5 s.
    expect(await waits({ "retry-after": "2" }, 2)).toEqual([2_000]);
    expect(await waits({ "retry-after": "120" }, 2)).toEqual([5_000]);
  });

  it("converte timeout em erro redigido", async () => {
    const timeoutFetch = vi.fn((_input: URL | RequestInfo, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
    }));
    const timeoutClient = new StaysReadOnlyClient({ ...config, maxAttempts: 1, timeoutMs: 1 }, timeoutFetch as typeof fetch);
    await expect(timeoutClient.getCoverage({ from: "2026-08-01", to: "2026-08-31" }))
      .rejects.toMatchObject({ code: "STAYS_TIMEOUT" });
  });

  it("deduplica entre páginas e respeita limites exatos e não múltiplos", async () => {
    const fullPage = Array.from({ length: 20 }, (_, index) => ({ ...listing, _id: `listing-${index}`, id: `L${index}` }));
    const exactLimitFetch = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      return json(url.pathname.includes("listings") ? fullPage : [reservation]);
    });
    const exact = await new StaysReadOnlyClient({ ...config, maxRecords: 20 }, exactLimitFetch as typeof fetch)
      .getCoverage({ from: "2026-08-01", to: "2026-08-31" });
    expect(exact.listings).toHaveLength(20);
    expect(exact.truncated.listings).toBe(true);
    expect(exactLimitFetch).toHaveBeenCalledTimes(5);

    const activePages = [
      fullPage,
      [
        { ...listing, _id: "listing-19", id: "L19" },
        ...Array.from({ length: 4 }, (_, index) => ({ ...listing, _id: `listing-${20 + index}`, id: `L${20 + index}` })),
      ],
      [{ ...listing, _id: "listing-24", id: "L24" }],
    ];
    const nonMultipleFetch = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("reservations")) return json([reservation]);
      return json(url.searchParams.get("status") === "active" ? activePages.shift() ?? [] : []);
    });
    const bounded = await new StaysReadOnlyClient({ ...config, maxRecords: 25 }, nonMultipleFetch as typeof fetch)
      .getCoverage({ from: "2026-08-01", to: "2026-08-31" });
    expect(bounded.listings).toHaveLength(25);
    expect(new Set(bounded.listings.map((item) => item.externalId)).size).toBe(25);
    expect(bounded.truncated.listings).toBe(true);
    const listingUrls = nonMultipleFetch.mock.calls
      .map(([input]) => new URL(String(input)))
      .filter((url) => url.pathname.includes("listings") && url.searchParams.get("status") === "active");
    expect(listingUrls.map((url) => url.searchParams.get("limit"))).toEqual(["20", "5", "1"]);
  });

  it("antecipa páginas de reservas com concorrência limitada e preserva a ordem", async () => {
    const reservations = Array.from({ length: 65 }, (_, index) => ({
      ...reservation,
      _id: `reservation-${index}`,
      id: `R${index}`,
    }));
    let activeReservationRequests = 0;
    let maximumConcurrency = 0;
    const requestedSkips: number[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("listings")) return json([listing]);
      const skip = Number(url.searchParams.get("skip"));
      const limit = Number(url.searchParams.get("limit"));
      requestedSkips.push(skip);
      activeReservationRequests += 1;
      maximumConcurrency = Math.max(maximumConcurrency, activeReservationRequests);
      await new Promise((resolve) => setTimeout(resolve, 2));
      activeReservationRequests -= 1;
      return json(reservations.slice(skip, skip + limit));
    });
    const coverage = await new StaysReadOnlyClient({
      ...config,
      maxRecords: 200,
      paginationConcurrency: 4,
    }, fetchMock as typeof fetch).getCoverage({ from: "2026-08-01", to: "2026-08-31" });
    expect(coverage.reservations).toHaveLength(65);
    expect(coverage.reservations.map((item) => item.reference)).toEqual(
      reservations.map((item) => item.id),
    );
    expect(coverage.truncated.reservations).toBe(false);
    expect(maximumConcurrency).toBe(4);
    expect(requestedSkips).toEqual([0, 20, 40, 60]);
  });

  it("envia a janela inclusiva solicitada e deduplica reservas nas fronteiras", async () => {
    const duplicateAtStart = { ...reservation, _id: "reservation-start", checkInDate: "2026-05-29", checkOutDate: "2026-06-01" };
    const duplicateAtEnd = { ...reservation, _id: "reservation-end", checkInDate: "2026-07-26", checkOutDate: "2026-07-29" };
    let reservationPage = 0;
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("listings")) return json([listing]);
      reservationPage += 1;
      return json(reservationPage === 1
        ? [duplicateAtStart, duplicateAtEnd, duplicateAtStart]
        : []);
    });
    const coverage = await new StaysReadOnlyClient(config, fetchMock as typeof fetch)
      .getCoverage({ from: "2026-06-01", to: "2026-07-26" });
    expect(coverage.reservations.map((item) => item.externalId)).toEqual([
      "reservation-start",
      "reservation-end",
    ]);
    const request = fetchMock.mock.calls
      .map(([input]) => new URL(String(input)))
      .find((url) => url.pathname.includes("reservations"));
    expect(request?.searchParams.get("from")).toBe("2026-06-01");
    expect(request?.searchParams.get("to")).toBe("2026-07-26");
    expect(request?.searchParams.get("dateType")).toBe("included");
    expect(coverage.window).toEqual({ from: "2026-06-01", to: "2026-07-26" });
  });

  it("rejeita configuração e página que violam limites", async () => {
    expect(() => new StaysReadOnlyClient({ ...config, maxRecords: 0 })).toThrow(/Configuração Stays inválida/);
    expect(() => new StaysReadOnlyClient({ ...config, maxAttempts: -1 })).toThrow(/Configuração Stays inválida/);
    expect(() => new StaysReadOnlyClient({ ...config, timeoutMs: 0 })).toThrow(/Configuração Stays inválida/);
    expect(() => new StaysReadOnlyClient({ ...config, paginationConcurrency: 5 })).toThrow(/Configuração Stays inválida/);

    const oversizedFetch = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("reservations")) return json([reservation]);
      return json(Array.from({ length: 21 }, (_, index) => ({ ...listing, _id: `listing-${index}`, id: `L${index}` })));
    });
    await expect(new StaysReadOnlyClient(config, oversizedFetch as typeof fetch)
      .getCoverage({ from: "2026-08-01", to: "2026-08-31" }))
      .rejects.toMatchObject({ code: "STAYS_PAGINATION_ERROR" });
  });

  it("encerra paginação com páginas cheias repetidas sem amplificar requests", async () => {
    const repeatedPage = Array.from({ length: 20 }, (_, index) => ({
      ...listing,
      _id: `listing-${index}`,
      id: `L${index}`,
    }));
    let listingCalls = 0;
    const repeatedFetch = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.includes("reservations")) return json([reservation]);
      listingCalls += 1;
      return json(repeatedPage);
    });
    const coverage = await new StaysReadOnlyClient({ ...config, maxRecords: 40 }, repeatedFetch as typeof fetch)
      .getCoverage({ from: "2026-08-01", to: "2026-08-31" });
    expect(coverage.listings).toHaveLength(20);
    expect(coverage.truncated.listings).toBe(true);
    expect(listingCalls).toBe(12);
  });

  it("nunca inclui credenciais nem corpo remoto no erro", async () => {
    const fetchMock = vi.fn(async () => json({ message: "remote detail with sensitive context" }, 401));
    const client = new StaysReadOnlyClient(config, fetchMock as typeof fetch);
    const error = await client.getCoverage({ from: "2026-08-01", to: "2026-08-31" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StaysApiError);
    expect(String(error)).not.toContain(config.login);
    expect(String(error)).not.toContain(config.password);
    expect(String(error)).not.toContain("remote detail");
  });
});
