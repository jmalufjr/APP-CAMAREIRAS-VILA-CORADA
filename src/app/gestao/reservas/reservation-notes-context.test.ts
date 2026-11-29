import { describe, expect, it } from "vitest";
import { reservationNotesContext } from "./reservation-notes-context";

const stay = { checkOutDate: "2026-11-20", checkOutTime: "11:00", currency: "BRL" };
const financial = (totalCents: number, extra: Record<string, unknown> = {}) =>
  ({ summary: { totalCents }, pricesAvailable: true, chargesAvailable: true, stale: false, ...extra });
const consumption = (extra: Record<string, unknown> = {}) => ({ id: "c1", revision: 1, kind: "consumption", source: "consumption_api", status: "active",
  amountCents: 8450, sourceAmountCents: 8450, localItems: null, ...extra });
const now = new Date("2026-11-21T12:00:00-03:00");

describe("contexto das notas para a lista e a ficha da reserva", () => {
  it("diz se o check-out já passou", () => {
    expect(reservationNotesContext(stay, financial(100000), [], now).checkoutPassed).toBe(true);
    expect(reservationNotesContext(stay, financial(100000), [], new Date("2026-11-20T10:59:00-03:00")).checkoutPassed).toBe(false);
    // Sem horário de check-out, só no dia seguinte.
    expect(reservationNotesContext({ ...stay, checkOutTime: null }, financial(100000), [], new Date("2026-11-20T18:00:00-03:00")).checkoutPassed).toBe(false);
  });

  it("calcula quanto a nota de hospedagem valeria hoje, com e sem o consumo que vai para a nota de consumo", () => {
    // oldNoteCents: valores que uma nota só de hospedagem ANTIGA pode ter tido (com parte do consumo dentro, pela regra antiga).
    expect(reservationNotesContext(stay, financial(108450), [consumption()], now).expected).toEqual({ totalCents: 108450, lodgingOnlyCents: 100000, oldNoteCents: [108450] });
    // Cobrança cancelada não conta; valor ajustado à mão também fica fora da nota de hospedagem (o consumo nunca entra nela).
    expect(reservationNotesContext(stay, financial(100000), [consumption({ status: "cancelled" })], now).expected).toEqual({ totalCents: 100000, lodgingOnlyCents: 100000, oldNoteCents: [] });
    expect(reservationNotesContext(stay, financial(108450), [consumption({ sourceAmountCents: 9000 })], now).expected).toEqual({ totalCents: 108450, lodgingOnlyCents: 100000, oldNoteCents: [108450] });
  });

  it("falha fechada: sem valores confiáveis não há valor atual para comparar", () => {
    for (const broken of [{ pricesAvailable: false }, { chargesAvailable: false }, { stale: true }])
      expect(reservationNotesContext(stay, financial(108450, broken), [consumption()], now)).toMatchObject({ expected: null, stamp: "valores-indisponiveis" });
    expect(reservationNotesContext({ ...stay, currency: "USD" }, financial(108450), [], now).expected).toBeNull();
  });

  it("REPRODUZ O ACHADO 1: a marca muda quando o preço ou o consumo da reserva muda, e o painel relê as notas", () => {
    const before = reservationNotesContext(stay, financial(100000), [], now).stamp;
    expect(reservationNotesContext(stay, financial(100000), [], now).stamp).toBe(before);
    // Preço alterado em "Valores".
    expect(reservationNotesContext(stay, financial(108000), [], now).stamp).not.toBe(before);
    // Consumo lançado à mão na mesma página.
    const withCharge = reservationNotesContext(stay, financial(108450), [consumption({ source: "manual" })], now).stamp;
    expect(withCharge).not.toBe(before);
    // Cobrança editada (nova revisão) ou cancelada.
    expect(reservationNotesContext(stay, financial(108450), [consumption({ source: "manual", revision: 2 })], now).stamp).not.toBe(withCharge);
    expect(reservationNotesContext(stay, financial(108450), [consumption({ source: "manual", status: "cancelled" })], now).stamp).not.toBe(withCharge);
    // A ordem em que as cobranças chegam não muda a marca.
    const a = consumption({ id: "a" }); const b = consumption({ id: "b" });
    expect(reservationNotesContext(stay, financial(116900), [a, b], now).stamp).toBe(reservationNotesContext(stay, financial(116900), [b, a], now).stamp);
  });
});
