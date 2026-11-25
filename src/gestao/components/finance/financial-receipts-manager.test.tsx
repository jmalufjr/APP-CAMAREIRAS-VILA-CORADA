import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));

import { FinancialReceiptsManager } from "./financial-receipts-manager";
import type { FinancialReceipt } from "@/gestao/lib/finance/financial-receipts";

it("offers an entry already linked to the reservation when OTA extras or consumption are pending", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    receipts: [], accounts: [], reservationReference: "SYNTHETIC", collectionMode: "ota",
    totalReceivableCents: 9000, directPendingCents: 1250,
  }));
  expect(html).toContain("Registrar entrada nesta reserva");
  expect(html).toContain("Total previsto em conta:");
  expect(html).toContain("Disponível para nova entrada direta:");
  expect(html).toContain("R$ 12,50");
  expect(html).not.toContain("disabled=\"\"");
});

it("shows the reservation total once when all direct money remains to be received", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    receipts: [], accounts: [], reservationReference: "SYNTHETIC", collectionMode: "direct",
    totalReceivableCents: 15000, directPendingCents: 15000,
  }));
  expect(html).toContain("Total a receber:");
  expect(html).not.toContain("Saldo direto pendente:");
  expect(html).not.toContain("Disponível para nova entrada direta:");
  expect(html.split("R$ 150,00")).toHaveLength(2);
});

it("keeps the remaining direct amount distinct after a partial receipt", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    receipts: [], accounts: [], reservationReference: "SYNTHETIC", collectionMode: "direct",
    totalReceivableCents: 15000, directPendingCents: 5000,
  }));
  expect(html).toContain("Total a receber:");
  expect(html).toContain("Disponível para nova entrada direta:");
  expect(html).toContain("R$ 50,00");
});

it("keeps the action visible but explains why an OTA stay without direct balance cannot create a receipt", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    receipts: [], accounts: [], reservationReference: "SYNTHETIC", collectionMode: "ota",
    directPendingCents: 0,
  }));
  expect(html).toContain("Registrar entrada nesta reserva");
  expect(html).toContain("A hospedagem da OTA é recebida pelo lote.");
  expect(html).toContain("disabled=\"\"");
});

it("shows a compact reservation receipt with its assigned amount and expandable actions", () => {
  const receipt: FinancialReceipt = {
    id: "synthetic-id", receiptCode: "ENT-SYNTHETIC", effectiveDate: "2026-10-03", amountCents: 12000,
    method: "pix", financialAccount: "Conta sintética", externalReference: null, description: null,
    source: "manual", status: "unmatched", reconciliationNote: null, reconciledAt: null, reopenedAt: null,
    cancelledAt: null, createdAt: "2026-10-03T12:00:00Z", updatedAt: "2026-10-03T12:00:00Z",
    distributedCents: 12000, reservationDistributedCents: 7000, distributionVersion: 1,
  };
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    receipts: [receipt], accounts: [], reservationReference: "SYNTHETIC", collectionMode: "direct",
    directPendingCents: 0,
  }));
  expect(html).toContain("ENT-SYNTHETIC");
  expect(html).toContain("Nesta reserva");
  expect(html).toContain("R$ 70,00");
  expect(html).toContain("Abrir detalhes da entrada");
  expect(html).not.toContain("Conciliação bancária da entrada");
});
