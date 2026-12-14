import { describe, expect, it } from "vitest";
import { emissionNeed, matchesEmissionFilter, missingSentence, summarizeEmission } from "@/app/gestao/fiscal/emissao/emission-board";
import {
  LODGING_WAIVER_LABEL, LODGING_WAIVER_MESSAGES, applyLodgingWaiver, cleanLodgingWaiverNote, isLodgingWaiverErrorCode, lodgingWaiverActions,
  lodgingWaiverActive, lodgingWaiverEligibility, lodgingWaiverSentence, lodgingWaiverStale, parseLodgingWaiver, type LodgingWaiverView,
} from "./lodging-waiver";
import type { ReservationNotesSummary } from "./notes-contract";

const waiver: LodgingWaiverView = { reason: "courtesy", note: null, createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" };
const consumption = { state: "not_applicable" as const, count: 0, issuedCount: 0, pendingCount: 0, hasTestNote: false };

describe("cortesia 100%: quando pode marcar", () => {
  it("só com a nota valendo exatamente R$ 0,00, sem nota viva e sem marcação", () => {
    expect(lodgingWaiverEligibility({ amountCents: 0, invoiceStatus: null, waived: false })).toEqual({ ok: true });
    // nota recusada, cancelada ou rascunho não é nota viva
    for (const status of ["draft", "rejected", "cancelled"] as const)
      expect(lodgingWaiverEligibility({ amountCents: 0, invoiceStatus: status, waived: false })).toEqual({ ok: true });
  });
  it("cortesia parcial continua com nota; valor negativo ou desconhecido não é cortesia", () => {
    expect(lodgingWaiverEligibility({ amountCents: 1, invoiceStatus: null, waived: false })).toEqual({ ok: false, code: "WAIVER_AMOUNT_NOT_ZERO" });
    expect(lodgingWaiverEligibility({ amountCents: 85000, invoiceStatus: null, waived: false })).toEqual({ ok: false, code: "WAIVER_AMOUNT_NOT_ZERO" });
    expect(lodgingWaiverEligibility({ amountCents: -500, invoiceStatus: null, waived: false })).toEqual({ ok: false, code: "WAIVER_AMOUNT_NOT_ZERO" });
    expect(lodgingWaiverEligibility({ amountCents: null, invoiceStatus: null, waived: false })).toEqual({ ok: false, code: "WAIVER_AMOUNT_UNKNOWN" });
    expect(lodgingWaiverEligibility({ amountCents: 0.5, invoiceStatus: null, waived: false })).toEqual({ ok: false, code: "WAIVER_AMOUNT_UNKNOWN" });
  });
  it("nunca com nota de hospedagem viva (emitida, enviando ou sem resposta), nem duas vezes", () => {
    for (const status of ["issued", "submitting", "unknown"] as const)
      expect(lodgingWaiverEligibility({ amountCents: 0, invoiceStatus: status, waived: false })).toEqual({ ok: false, code: "WAIVER_LIVE_INVOICE" });
    expect(lodgingWaiverEligibility({ amountCents: 0, invoiceStatus: null, waived: true })).toEqual({ ok: false, code: "WAIVER_EXISTS" });
  });
  it("toda recusa tem frase em português, sem dizer quarto", () => {
    for (const [code, message] of Object.entries(LODGING_WAIVER_MESSAGES)) {
      expect(isLodgingWaiverErrorCode(code)).toBe(true);
      expect(message).not.toMatch(/quarto/i);
    }
    expect(isLodgingWaiverErrorCode("toString")).toBe(false);
  });
  it("observação: aparada, vazia vira null, longa demais é recusada", () => {
    expect(cleanLodgingWaiverNote(undefined)).toBeNull();
    expect(cleanLodgingWaiverNote("   ")).toBeNull();
    expect(cleanLodgingWaiverNote("  cortesia\n da direção ")).toBe("cortesia da direção");
    expect(cleanLodgingWaiverNote("x".repeat(301))).toBeUndefined();
    expect(cleanLodgingWaiverNote(12)).toBeUndefined();
  });
});

describe("cortesia 100%: o selo de hospedagem", () => {
  it("sem nota viva: 'Não se aplica' com a frase da cortesia (nota recusada/cancelada continua identificada)", () => {
    expect(applyLodgingWaiver({ state: "pending" }, waiver)).toEqual({ state: "not_applicable", detail: LODGING_WAIVER_LABEL, waiver });
    expect(applyLodgingWaiver({ state: "cancelled", status: "cancelled", number: "77", amountCents: 9000, amountMismatch: true, expectedAmountCents: 0 }, waiver))
      .toEqual({ state: "not_applicable", status: "cancelled", number: "77", amountCents: 9000, detail: LODGING_WAIVER_LABEL, waiver });
  });
  it("nota viva nunca é escondida; leitura indisponível continua indisponível; sem marcação nada muda", () => {
    expect(applyLodgingWaiver({ state: "issued", status: "issued", number: "77" }, waiver)).toEqual({ state: "issued", status: "issued", number: "77", waiver });
    expect(applyLodgingWaiver({ state: "processing", status: "unknown" }, waiver)).toMatchObject({ state: "processing" });
    expect(applyLodgingWaiver({ state: "unavailable" }, waiver)).toEqual({ state: "unavailable" });
    expect(applyLodgingWaiver({ state: "pending" }, null)).toEqual({ state: "pending" });
    expect(lodgingWaiverActive({ state: "issued", status: "issued", waiver })).toBe(false);
    expect(lodgingWaiverActive(applyLodgingWaiver({ state: "pending" }, waiver))).toBe(true);
  });
  it("Emitir notas: a reserva marcada não conta como 'sem nota de hospedagem' nem aparece nos filtros de pendência", () => {
    const waived: ReservationNotesSummary = { lodging: applyLodgingWaiver({ state: "pending" }, waiver), consumption };
    const pending: ReservationNotesSummary = { lodging: { state: "pending" }, consumption };
    const need = emissionNeed(waived);
    expect(need).toMatchObject({ lodging: false, problems: 0, unknown: false });
    expect(matchesEmissionFilter(need, "hospedagem")).toBe(false);
    expect(matchesEmissionFilter(need, "pendentes")).toBe(false);
    expect(matchesEmissionFilter(need, "todas")).toBe(true);
    expect(missingSentence(need)).toBe("Nada pendente");
    expect(summarizeEmission([need, emissionNeed(pending)]).lodgingMissing).toBe(1);
    // consumo continua valendo: cortesia de hospedagem não mexe na nota de consumo
    const withConsumption = emissionNeed({ ...waived, consumption: { ...consumption, state: "pending", count: 1, pendingCount: 1 } });
    expect(withConsumption).toMatchObject({ lodging: false, consumption: true, consumptionAccounts: 1 });
  });
});

describe("cortesia 100%: botões", () => {
  it("marcar só com acesso de administrador, nota pendente e valor previsto exatamente R$ 0,00", () => {
    expect(lodgingWaiverActions({ state: "pending" }, 0, true)).toEqual({ waive: true, unwaive: false });
    expect(lodgingWaiverActions({ state: "rejected", status: "rejected" }, 0, true)).toEqual({ waive: true, unwaive: false });
    expect(lodgingWaiverActions({ state: "pending" }, 0, false)).toEqual({ waive: false, unwaive: false });
    expect(lodgingWaiverActions({ state: "pending" }, 100, true).waive).toBe(false);
    expect(lodgingWaiverActions({ state: "pending" }, null, true).waive).toBe(false);
    expect(lodgingWaiverActions({ state: "issued", status: "issued" }, 0, true).waive).toBe(false);
    expect(lodgingWaiverActions({ state: "not_applicable" }, 0, true).waive).toBe(false);
  });
  it("desfazer sempre que houver marcação (e acesso)", () => {
    expect(lodgingWaiverActions({ state: "not_applicable", waiver }, 0, true)).toEqual({ waive: false, unwaive: true });
    expect(lodgingWaiverActions({ state: "not_applicable", waiver }, 0, false)).toEqual({ waive: false, unwaive: false });
  });
  it("marcada, mas a reserva hoje daria nota com valor: pede conferência", () => {
    expect(lodgingWaiverStale(waiver, 5000)).toBe(true);
    expect(lodgingWaiverStale(waiver, 0)).toBe(false);
    expect(lodgingWaiverStale(waiver, null)).toBe(false);
    expect(lodgingWaiverStale(null, 5000)).toBe(false);
  });
  it("frase de quem marcou, no horário da pousada", () => {
    expect(lodgingWaiverSentence(waiver)).toBe("Marcada por ana em 05/11/2026");
    expect(lodgingWaiverSentence({ ...waiver, createdAt: "2026-11-06T01:00:00Z", note: "Direção" })).toBe("Marcada por ana em 05/11/2026 · Direção");
  });
  it("lê a marcação vinda da rota; fora do formato vira null", () => {
    expect(parseLodgingWaiver({ reason: "courtesy", note: " x ", createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" }))
      .toEqual({ reason: "courtesy", note: "x", createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" });
    expect(parseLodgingWaiver({ reason: "other", createdBy: "ana", createdAt: "x" })).toBeNull();
    expect(parseLodgingWaiver(null)).toBeNull();
  });
});
