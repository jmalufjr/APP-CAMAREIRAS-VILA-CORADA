import "server-only";
import { parseStaysExtras } from "./stays-extras";

import {
  getStaysPrimaryGuestName,
  parseStaysListings,
  parseStaysClient,
  parseStaysGuests,
  parseStaysPaymentProviders,
  parseStaysPaymentsPartial,
  parseStaysReservations,
  withStaysExtrasBreakdown,
  StaysContractError,
  type StaysReservationDetail,
  type StaysListingCore,
  type StaysReservationCore,
  type StaysPayment,
} from "./stays-contract";

export type StaysClientConfig = {
  baseUrl: string;
  login: string;
  password: string;
  timeoutMs?: number;
  maxAttempts?: number;
  maxRecords?: number;
  paginationConcurrency?: number;
};

export type StaysCoverage = {
  listings: readonly StaysListingCore[];
  reservations: readonly StaysReservationCore[];
  truncated: { listings: boolean; reservations: boolean };
  syncedAt: string;
  window: { from: string; to: string };
};

export class StaysApiError extends Error {
  constructor(
    readonly code: "STAYS_TIMEOUT" | "STAYS_HTTP_ERROR" | "STAYS_NETWORK_ERROR" | "STAYS_PAGINATION_ERROR",
    readonly status?: number,
  ) {
    super(status ? `Falha segura na leitura Stays (HTTP ${status}).` : "Falha segura na leitura Stays.");
    this.name = "StaysApiError";
  }
}

const retryStatuses = new Set([408, 425, 429, 500, 502, 503, 504]);
const RATE_LIMIT_WAIT_MS = 1_500;
const RATE_LIMIT_MAX_WAIT_MS = 5_000;

/**
 * A chave da Stays é a mesma do sistema principal. Quando a Stays avisa que há chamadas demais (429),
 * a área espera bem mais antes de tentar de novo (o tempo pedido pela Stays, limitado a 5 s), para
 * não disputar o limite com a sincronização do sistema principal.
 */
function rateLimitWaitMs(response: Response, attempt: number) {
  const seconds = Number(response.headers?.get?.("retry-after"));
  const asked = Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : RATE_LIMIT_WAIT_MS * attempt;
  return Math.min(asked, RATE_LIMIT_MAX_WAIT_MS);
}

function parseStaysGuestsPartial(payload: unknown) {
  try {
    return parseStaysGuests(payload);
  } catch {
    return [];
  }
}

function assertConfig(config: StaysClientConfig) {
  const url = new URL(config.baseUrl);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".stays.net")) throw new Error("Configuração Stays inválida.");
  if (!config.login || !config.password) throw new Error("Configuração Stays incompleta.");
  if (config.timeoutMs !== undefined && (!Number.isInteger(config.timeoutMs) || config.timeoutMs <= 0)) throw new Error("Configuração Stays inválida.");
  if (config.maxAttempts !== undefined && (!Number.isInteger(config.maxAttempts) || config.maxAttempts <= 0)) throw new Error("Configuração Stays inválida.");
  if (config.maxRecords !== undefined && (!Number.isInteger(config.maxRecords) || config.maxRecords <= 0)) throw new Error("Configuração Stays inválida.");
  return url;
}

export class StaysReadOnlyClient {
  private readonly baseUrl: URL;
  private readonly authorization: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly maxRecords: number;
  private readonly paginationConcurrency: number;

