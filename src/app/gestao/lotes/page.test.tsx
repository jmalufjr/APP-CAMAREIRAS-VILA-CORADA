import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OtaBatch } from "@/gestao/lib/finance/ota-batches";
const mock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/gestao/lib/finance/ota-batches.server", () => ({ getOtaBatch: mock.get }));
vi.mock("@/gestao/lib/finance/financial-accounts.server", () => ({ listFinancialAccountChoices: async () => ({ state: "connected", accounts: [] }) }));
import BatchesPage from "./page";
import { OtaBatchesManager } from "@/gestao/components/finance/ota-batches-manager";

describe("Lotes operacionais", () => {
  it("shows loading honestly, manual batch entry and status filters", () => {
    const html = renderToStaticMarkup(createElement(OtaBatchesManager));
    expect(html).toContain("<h1>Lotes</h1>");
    expect(html).toContain("Novo lote");
    expect(html).toContain("Carregando lotes");
    expect(html).toContain("Recebidos");
    expect(html).toContain("Lotes por OTA");
    expect(html).toContain("Expedia");
    expect(html).toContain("Buscar");
    expect(html).not.toContain("Em breve");
    expect(html).not.toContain("R$");
  });
});

describe("Link para um lote", () => {
  const id = "98000000-0000-4000-8000-000000000001";
  const batch: OtaBatch = { id, title: "Expedia novembro", channel: "expedia", expected_date: "2026-11-20", status: "received", version: 3, receipt_id: "r1", receipt_created: true,
    receipt: { receipt_code: "REC-1", effective_date: "2026-11-21", amount_cents: 9500, distributed_cents: 9000 },
    items: [{ charge_id: "c1", reference: "AB12C", listing: "Suíte 01", source_cents: 10500, gross_cents: 11000, commission_cents: 1000, net_cents: 10500, iss_cents: 500, commission_confirmed: true }],
    history: [{ action: "receive", reason: "Baixa", created_at: "2026-11-21T12:00:00Z" }] };
  const render = async (lote?: string) => renderToStaticMarkup(await BatchesPage({ searchParams: Promise.resolve({ lote }) }));
  beforeEach(() => { mock.get.mockReset(); });
  it("abre já dentro do lote, na situação dele, com as ações", async () => {
    mock.get.mockResolvedValue(batch);
    const html = await render(id);
    expect(mock.get).toHaveBeenCalledWith(id);
    for (const text of ['aria-label="Expedia novembro"', "/reservas/AB12C", "Desfazer baixa", "Recebido em 21/11/2026", "105,00", "receiptId=r1"]) expect(html).toContain(text);
    expect(html).toMatch(/aria-pressed="true">Recebidos/);
    expect(html).not.toContain("Registrar recebimento");
  });
  it("lote a receber oferece editar e receber", async () => {
    mock.get.mockResolvedValue({ ...batch, status: "open", receipt_id: null, receipt: null });
    const html = await render(id);
    for (const text of ["Editar lote", "Registrar recebimento", "Excluir lote"]) expect(html).toContain(text);
    expect(html).toMatch(/aria-pressed="true">A receber/);
  });
  it("lote que não existe, falha de leitura e link inválido avisam em vez de calar", async () => {
    mock.get.mockResolvedValue(null); expect(await render(id)).toContain("Este lote não foi encontrado");
    mock.get.mockRejectedValue(new Error("x")); expect(await render(id)).toContain("Não foi possível abrir este lote agora");
    mock.get.mockClear(); expect(await render("abc")).toContain("Este lote não foi encontrado"); expect(mock.get).not.toHaveBeenCalled();
    expect(await render()).not.toContain("<dialog");
  });
});
