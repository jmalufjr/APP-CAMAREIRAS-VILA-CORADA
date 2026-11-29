import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InvoiceSummary } from "@/gestao/lib/integrations/fiscal/invoice";
import type { InvoiceArchiveEntry } from "@/gestao/lib/integrations/fiscal/invoice-archive";
import type { NfceDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { consumptionRows, filterIssuedNotes, issuedPeriod, issuedTotals, lodgingRows, parseIssuedFilters } from "./issued-notes";
import { NfceActions } from "./nfce-actions";

const invoice = (id: string, externalId: string, status: InvoiceSummary["status"], amount: number, number: string | null = null): InvoiceSummary =>
  ({ id, reservation_external_id: externalId, status, revision: 3, amount_cents: amount, number, scope: "lodging_only", updated_at: "2026-11-20T15:00:00Z" });
const entry = (id: number, invoiceId: string, status: "issued" | "cancelled", number: string, createdAt: string, current = true): InvoiceArchiveEntry =>
  ({ id, invoice_id: invoiceId, dps_number: id + 10, revision: 4, number, status, amount_cents: 90000, created_at: createdAt, current });
function nfce(id: string, status: NfceDocumentSummary["status"], number: number, overrides: Partial<NfceDocumentSummary> = {}): NfceDocumentSummary {
  return {
    id, environment: "production", series: 1, number, accessKey: status === "rejected" ? null : `${"2".repeat(36)}${String(number).padStart(8, "0")}`,
    accountId: "00000000-0000-4000-8000-000000000001", reservationExternalId: "ext-1", reservationReference: "RES01", status,
    state: status === "submitting" || status === "unknown" ? "processing" : status, revision: 2, amountCents: 4500, serviceFeeCents: 450,
    serviceFeeMode: "excluded", itemCount: 2, itemsHash: "a".repeat(64), accountVersion: 1, consumerIdentified: false,
    transmissionStartedAt: null, rejectionCode: null, rejectionMessage: null, protocol: null, issuedAt: null, cancelledAt: null,
    cancellationProtocol: null, cancellationReason: null, numberReleased: false, actor: "teste", requestId: "00000000-0000-4000-8000-000000000002",
    createdAt: "2026-11-21T12:00:00Z", updatedAt: "2026-11-21T12:00:00Z", ...overrides,
  };
}

const references = new Map([["ext-1", "RES01"], ["ext-2", "RES02"]]);
const invoices = [invoice("inv-1", "ext-1", "issued", 90000, "15"), invoice("inv-2", "ext-2", "rejected", 70000), invoice("inv-3", "ext-9", "draft", 50000)];
const rows = [
  ...lodgingRows([entry(1, "inv-1", "issued", "15", "2026-11-22T13:00:00Z"), entry(2, "inv-1", "cancelled", "9", "2026-10-02T13:00:00Z", false)], invoices, references),
  ...consumptionRows([
    nfce("doc-1", "issued", 7, { issuedAt: "2026-11-23T14:00:00Z" }),
    nfce("doc-2", "rejected", 8, { rejectionMessage: "Produto sem classificação" }),
    nfce("doc-3", "unknown", 9),
    nfce("doc-4", "cancelled", 5, { issuedAt: "2026-11-01T10:00:00Z", cancelledAt: "2026-11-02T10:00:00Z", cancellationReason: "CPF informado errado no caixa" }),
  ]),
];
const everything = { kind: "" as const, state: "" as const, search: "", from: null, to: null };

describe("tabela única de notas emitidas", () => {
  it("junta hospedagem e consumo com tipo, número, data, reserva, valor e situação", () => {
    expect(rows.map(row => `${row.kind}:${row.number ?? "-"}:${row.state}:${row.reservationReference ?? "-"}`)).toEqual([
      "nfse:15:issued:RES01", "nfse:9:cancelled:RES01", "nfse:-:rejected:RES02",
      "nfce:7:issued:RES01", "nfce:8:rejected:RES01", "nfce:9:processing:RES01", "nfce:5:cancelled:RES01",
    ]);
    // Rascunho de hospedagem não é nota emitida e não entra.
    expect(rows.some(row => row.id === "inv-3")).toBe(false);
    expect(rows.find(row => row.key === "nfce:doc-2")?.detail).toBe("Produto sem classificação");
    expect(rows.find(row => row.key === "nfce:doc-4")).toMatchObject({ detail: "CPF informado errado no caixa", date: "2026-11-02T10:00:00Z" });
    expect(rows.find(row => row.number === "9" && row.kind === "nfse")?.current).toBe(false);
  });

  it("ordena da mais recente para a mais antiga e filtra por tipo, situação, busca e período", () => {
    expect(filterIssuedNotes(rows, everything).map(row => row.key)[0]).toBe("nfce:doc-1");
    expect(filterIssuedNotes(rows, { ...everything, kind: "nfse" })).toHaveLength(3);
    expect(filterIssuedNotes(rows, { ...everything, state: "cancelada" }).map(row => row.number)).toEqual(["5", "9"]);
    expect(filterIssuedNotes(rows, { ...everything, state: "processando" }).map(row => row.key)).toEqual(["nfce:doc-3"]);
    expect(filterIssuedNotes(rows, { ...everything, search: "res02" }).map(row => row.id)).toEqual(["inv-2"]);
    expect(filterIssuedNotes(rows, { ...everything, search: "15" }).map(row => row.key)).toEqual(["nfse:inv-1:11"]);
    expect(filterIssuedNotes(rows, { ...everything, from: "2026-11-01", to: "2026-11-30" }).some(row => row.number === "9" && row.kind === "nfse")).toBe(false);
  });

  it("totais: só as válidas somam valor; canceladas e as que pedem atenção ficam à parte", () => {
    expect(issuedTotals(rows)).toEqual({
      nfse: { issued: 1, issuedCents: 90000, cancelled: 1, attention: 1 },
      nfce: { issued: 1, issuedCents: 4500, cancelled: 1, attention: 2 },
    });
  });

  it("período da URL: 90 dias por padrão, um mês inteiro ou tudo", () => {
    const now = new Date("2026-11-29T15:00:00Z");
    expect(issuedPeriod(undefined, now)).toEqual({ key: "", from: "2026-08-31", to: null });
    expect(issuedPeriod("2026-02", now)).toEqual({ key: "2026-02", from: "2026-02-01", to: "2026-02-28" });
    expect(issuedPeriod("2028-02", now).to).toBe("2028-02-29");
    expect(issuedPeriod("tudo", now)).toEqual({ key: "tudo", from: null, to: null });
    expect(issuedPeriod("ontem", now).key).toBe("");
    expect(parseIssuedFilters({ tipo: "nfce", estado: "rejeitada", q: " Res01 " }, { from: null, to: null }))
      .toEqual({ kind: "nfce", state: "rejeitada", search: "res01", from: null, to: null });
    expect(parseIssuedFilters({ tipo: "x", estado: "y" }, { from: null, to: null })).toMatchObject({ kind: "", state: "" });
  });
});

describe("ações da nota de consumo", () => {
  it("emitida: PDF, XML e cancelar com motivo", () => {
    const html = renderToStaticMarkup(<NfceActions id="doc-1" number="7" state="issued" canWrite />);
    expect(html).toContain("Ver PDF");
    expect(html).toContain('href="/gestao/api/fiscal/nfce/doc-1/xml"');
    expect(html).toContain("Cancelar esta nota");
    expect(html).toContain("não pode ser desfeito");
    expect(html).not.toContain("Consultar resposta");
  });

  it("sem resposta: só consultar, nunca reenviar; recusada: nenhuma ação de arquivo", () => {
    const waiting = renderToStaticMarkup(<NfceActions id="doc-3" number="9" state="processing" canWrite />);
    expect(waiting).toContain("Consultar resposta");
    expect(waiting).not.toContain("Baixar XML");
    expect(waiting).not.toMatch(/Emitir|Reenviar/);
    const rejected = renderToStaticMarkup(<NfceActions id="doc-2" number="8" state="rejected" canWrite />);
    expect(rejected).not.toContain("Baixar XML");
    expect(rejected).not.toContain("Consultar resposta");
  });

  it("sem acesso de administrador os botões de escrita ficam desligados", () => {
    const html = renderToStaticMarkup(<NfceActions id="doc-1" number="7" state="issued" canWrite={false} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Cancelar<\/button>/);
  });
});
