import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseStaysExtras } from "../../lib/integrations/stays/stays-extras";
import { ReservationStaysExtras } from "./reservation-stays-extras";
import { ReservationCardFinancialSummary } from "./reservation-card-financial-summary";

const reservation = { grossCents: 59000, hostingCents: 50000, extrasCents: 9000, currency: "BRL",
  extrasBreakdown: parseStaysExtras({ _f_total: 90, fees: [{ name: "Taxa sintética", _f_val: 100 }], discounts: [{ name: "Desconto sintético", _f_val: 10 }], extraServices: [] }) };
describe("extras in reservation presentation", () => {
  it("shows the composition and source items without fabricating a payment", () => {
    const html = renderToStaticMarkup(createElement(ReservationStaysExtras, { reservation }));
    for (const expected of ["Hospedagem", "Extras e descontos", "590,00", "500,00", "90,00", "Taxa sintética", "Desconto sintético", "Não são somados novamente"]) expect(html).toContain(expected);
    expect(html).not.toMatch(/<button|<form|680,00/);
  });
  it("shows missing and mismatching data honestly", () => {
    const missing = renderToStaticMarkup(createElement(ReservationStaysExtras, { reservation: { ...reservation, extrasCents: null, extrasBreakdown: undefined } }));
    expect(missing).toContain("Não informado");
    expect(missing).not.toContain("Nenhum extra lançado");
    const mismatch = renderToStaticMarkup(createElement(ReservationStaysExtras, { reservation: { ...reservation, grossCents: 60000 } }));
    expect(mismatch).toContain("A composição não fecha");
    expect(mismatch).toContain("600,00");
  });
  it("keeps the card total inclusive of extras, not total plus extras", () => {
    const html = renderToStaticMarkup(createElement(ReservationCardFinancialSummary, { summary: { totalCents: 59000, receivedCents: 50000, remainingCents: 9000, expectedCents: 59000, extrasCents: 9000, consumptionCents: 0, commissionCents: null } }));
    expect(html).toContain("590,00");
    expect(html).toContain("Extras");
    expect(html).toContain("Recebido em conta");
    expect(html).not.toContain("Pago informado");
    expect(html).not.toContain("680,00");
  });
});
