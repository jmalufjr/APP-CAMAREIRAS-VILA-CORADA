import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ allowed: true, snapshot: vi.fn(), financials: vi.fn(), cardModels: vi.fn(), guestNames: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestHasDirectorSession: () => mock.allowed }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: mock.snapshot,
  getVisiblePrimaryGuestNames: mock.guestNames }));
vi.mock("@/gestao/lib/integrations/stays/stays.server", () => ({ businessDate: () => "2026-10-03" }));
vi.mock("@/gestao/lib/reservations/reservation-map-financial.server", () => ({ loadReservationMapFinancials: mock.financials }));
vi.mock("@/gestao/lib/finance/manual-reservation-transactions.server", () => ({ listReservationCardReadModels: mock.cardModels }));
import { GET } from "./route";
import { clearReservationMapResponseCache } from "@/gestao/lib/reservations/reservation-map-response-cache.server";

const request = (start = "2026-10-01", days = "7") =>
  new NextRequest(`https://example.invalid/api/reservations/map?start=${start}&days=${days}`);

beforeEach(() => {
  clearReservationMapResponseCache();
  mock.allowed = true;
  mock.snapshot.mockReset(); mock.financials.mockReset(); mock.cardModels.mockReset(); mock.guestNames.mockReset();
  mock.financials.mockResolvedValue(new Map());
  mock.cardModels.mockResolvedValue({ state: "connected", guestNames: new Map() });
  mock.guestNames.mockResolvedValue(new Map());
});

describe("protected reservation map API", () => {
  it("rejects unauthorized users and invalid ranges before consulting Stays", async () => {
    mock.allowed = false;
    expect((await GET(request())).status).toBe(401);
    mock.allowed = true;
    expect((await GET(request("2026-02-30"))).status).toBe(400);
    expect((await GET(request("2026-10-01", "365"))).status).toBe(400);
    expect(mock.snapshot).not.toHaveBeenCalled();
  });

  it("does not show a partial or unavailable Stays snapshot", async () => {
    mock.snapshot.mockResolvedValue({ state: "unavailable" });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("PRIVATE_CONTENT");
  });

  it("returns only the visible dates and minimal reservation fields", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
      reservations: [{ externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: "Pessoa Sintética",
        checkInDate: "2026-09-30", checkOutDate: "2026-10-02", status: "booked", guestCount: 2,
        clientId: "PRIVATE_CONTENT", grossCents: 12345 }],
    });
    const response = await GET(request());
    const body = JSON.stringify(await response.json());
    expect(response.status).toBe(200);
    expect(body).toContain("R1");
    expect(body).toContain('"financial":null');
    expect(body).not.toContain("PRIVATE_CONTENT");
    expect(body).not.toContain("grossCents");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await GET(request("2025-12-20"))).status).toBe(422);
  });

  it("reuses a complete map while fresh without requesting the source again", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [], reservations: [],
    });
    expect((await (await GET(request())).json()).cacheState).toBe("fresh");
    expect((await (await GET(request())).json()).cacheState).toBe("fresh");
    expect(mock.snapshot).toHaveBeenCalledTimes(1);
  });

  it("adds only computed financial amounts for visible reservations", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
      reservations: [
        { externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: "Pessoa Sintética",
          checkInDate: "2026-10-01", checkOutDate: "2026-10-04", status: "booked", guestCount: 2 },
        { externalId: "r2", reference: "R2", listingId: "u1", primaryGuestName: "Outra Pessoa",
          checkInDate: "2026-11-01", checkOutDate: "2026-11-04", status: "booked", guestCount: 1 },
      ],
    });
    mock.financials.mockResolvedValue(new Map([["r1", { status: "pending", totalCents: 12000,
      lodgingCents: 10000, extrasCents: 1000, consumptionCents: 1000, commissionCents: 1500,
      expectedCents: 10500, receivedCents: 5000, remainingCents: 5500, isOta: true }]]));
    const response = await GET(request());
    const body = await response.json();
    expect(body.reservations).toHaveLength(1);
    expect(body.reservations[0].financial).toMatchObject({ totalCents: 12000, receivedCents: 5000, remainingCents: 5500 });
    expect(mock.financials).toHaveBeenCalledWith([expect.objectContaining({ externalId: "r1" })]);
  });

  it("recovers missing guest names from saved records, then Stays detail", async () => {
    mock.snapshot.mockResolvedValue({ state: "connected", complete: true,
      window: { from: "2026-01-01", to: "2099-12-31" }, syncedAt: "2026-10-03T10:00:00Z",
      listings: [{ externalId: "u1", internalName: "Suíte Sintética", status: "active" }],
      reservations: [
        { externalId: "r1", reference: "R1", listingId: "u1", primaryGuestName: null,
          checkInDate: "2026-10-01", checkOutDate: "2026-10-04", status: "booked", guestCount: 2 },
        { externalId: "r2", reference: "R2", listingId: "u1", primaryGuestName: null,
          checkInDate: "2026-10-02", checkOutDate: "2026-10-05", status: "booked", guestCount: 1 },
      ],
    });
    mock.cardModels.mockResolvedValue({ state: "connected", guestNames: new Map([["r1", "Nome Arquivado Sintético"]]) });
    mock.guestNames.mockResolvedValue(new Map([["r2", "Nome da Stays Sintético"]]));
    const body = await (await GET(request())).json();
    expect(body.reservations.map((reservation: { primaryGuestName: string }) => reservation.primaryGuestName))
      .toEqual(["Nome Arquivado Sintético", "Nome da Stays Sintético"]);
    expect(mock.guestNames).toHaveBeenCalledWith([expect.objectContaining({ externalId: "r2" })]);
  });
});
