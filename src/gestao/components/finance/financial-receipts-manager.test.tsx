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

const statementReceipt = (over: Partial<FinancialReceipt>): FinancialReceipt => ({
  id: "r1", receiptCode: "REC-000001", effectiveDate: "2026-08-10", amountCents: 45000, method: "pix", financialAccount: "Banco do Brasil",
  externalReference: null, description: "Sinal da reserva", source: "manual", status: "unmatched", reconciliationNote: null, reconciledAt: null,
  reopenedAt: null, cancelledAt: null, createdAt: "2026-08-10T12:00:00Z", updatedAt: "2026-08-10T12:00:00Z", distributedCents: 45000, distributionVersion: 1, ...over,
});

it("keeps the statement row as it was when no statement info is given", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, { receipts: [statementReceipt({})], statementView: true }));
  expect(html).toContain("A conciliar");
  expect(html).not.toContain("Sem extrato");
  expect(html).not.toContain("data-bank");
});

it("labels each entry with its bank statement situation, guest and reservation", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    statementView: true,
    receipts: [statementReceipt({}), statementReceipt({ id: "r2", receiptCode: "REC-000002", method: "cash", financialAccount: "Caixa" }),
      statementReceipt({ id: "r3", receiptCode: "REC-000003", status: "reconciled" }), statementReceipt({ id: "r4", receiptCode: "REC-000004", status: "cancelled" })],
    statementInfo: {
      r1: { bankState: "without", kindLabel: "Hospedagem direta", guestName: "Maria Souza", reservations: [{ reference: "AB12C" }, { reference: "CD34E" }, { reference: "EF56G" }], reservationCount: 3 },
      r2: { bankState: "cash", kindLabel: "Consumo", guestName: null, reservations: [], reservationCount: 0 },
      r3: { bankState: "with", kindLabel: "Hospedagem direta", guestName: null, reservations: [], reservationCount: 0 },
      r4: { bankState: "without", kindLabel: "Ainda sem reserva", guestName: null, reservations: [], reservationCount: 0 },
    },
  }));
  expect(html).toMatch(/data-bank="without"[^>]*>Pendente</);
  expect(html).toContain("Entradas do sistema");
  expect(html).not.toContain("Extrato de transações");
  expect(html).toMatch(/data-bank="cash" title="Não passa no banco">Dinheiro</);
  expect(html).toMatch(/data-bank="with"[^>]*>Conciliada</);
  expect(html).toContain("Hospedagem direta · Maria Souza");
  expect(html).toContain("/reservas/AB12C");
  expect(html).toContain("Reserva CD34E");
  expect(html).not.toContain("EF56G");
  expect(html).toContain("mais 1");
  // Cancelada continua "Cancelada", sem etiqueta de extrato.
  expect(html).toContain("Cancelada");
  expect(html.match(/data-bank="without"/g)).toHaveLength(1);
});

it("manages the settlement inside its own lot", () => {
  const receipt = { id: "r1", receiptCode: "REC-1", effectiveDate: "2026-11-21", amountCents: 9500, method: "bank_transfer", financialAccount: "Conta", externalReference: null, description: null,
    source: "manual", status: "received", reconciliationNote: null, reconciledAt: null, reopenedAt: null, cancelledAt: null, createdAt: "2026-11-21T12:00:00Z", updatedAt: "2026-11-21T12:00:00Z",
    batchId: "98000000-0000-4000-8000-000000000001", batchTitle: "Expedia novembro" } as unknown as FinancialReceipt;
  for (const statementView of [true, false]) {
    const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, { receipts: [receipt], accounts: [], statementView, openReceiptId: "r1" }));
    expect(html).toContain('/lotes?lote=98000000-0000-4000-8000-000000000001">Gerenciar lote');
  }
});

it("Pix na Conta da Érika aparece com o nome da conta e já resolvido, sem esperar o banco", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    statementView: true, receipts: [statementReceipt({ method: "pix", financialAccount: "Conta da Érika", status: "reconciled" })],
    statementInfo: { r1: { bankState: "cash", kindLabel: "Hospedagem direta", guestName: null, reservations: [], reservationCount: 0 } },
  }));
  expect(html).toMatch(/data-bank="cash" title="Não passa no banco">Conta da Érika</);
  expect(html).not.toContain(">Dinheiro<");
});

it("cartão de crédito aparece pendente e sem atalho para o extrato do banco", () => {
  const html = renderToStaticMarkup(createElement(FinancialReceiptsManager, {
    statementView: true, openReceiptId: "r1", receipts: [statementReceipt({ method: "credit_card", financialAccount: "Cartão de crédito" })],
    statementInfo: { r1: { bankState: "without", accountKind: "card", kindLabel: "Hospedagem direta", guestName: null, reservations: [], reservationCount: 0 } },
  }));
  expect(html).toMatch(/data-bank="without"[^>]*>Pendente</);
  expect(html).toContain("fica pendente até termos os dados da maquininha");
  expect(html).not.toContain("Conciliar no extrato</a>");
});

it("dinheiro na reserva aparece conciliado e com a forma Dinheiro, mesmo quando veio da Stays; cartão continua a conciliar", () => {
  const html = (over: Partial<FinancialReceipt>) => renderToStaticMarkup(createElement(FinancialReceiptsManager, { receipts: [statementReceipt(over)], reservationReference: "AB12C", collectionMode: "direct" }));
  for (const over of [{ method: "cash", status: "reconciled" }, { method: "other", description: "Dinheiro (Stays)" }] as const) {
    expect(html(over)).toContain("Conciliada");
    expect(html(over)).toContain("Dinheiro · Banco do Brasil");
    expect(html(over)).not.toContain("A conciliar");
  }
  expect(html({ method: "other", description: "Consumo · cartão de crédito · conta 1" })).toContain("A conciliar");
});
