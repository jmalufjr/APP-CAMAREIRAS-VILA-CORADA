import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import {
  calculateHospitalityMetrics,
  collectStaysRevenueReceivables,
  loadScopedStaysReservationDetail,
  loadStaysReservationDetailForPage,
} from "./stays-hospitality.server";
import type { StaysListingCore, StaysReservationCore } from "./stays-contract";

const listing = {
  externalId: "listing-1", reference: "L1", status: "active", internalName: "Suíte teste",
  title: "Suíte teste", propertyType: "Pousada", subtype: "room", maxGuests: 2,
  rooms: 1, beds: 1, bathrooms: 1, squareMeters: 20, currency: "BRL", instantBooking: true,
} satisfies StaysListingCore;

function reservation(overrides: Partial<StaysReservationCore> = {}): StaysReservationCore {
  return {
    externalId: "r1", reference: "R1", listingId: "listing-1", clientId: "client-1", primaryGuestName: "Hóspede teste",
    checkInDate: "2026-06-30", checkInTime: "14:00", checkOutDate: "2026-07-02", checkOutTime: "10:00", status: "booked",
    guestCount: 2, adults: 2, children: 0, infants: 0, grossCents: 20_001, paidCents: 10_000,
    currency: "BRL", nightlyCents: 10_001, hostingCents: 20_001, extrasCents: 0,
    originName: null, agentName: "Agente interno", operatorName: null, createdAt: "2026-06-01T10:00:00Z",
    idempotencyKey: "stays:reservation:r1", contentVersion: "00000001", ...overrides,
    commissionCents: overrides.commissionCents ?? null,
  };
}

