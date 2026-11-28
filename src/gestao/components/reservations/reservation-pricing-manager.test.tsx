import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { ReservationPricingManager } from "./reservation-pricing-manager";
import { sourcePriceBook } from "@/gestao/lib/finance/reservation-pricing";
import type { StayCharge } from "@/gestao/lib/finance/receipt-distributions";
const book = sourcePriceBook({ grossCents: 11000, hostingCents: 10000, extrasCents: 1000, checkOutDate: "2026-09-23", currency: "BRL" });
it("combines extras and consumption and provides explicit row actions", () => {
  const html = renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book, charges: [], available: true, consumptionAvailable: true }));
  expect(html).toContain("Extras e consumo"); expect(html).toContain("Adicionar hospedagem"); expect(html).toContain("Adicionar extra ou consumo"); expect(html).toContain("Editar"); expect(html).toContain("Excluir"); expect(html).not.toContain("Consumos da estadia");
});
it("does not claim a complete total when local data is unavailable", () => {
  const html = renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book, charges: [], available: false, consumptionAvailable: false }));
  expect(html).toContain("A confirmar"); expect(html).toContain("temporariamente desativada");
});
it("shows imported account items and a local correction action inside extras and consumption", () => {
  const html = renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book,
    charges: [{ id: "synthetic-charge", reservationExternalId: "synthetic", reservationReference: "SYNTHETIC", listingName: "Suite",
      kind: "consumption", description: "Consumo integrado do app", collectionMode: "direct", amountCents: 1200, distributedCents: 0,
      competenceDate: "2026-09-23", sourceVersion: "1", source: "consumption_api", sourceKey: "consumption-account:synthetic",
      status: "active", revision: 0, sourceAmountCents: 1200,
      sourceItems: [{ id: "item-1", category: "minibar", description: "Água", quantity: 2, totalCents: 1200 }] }],
    available: true, consumptionAvailable: true }));
  expect(html).toContain("Ver itens da conta"); expect(html).toContain("Água"); expect(html).toContain("Corrigir itens");
});

it("permite editar hospedagem Expedia em lote aberto, mas não em lote recebido", () => {
  const charge: StayCharge = { id: "synthetic-lodging", reservationExternalId: "synthetic", reservationReference: "SYNTHETIC",
    listingName: "Suite", kind: "lodging", description: "Hospedagem", collectionMode: "ota", amountCents: 10000,
    distributedCents: 0, competenceDate: "2026-09-23", sourceVersion: "1", source: "stays",
    sourceKey: "reservation:synthetic", status: "active", revision: 0, sourceAmountCents: 10000,
    settlement: { batchId: "synthetic-batch", title: "Expedia", status: "open", channel: "expedia", sourceCents: 10000,
      grossCents: 12000, commissionCents: 2000, netCents: 10000, commissionConfirmed: true } };
  const render = (status: "open" | "received") => renderToStaticMarkup(createElement(ReservationPricingManager, {
    reference: "SYNTHETIC", book, sourceBook: book, charges: [{ ...charge, settlement: { ...charge.settlement!, status } }],
    available: true, consumptionAvailable: true,
  }));
  expect(render("open")).toContain("a cobrança e o lote serão atualizados juntos");
  expect(render("open")).toMatch(/<button type="button">Adicionar hospedagem<\/button>/);
  expect(render("received")).toContain("retire-a do lote primeiro");
  expect(render("received")).toMatch(/<button type="button" disabled="">Adicionar hospedagem<\/button>/);
});
