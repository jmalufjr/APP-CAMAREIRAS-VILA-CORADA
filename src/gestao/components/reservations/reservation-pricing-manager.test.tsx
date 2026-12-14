import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { ReservationPricingManager } from "./reservation-pricing-manager";
import { sourcePriceBook } from "@/gestao/lib/finance/reservation-pricing";
import type { StayCharge } from "@/gestao/lib/finance/receipt-distributions";
const book = sourcePriceBook({ grossCents: 11000, hostingCents: 10000, extrasCents: 1000, checkOutDate: "2026-09-23", currency: "BRL" });
const consumptionCharge = (over: Partial<StayCharge> = {}): StayCharge => ({ id: "synthetic-charge", reservationExternalId: "synthetic", reservationReference: "SYNTHETIC", listingName: "Suite",
  kind: "consumption", description: "Consumo integrado do app", collectionMode: "direct", amountCents: 1200, distributedCents: 0,
  competenceDate: "2026-09-23", sourceVersion: "1", source: "consumption_api", sourceKey: "consumption-account:synthetic",
  status: "active", revision: 0, sourceAmountCents: 1200,
  sourceItems: [{ id: "item-1", category: "minibar", description: "Água", quantity: 2, totalCents: 1200 }], ...over });
const render = (charges: StayCharge[] = []) => renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book, charges, available: true, consumptionAvailable: true }));
/** O pedaço da tela de um grupo ("Hospedagem e extras" ou "Consumo"), do título dele até o próximo grupo ou o total. */
const group = (html: string, title: string) => html.split(/aria-labelledby="reservation-values-(?:lodging|consumption)"|<b>Total da estadia<\/b>/).find(part => part.includes(`>${title}</h3>`)) ?? "";