describe("métricas reais de Hospedagem", () => {
  it("falha fechado sem consultar detalhe quando snapshot não está completo", async () => {
    const detail = vi.fn();
    await expect(loadScopedStaysReservationDetail(
      "R1",
      async () => ({ state: "unavailable", reason: "STAYS_TIMEOUT", window: { from: "2026-06-01", to: "2026-07-26" } }),
      detail,
    )).resolves.toEqual({ state: "not_found" });
    expect(detail).not.toHaveBeenCalled();
  });

  it("preserva o snapshot base quando o detalhe individual falha", async () => {
    await expect(loadScopedStaysReservationDetail(
      "R1",
      async () => ({
        state: "connected", complete: true, window: { from: "2026-06-01", to: "2026-07-26" },
        syncedAt: "2026-07-26T10:00:00Z", listings: [listing], reservations: [reservation()],
        metrics: calculateHospitalityMetrics([listing], [reservation()], "2026-07", "2026-07-26"),
      }),
      async () => ({ state: "unavailable", reason: "STAYS_TIMEOUT" }),
    )).resolves.toMatchObject({
      state: "partial",
      reason: "STAYS_TIMEOUT",
      reservation: { reference: "R1", originName: null, grossCents: 20_001 },
    });
  });

  it("fornece a reserva validada da listagem para o enriquecimento do detalhe", async () => {
    const listed = reservation();
    const detail = vi.fn(async (_reference: string, fallback: StaysReservationCore) => {
      expect(fallback).toBe(listed);
      return { state: "unavailable" as const, reason: "STAYS_TIMEOUT" };
    });
    await loadScopedStaysReservationDetail(
      "R1",
      async () => ({
        state: "connected" as const, complete: true, window: { from: "2026-06-01", to: "2026-07-26" },
        syncedAt: "2026-07-26T10:00:00Z", listings: [listing], reservations: [listed],
        metrics: calculateHospitalityMetrics([listing], [listed], "2026-07", "2026-07-26"),
      }),
      detail,
    );
    expect(detail).toHaveBeenCalledWith("R1", listed);
  });

  it("abre o detalhe pelo GET individual sem aguardar a coleção inteira", async () => {
    const snapshot = vi.fn();
    const result = await loadStaysReservationDetailForPage(
      "R1",
      async () => ({
        state: "connected" as const,
        detail: { ...reservation(), guestsList: [], client: null, payments: [], paymentsState: "available" as const },
        syncedAt: "2026-07-26T10:01:00Z",
      }),
      async () => [listing],
      snapshot,
    );
    expect(result).toMatchObject({ state: "connected", detail: { reference: "R1" }, listings: [listing] });
    expect(snapshot).not.toHaveBeenCalled();
  });

  it("recupera o detalhe com o snapshot quando a resposta individual é parcial", async () => {
    const listed = reservation();
    const snapshot = vi.fn(async () => ({
      state: "connected" as const, complete: true, window: { from: "2026-06-01", to: "2026-07-26" },
      syncedAt: "2026-07-26T10:00:00Z", listings: [listing], reservations: [listed],
      metrics: calculateHospitalityMetrics([listing], [listed], "2026-07", "2026-07-26"),
    }));
    const detail = vi.fn(async (_reference: string, fallback?: StaysReservationCore) => {
      if (!fallback) return { state: "unavailable" as const, reason: "STAYS_INVALID_RESPONSE" };
      return { state: "connected" as const, syncedAt: "2026-07-26T10:02:00Z", detail: {
        ...fallback, guestsList: [], client: null, payments: [], paymentsState: "available" as const,
      } };
    });
    await expect(loadStaysReservationDetailForPage("R1", detail, async () => [listing], snapshot))
      .resolves.toMatchObject({ state: "connected", detail: { reference: "R1" } });
    expect(detail).toHaveBeenCalledTimes(2);
    expect(detail).toHaveBeenLastCalledWith("R1", listed);
  });

  it("preserva o snapshot quando o detalhe retorna outro ID externo", async () => {
    const listed = reservation();
    await expect(loadScopedStaysReservationDetail(
      "R1",
      async () => ({
        state: "connected", complete: true, window: { from: "2026-06-01", to: "2026-07-26" },
        syncedAt: "2026-07-26T10:00:00Z", listings: [listing], reservations: [listed],
        metrics: calculateHospitalityMetrics([listing], [listed], "2026-07", "2026-07-26"),
      }),
      async () => ({
        state: "connected",
        syncedAt: "2026-07-26T10:01:00Z",
        detail: {
          ...listed,
          externalId: "other-id",
          guestsList: [],
          client: null,
          payments: [],
          paymentsState: "available",
        },
      }),
    )).resolves.toMatchObject({
      state: "partial",
      reason: "STAYS_DETAIL_ID_MISMATCH",
      reservation: { externalId: "r1" },
    });
  });

  it("reconhece apenas noites da competência e preserva centavos", () => {
    const metrics = calculateHospitalityMetrics([listing], [reservation()], "2026-07", "2026-07-26");
    expect(metrics.occupiedNights).toBe(1);
    expect(metrics.availableNights).toBe(26);
    expect(metrics.recognizedRevenueCents).toBe(10_000);
    expect(metrics.grossCents).toBe(20_001);
    expect(metrics.paidCents).toBe(10_000);
    expect(metrics.openCents).toBe(10_001);
    expect(metrics.adrCents).toBe(10_000);
    expect(metrics.revparCents).toBe(385);
  });

  it("exclui cancelamentos, bloqueios e manutenção", () => {
    const reservations = ["canceled", "blocked", "maintenance"].map((status, index) =>
      reservation({ externalId: `r${index}`, status: status as StaysReservationCore["status"] }));
    expect(calculateHospitalityMetrics([listing], reservations, "2026-07", "2026-07-26").occupiedNights).toBe(0);
  });

  it("isola falha financeira de uma reserva sem apagar as demais", async () => {
    const reservations = [reservation(), reservation({ externalId: "r2", reference: "R2" })];
    const result = await collectStaysRevenueReceivables(
      reservations,
      [listing],
      "2026-07-27",
      async (item) => {
        if (item.externalId === "r2") throw new Error("synthetic failure");
        return {
          reservation: item,
          guestName: "Hóspede sintético",
          payments: [{
            externalId: "p1", providerId: null, type: "credit", status: "completed",
            amountCents: 10_000, expirationDate: "2026-07-20", paymentDate: "2026-07-20",
            competenceDate: null, name: null, description: null, feeCents: null,
          }],
          rejectedCount: 0,
        };
      },
    );
    expect(result.items).toHaveLength(1);
    expect(result.failedReservationCount).toBe(1);
  });
});