  constructor(
    config: StaysClientConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly sleep: (milliseconds: number) => Promise<void> =
      (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  ) {
    this.baseUrl = assertConfig(config);
    this.authorization = `Basic ${Buffer.from(`${config.login}:${config.password}`).toString("base64")}`;
    this.timeoutMs = config.timeoutMs ?? 8_000;
    this.maxAttempts = config.maxAttempts ?? 3;
    this.maxRecords = config.maxRecords ?? 200;
    this.paginationConcurrency = config.paginationConcurrency ?? 1;
    if (!Number.isInteger(this.paginationConcurrency) || this.paginationConcurrency < 1 || this.paginationConcurrency > 4) {
      throw new Error("Configuração Stays inválida.");
    }
  }

  private async getJson(path: string) {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      let waitMs = 100 * attempt;
      try {
        const response = await this.fetchImpl(new URL(path, this.baseUrl), {
          method: "GET",
          headers: { Accept: "application/json", Authorization: this.authorization },
          cache: "no-store",
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (response.ok) return await response.json() as unknown;
        if (!retryStatuses.has(response.status) || attempt === this.maxAttempts) {
          throw new StaysApiError("STAYS_HTTP_ERROR", response.status);
        }
        if (response.status === 429) waitMs = rateLimitWaitMs(response, attempt);
      } catch (error) {
        if (error instanceof StaysApiError) throw error;
        if (attempt === this.maxAttempts) {
          const timedOut = error instanceof DOMException && error.name === "TimeoutError";
          throw new StaysApiError(timedOut ? "STAYS_TIMEOUT" : "STAYS_NETWORK_ERROR");
        }
      }
      await this.sleep(waitMs);
    }
    throw new StaysApiError("STAYS_NETWORK_ERROR");
  }

  private async listPaginated<T extends { externalId: string }>(
    path: string,
    parse: (payload: unknown) => T[],
    concurrency = 1,
  ) {
    if (concurrency === 1) return this.listPaginatedSequential(path, parse);
    const records = new Map<string, T>();
    const pageSize = 20;
    let skip = 0;
    while (skip < this.maxRecords) {
      const requests: Array<{ skip: number; limit: number; promise: Promise<T[]> }> = [];
      for (let index = 0; index < concurrency && skip < this.maxRecords; index += 1) {
        const limit = Math.min(pageSize, this.maxRecords - skip);
        const separator = path.includes("?") ? "&" : "?";
        requests.push({
          skip,
          limit,
          promise: this.getJson(`${path}${separator}skip=${skip}&limit=${limit}`).then(parse),
        });
        skip += limit;
      }
      const pages = await Promise.all(requests.map((request) => request.promise));
      for (let index = 0; index < pages.length; index += 1) {
        const page = pages[index];
        const request = requests[index];
        if (page.length > request.limit) throw new StaysApiError("STAYS_PAGINATION_ERROR");
        for (const record of page) records.set(record.externalId, record);
        if (page.length < request.limit) return { records: [...records.values()], truncated: false };
      }
    }
    return { records: [...records.values()], truncated: true };
  }

  private async listPaginatedSequential<T extends { externalId: string }>(path: string, parse: (payload: unknown) => T[]) {
    const records = new Map<string, T>();
    let skip = 0;
    let requestCount = 0;
    const maxRequests = Math.ceil(this.maxRecords / 20) + 1;
    while (records.size < this.maxRecords && requestCount < maxRequests) {
      const limit = Math.min(20, this.maxRecords - records.size);
      const separator = path.includes("?") ? "&" : "?";
      const page = parse(await this.getJson(`${path}${separator}skip=${skip}&limit=${limit}`));
      requestCount += 1;
      if (page.length > limit) throw new StaysApiError("STAYS_PAGINATION_ERROR");
      for (const record of page) records.set(record.externalId, record);
      skip += page.length;
      if (page.length < limit) return { records: [...records.values()], truncated: false };
      if (records.size >= this.maxRecords) return { records: [...records.values()], truncated: true };
    }
    return { records: [...records.values()], truncated: true };
  }

  private async listListings() {
    const pages = await Promise.all(["active", "inactive", "hidden", "draft"].map((status) =>
      this.listPaginated(`/external/v1/content/listings?status=${status}`, parseStaysListings),
    ));
    const records = new Map<string, StaysListingCore>();
    for (const page of pages) for (const listing of page.records) records.set(listing.externalId, listing);
    return { records: [...records.values()], truncated: pages.some((page) => page.truncated) };
  }

  async getCoverage(window: { from: string; to: string }): Promise<StaysCoverage> {
    const [listingPage, reservationPage] = await Promise.all([
      this.listListings(),
      this.listPaginated(
        `/external/v1/booking/reservations?from=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}&dateType=included`,
        parseStaysReservations,
        this.paginationConcurrency,
      ),
    ]);
    return {
      listings: listingPage.records,
      reservations: reservationPage.records,
      truncated: { listings: listingPage.truncated, reservations: reservationPage.truncated },
      syncedAt: new Date().toISOString(),
      window,
    };
  }

  async getListings() {
    return this.listListings();
  }

  /**
   * Uma página (até 20) das reservas com chegada no período, para a importação do cadastro de clientes. Reserva que
   * não deu para ler fica de fora (não derruba a página); more = pode haver outra página depois desta.
   */
  async listReservationsByArrival(window: { from: string; to: string }, skip: number): Promise<{ records: StaysReservationCore[]; more: boolean }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(window.from) || !/^\d{4}-\d{2}-\d{2}$/.test(window.to) || !Number.isInteger(skip) || skip < 0) {
      throw new StaysApiError("STAYS_HTTP_ERROR", 400);
    }
    const payload = await this.getJson(`/external/v1/booking/reservations?from=${window.from}&to=${window.to}&dateType=arrival&skip=${skip}&limit=20`);
    if (!Array.isArray(payload)) throw new StaysContractError();
    if (payload.length > 20) throw new StaysApiError("STAYS_PAGINATION_ERROR");
    const records = payload.flatMap((item) => {
      try {
        return parseStaysReservations([item]);
      } catch {
        return [];
      }
    });
    return { records, more: payload.length === 20 };
  }

