import { describe, expect, it } from "vitest";
import { mapNotesDetail, needsChargesForDifference } from "./map-notes";

const summary = (lodging: Record<string, unknown>, consumption: Record<string, unknown> = { state: "not_applicable" }) =>
  ({ lodging, consumption }) as Parameters<typeof mapNotesDetail>[0];

describe("o que o mapa recebe sobre as notas de cada reserva", () => {
  it("sem leitura, as duas notas ficam indisponíveis e nenhuma marca é afirmada", () => {
    expect(mapNotesDetail(null, { environment: "homologation", checkoutPassed: true, expected: { totalCents: 1, lodgingOnlyCents: 1 } }))
      .toEqual({ lodging: "unavailable", consumption: "unavailable", checkoutPassed: true });
    expect(mapNotesDetail(undefined, {})).toEqual({ lodging: "unavailable", consumption: "unavailable" });
  });

  it("manda o estado puro e só as marcas verdadeiras, sem número, valor ou documento", () => {
    const detail = mapNotesDetail(summary({ state: "issued", number: "321", amountCents: 100000, scope: "total", invoiceId: "nota-sintetica" }, { state: "pending", hasTestNote: true }),
      { environment: "production", checkoutPassed: true, expected: { totalCents: 120000, lodgingOnlyCents: 110000 } });
    expect(detail).toEqual({ lodging: "issued", consumption: "pending", checkoutPassed: true, hasTestNote: true, lodgingDiffers: true });
    expect(JSON.stringify(detail)).not.toMatch(/321|100000|120000|nota-sintetica/);
    expect(mapNotesDetail(summary({ state: "issued", amountCents: 100000, scope: "total" }), { checkoutPassed: false, expected: { totalCents: 100000 } }))
      .toEqual({ lodging: "issued", consumption: "not_applicable", checkoutPassed: false });
  });

  it("nota de consumo lida do ambiente de teste vira marca quando o servidor ainda não separa teste de emitida", () => {
    expect(mapNotesDetail(summary({ state: "pending" }, { state: "issued" }), { environment: "homologation" }).testEnvironment).toBe(true);
    expect(mapNotesDetail(summary({ state: "pending" }, { state: "issued" }), { environment: "production" }).testEnvironment).toBeUndefined();
    expect(mapNotesDetail(summary({ state: "pending" }, { state: "test", hasTestNote: false }), { environment: "homologation" }).testEnvironment).toBeUndefined();
  });

  it("em produção a leitura não traz marca de teste e o mapa não recebe nenhuma", () => {
    // É o que listReservationNotes devolve com a nota de consumo ligada em produção: estado real e hasTestNote=false.
    const detail = mapNotesDetail(summary({ state: "pending" }, { state: "issued", count: 1, issuedCount: 1, hasTestNote: false }), { environment: "production", checkoutPassed: true });
    expect(detail).toEqual({ lodging: "pending", consumption: "issued", checkoutPassed: true });
    expect(JSON.stringify(detail)).not.toMatch(/test/i);
  });

  it("só pede as cobranças para nota emitida só de hospedagem e com valor", () => {
    expect(needsChargesForDifference(summary({ state: "issued", amountCents: 100000, scope: "lodging_only" }))).toBe(true);
    expect(needsChargesForDifference(summary({ state: "issued", amountCents: 100000, scope: "total" }))).toBe(false);
    expect(needsChargesForDifference(summary({ state: "issued", scope: "lodging_only" }))).toBe(false);
    expect(needsChargesForDifference(summary({ state: "pending", amountCents: 100000, scope: "lodging_only" }))).toBe(false);
    expect(needsChargesForDifference(null)).toBe(false);
  });
});
