import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { ReservationSettlementFlow } from "./reservation-settlement-flow";
import type { ReservationSettlementFlow as Flow } from "@/gestao/lib/finance/reservation-settlement-flow";

const flow: Flow = { mode: "ota", lodgingCents: 9000, undifferentiatedStaysBase: false, extrasCents: 1000, directCents: 3000, otaEligible: true, sourceCents: 9000,
  consumptionCents: 2000, commissionCents: 1500, commissionOrigin: "stays", grossCents: 9000, issCents: 0,
  otaNetCents: 7500, expectedCents: 10500, batchStatus: null, staleBatch: false, staleCommission: false };

it("shows commission, direct consumption and a reservation-to-batch action", () => {
  const html = renderToStaticMarkup(createElement(ReservationSettlementFlow, { flow, reference: "SYNTHETIC", channel: "booking", batchId: null, batchTitle: null }));
  expect(html).toContain("Comissão da OTA");
  expect(html).toContain("sugestão da Stays");
  expect(html).toContain("recebido diretamente pela pousada; fora do lote");
  expect(html).toContain("Colocar hospedagem em lote");
  expect(html).toContain("Editar comissão");
  expect(html).toMatch(/<dd class="[^\"]*commissionAmount[^\"]*"><button[^>]*aria-label="Editar comissão da OTA"[^>]*>.*?<\/button><span>−/);
  expect(html).not.toContain("/lotes?reservation=SYNTHETIC");
  expect(html).toContain("Extras e ajustes");
});

it("mostra na Expedia hospedagem − comissão + ISS = líquido", () => {
  const html = renderToStaticMarkup(createElement(ReservationSettlementFlow, { flow: { ...flow, commissionOrigin: "batch", grossCents: 10071, issCents: 429, otaNetCents: 9000 }, reference: "SYNTHETIC", channel: "expedia", batchId: "batch", batchTitle: "Synthetic" }));
  const text = html.replace(/<[^>]+>/g, " ").replace(/\u00a0|&nbsp;/g, " ");
  for (const part of [/Hospedagem .*?R\$ 100,71/, /Comissão OTA .*?− R\$ 15,00/, /ISS .*?\+ R\$ 4,29/, /Repasse líquido da hospedagem .*?R\$ 90,00/]) expect(text).toMatch(part);
  expect(html).toContain('aria-label="Editar comissão da OTA no lote"');
  expect(html).not.toContain("Comissão da OTA");
});

it("shows one final total for direct sales without a redundant Stays subtotal", () => {
  const html = renderToStaticMarkup(createElement(ReservationSettlementFlow, { flow: { ...flow, mode: "direct", commissionCents: 0, commissionOrigin: "not_applicable", expectedCents: 12000 }, reference: "SYNTHETIC", channel: "direct", batchId: null, batchTitle: null }));
  expect(html).toContain("Total a receber");
  expect(html).not.toContain("Total Stays · hospedagem e extras");
  expect(html.match(/Total a receber/g)).toHaveLength(1);
});