  /**
   * Só o que o cadastro de clientes usa de uma reserva: a lista de hóspedes e o cadastro do titular (sem pagamentos e
   * extras). clients = cache por cadastro do titular, para o mesmo cliente não ser lido duas vezes no mesmo lote.
   */
  async getReservationPeople(
    reservation: StaysReservationCore,
    clients: Map<string, Promise<ReturnType<typeof parseStaysClient> | null>>,
  ): Promise<Pick<StaysReservationDetail, "externalId" | "reference" | "clientId" | "client" | "guestsList" | "primaryGuestName" | "checkInDate" | "checkOutDate">> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reservation.reference)) throw new StaysApiError("STAYS_HTTP_ERROR", 400);
    const payload = await this.getJson(`/external/v1/booking/reservations/${encodeURIComponent(reservation.reference)}`);
    let client: ReturnType<typeof parseStaysClient> | null = null;
    if (reservation.clientId) {
      let pending = clients.get(reservation.clientId);
      if (!pending) {
        pending = this.getJson(`/external/v1/booking/clients/${encodeURIComponent(reservation.clientId)}`)
          .then((value) => parseStaysClient(value))
          .catch(() => null);
        clients.set(reservation.clientId, pending);
      }
      client = await pending;
    }
    return {
      externalId: reservation.externalId,
      reference: reservation.reference,
      clientId: reservation.clientId,
      primaryGuestName: reservation.primaryGuestName,
      checkInDate: reservation.checkInDate,
      checkOutDate: reservation.checkOutDate,
      guestsList: parseStaysGuestsPartial(payload),
      client,
    };
  }

  async getReservationDetail(
    reference: string,
    fallbackReservation?: StaysReservationCore,
  ): Promise<StaysReservationDetail> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) throw new StaysApiError("STAYS_HTTP_ERROR", 400);
    const path = `/external/v1/booking/reservations/${encodeURIComponent(reference)}`;
    const reservationPayload = await this.getJson(path);
    let reservation: StaysReservationCore;
    try {
      [reservation] = parseStaysReservations([reservationPayload]);
    } catch (error) {
      if (!fallbackReservation) throw error;
      reservation = fallbackReservation;
    }
    const [paymentsResult, client, extrasResult] = await Promise.all([
      this.getJson(`${path}/payments`)
        .then((payload) => ({ state: "available" as const, parsed: parseStaysPaymentsPartial(payload) }))
        .catch(() => ({ state: "unavailable" as const, parsed: null })),
      reservation.clientId
        ? this.getJson(`/external/v1/booking/clients/${encodeURIComponent(reservation.clientId)}`)
          .then((payload) => parseStaysClient(payload))
          .catch(() => null)
        : Promise.resolve(null),
      reservation.extrasCents !== null && reservation.extrasCents !== 0 && (!reservation.extrasBreakdown?.servicesAvailable
        || (reservation.extrasBreakdown.differenceCents !== null && reservation.extrasBreakdown.differenceCents !== 0))
        ? this.getJson(`${path}/extra-services`).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    if (Array.isArray(extrasResult) && reservationPayload && typeof reservationPayload === "object") {
      const price = (reservationPayload as { price?: { extrasDetails?: unknown } }).price;
      const extrasBreakdown = parseStaysExtras(price?.extrasDetails, extrasResult);
      reservation = withStaysExtrasBreakdown(reservation, extrasBreakdown);
    }
    return {
      ...reservation,
      guestsList: parseStaysGuestsPartial(reservationPayload),
      payments: paymentsResult.parsed?.payments ?? [],
      paymentsRejectedCount: paymentsResult.parsed?.rejectedCount ?? 0,
      paymentsState: paymentsResult.state,
      client,
    };
  }

  async getReservationFinancialDetail(reference: string): Promise<{
    reservation: StaysReservationCore;
    guestName: string | null;
    payments: readonly StaysPayment[];
    rejectedCount: number;
  }> {
    const detail = await this.getReservationDetail(reference);
    return {
      reservation: detail,
      guestName: detail.client?.name ?? detail.primaryGuestName ?? getStaysPrimaryGuestName(detail.guestsList),
      payments: detail.payments,
      rejectedCount: detail.paymentsRejectedCount ?? 0,
    };
  }

  async getReservationPayments(reference: string) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) throw new StaysApiError("STAYS_HTTP_ERROR", 400);
    return parseStaysPaymentsPartial(await this.getJson(
      `/external/v1/booking/reservations/${encodeURIComponent(reference)}/payments`,
    ));
  }

  /** Formas de pagamento cadastradas na Stays (provedor de cada lançamento), para saber se foi Pix, banco, cartão ou dinheiro. */
  async getPaymentProviders() {
    return parseStaysPaymentProviders(await this.getJson("/external/v1/finance/payment-providers"));
  }

  /** Uma reserva pelo código, em qualquer situação (inclusive cancelada, que a listagem da Stays não traz). */
  async getReservationCore(reference: string): Promise<StaysReservationCore> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) throw new StaysApiError("STAYS_HTTP_ERROR", 400);
    const payload = await this.getJson(`/external/v1/booking/reservations/${encodeURIComponent(reference)}`);
    return parseStaysReservations([payload])[0];
  }

  async getReservationPrimaryGuestName(reference: string, fallbackClientId?: string | null) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) throw new StaysApiError("STAYS_HTTP_ERROR", 400);
    const payload = await this.getJson(`/external/v1/booking/reservations/${encodeURIComponent(reference)}`);
    const guestName = getStaysPrimaryGuestName(parseStaysGuestsPartial(payload));
    if (guestName) return guestName;
    let clientId = fallbackClientId ?? null;
    if (!clientId) {
      try {
        clientId = parseStaysReservations([payload])[0]?.clientId ?? null;
      } catch {
        return null;
      }
    }
    if (!clientId) return null;
    try {
      return parseStaysClient(await this.getJson(
        `/external/v1/booking/clients/${encodeURIComponent(clientId)}`,
      )).name;
    } catch {
      return null;
    }
  }
}