it("PEDIDO DO DONO: extras ficam junto da hospedagem e o consumo fica separado, cada grupo com o seu subtotal", () => {
  const html = render([consumptionCharge()]);
  // Grupo 1: hospedagem (R$ 100,00) + extras (R$ 10,00) = o que sai na nota de hospedagem.
  const lodging = group(html, "Hospedagem e extras");
  expect(lodging).toContain("<h3 id=\"reservation-values-lodging\">Hospedagem e extras</h3><span>R$ 110,00</span>");
  expect(lodging).toContain("Os extras entram junto com a hospedagem: os dois saem na mesma nota, a nota de hospedagem (NFS-e).");
  expect(lodging).toContain("Extra · "); expect(lodging).toContain("Adicionar hospedagem"); expect(lodging).toContain("Adicionar extra");
  expect(lodging).not.toContain("Consumo integrado do app"); expect(lodging).not.toContain("Adicionar extra ou consumo");
  // Grupo 2: só o consumo, com subtotal próprio; nenhum extra dentro dele.
  const consumption = group(html, "Consumo");
  expect(consumption).toContain("<h3 id=\"reservation-values-consumption\">Consumo</h3><span>R$ 12,00</span>");
  expect(consumption).toContain("Bar e frigobar · separado da hospedagem");
  expect(consumption).toContain("Consumo integrado do app"); expect(consumption).toContain("Adicionar consumo");
  expect(consumption).not.toContain("Extra · "); expect(consumption).not.toContain("Adicionar extra");
  // O grupo antigo, que somava extras + consumo num subtotal só, não existe mais.
  expect(html).not.toContain("Extras e consumo</h3>"); expect(html).not.toContain("R$ 22,00");
  expect(html).toContain("Hospedagem e extras + consumo"); expect(html).toContain("<strong>R$ 122,00</strong>");
  expect((html.match(/id="consumos"/g) ?? [])).toHaveLength(1);
});
it("sem consumo, o grupo Consumo aparece zerado e os extras continuam somados à hospedagem", () => {
  const html = render();
  expect(group(html, "Hospedagem e extras")).toContain("<span>R$ 110,00</span>");
  const consumption = group(html, "Consumo");
  expect(consumption).toContain("<span>R$ 0,00</span>"); expect(consumption).toContain("Nenhum consumo lançado.");
  expect(consumption).not.toContain("Extras aparecem nas linhas acima");
  expect(html).toContain("Editar"); expect(html).toContain("Excluir"); expect(html).not.toContain("Consumos da estadia");
});
it("consumo lançado à mão fica no grupo Consumo e a tela avisa que faltam os produtos para a nota de consumo (nunca a de hospedagem)", () => {
  const html = render([consumptionCharge({ id: "manual-1", source: "manual", sourceKey: "manual:1", description: "Vinho da casa", amountCents: 4000, sourceItems: undefined, sourceAmountCents: undefined }), consumptionCharge()]);
  const consumption = group(html, "Consumo");
  expect(consumption).toContain("<span>R$ 52,00</span>");
  expect(consumption).toMatch(/Vinho da casa<\/b><small>Consumo · Competência: 23\/09\/2026 · Manual<\/small><small>Pendente\. Consumo lançado sem os produtos\. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio\. Ele não entra na nota de hospedagem\.<\/small>/);
  // O consumo importado do aplicativo não leva esse aviso, e nada diz que consumo "sai na nota de hospedagem".
  expect((consumption.match(/escolha os produtos do cardápio/g) ?? [])).toHaveLength(1);
  expect(html).not.toContain("sai na nota de hospedagem");
});
it("does not claim a complete total when local data is unavailable", () => {
  const html = renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book, charges: [], available: false, consumptionAvailable: false }));
  expect(html).toContain("A confirmar"); expect(html).toContain("temporariamente desativada");
});
it("shows imported account items and a local correction action inside the consumption group", () => {
  const consumption = group(render([consumptionCharge()]), "Consumo");
  expect(consumption).toContain("Ver itens da conta"); expect(consumption).toContain("Água"); expect(consumption).toContain("Corrigir itens");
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

it("PEDIDO DO DONO: conta do app ainda não paga aparece no grupo Consumo, sem ações, com a situação da conta", () => {
  const bill = { accountId: "bill-1", roomNumber: "6", status: "open" as const, reservationExternalId: "synthetic", guestName: "Klara",
    stayCheckIn: "2026-12-08", stayCheckOut: "2026-12-11", totalCents: 1320,
    items: [{ id: "minibar:agua", description: "Água com gás", quantity: 2, totalCents: 1320 }] };
  const html = renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book, charges: [],
    available: true, consumptionAvailable: true, pendingConsumption: { state: "ready", bills: [bill, { ...bill, accountId: "bill-2", status: "closed_pending_payment" }] } }));
  const consumption = group(html, "Consumo");
  expect(consumption).toContain("Suíte 6 · conta do app aberta"); expect(consumption).toContain("2× Água com gás");
  expect(consumption).toContain("Conta aberta na suíte — aguardando fechamento e pagamento");
  expect(consumption).toContain("Conta fechada — aguardando pagamento");
  expect(consumption).toMatch(/mais R\$\s26,40 em conta do app ainda não paga/);
  expect(consumption).not.toContain("Nenhum consumo lançado.");
  expect(consumption.match(/data-pending-account="[^"]+"[^]*?<\/div><strong>R\$\s13,20<\/strong><\/div>/g)).toHaveLength(2);
  // Não é cobrança: o total da estadia não muda e a linha não tem botões.
  expect(html).toMatch(/<b>Total da estadia<\/b>.*<strong>R\$\s110,00<\/strong>/);
  expect(consumption.split("<section")[0]).not.toContain("<button");
  const unavailable = renderToStaticMarkup(createElement(ReservationPricingManager, { reference: "SYNTHETIC", book, sourceBook: book, charges: [],
    available: true, consumptionAvailable: true, pendingConsumption: { state: "unavailable", issue: "database_error" } }));
  expect(group(unavailable, "Consumo")).toContain("Não foi possível conferir as contas de consumo do app");
});
