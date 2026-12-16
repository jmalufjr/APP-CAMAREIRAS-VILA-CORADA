import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InvoiceSummary } from "@/gestao/lib/integrations/fiscal/invoice";
import type { InvoiceArchiveEntry } from "@/gestao/lib/integrations/fiscal/invoice-archive";
import { NOTE_STATE_LABELS, nfceDocumentState, type NfceDocumentSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { previewErrorText } from "../document-preview";
import { IssuedNoteRowView } from "./issued-note-row";
import {
  ISSUED_STATE_FILTERS, cancelBlockedText, consumptionRows, filterIssuedNotes, guestNameFrom, issuedPeriod, issuedRowView, issuedTotals, lodgingRows,
  nfceRowActions, parseIssuedFilters, recipientText, searchesNames, type IssuedNoteRow,
} from "./issued-notes";
import { NfceActions } from "./nfce-actions";

const invoice = (id: string, externalId: string, status: InvoiceSummary["status"], amount: number, number: string | null = null): InvoiceSummary =>
  ({ id, reservation_external_id: externalId, status, revision: 3, amount_cents: amount, number, scope: "lodging_only", updated_at: "2026-11-20T15:00:00Z" });
const entry = (id: number, invoiceId: string, status: "issued" | "cancelled", number: string, createdAt: string, current = true): InvoiceArchiveEntry =>
  ({ id, invoice_id: invoiceId, dps_number: id + 10, revision: 4, number, status, amount_cents: 90000, created_at: createdAt, current });
function nfce(id: string, status: NfceDocumentSummary["status"], number: number, overrides: Partial<NfceDocumentSummary> = {}): NfceDocumentSummary {
  return {
    id, environment: "production", series: 1, number, accessKey: status === "rejected" ? null : `${"2".repeat(36)}${String(number).padStart(8, "0")}`,
    accountId: "00000000-0000-4000-8000-000000000001", reservationExternalId: "ext-1", reservationReference: "RES01", status,
    // O MESMO estado que a leitura do banco entrega (nfceDocumentFromRow): nota de teste emitida vem como "test".
    state: nfceDocumentState(status, overrides.environment ?? "production"), revision: 2, amountCents: 4500, serviceFeeCents: 450,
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
const everything = { kind: "" as const, state: "" as const, search: "", from: null, to: null, test: false };
const GREEN = /data-tone="(success|ok)"/;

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
    // Cada linha sabe de qual reserva é (para o nome do hóspede) e qual registro guarda a nota (para quem ela saiu).
    expect(rows.find(row => row.key === "nfse:inv-1:11")).toMatchObject({ reservationExternalId: "ext-1", archiveEventId: 1, consumerIdentified: null });
    expect(rows.find(row => row.key === "nfse:inv-2:aberta")).toMatchObject({ reservationExternalId: "ext-2", archiveEventId: null });
    expect(rows.find(row => row.key === "nfce:doc-1")).toMatchObject({ reservationExternalId: "ext-1", archiveEventId: null, consumerIdentified: false });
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
      test: 0,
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
      .toEqual({ kind: "nfce", state: "rejeitada", payment: "", search: "res01", from: null, to: null, test: false });
    expect(parseIssuedFilters({ tipo: "x", estado: "y" }, { from: null, to: null })).toMatchObject({ kind: "", state: "", test: false });
  });

  it("o filtro de situação usa o mesmo nome que o selo da linha mostra", () => {
    for (const item of ISSUED_STATE_FILTERS) if (item.state) expect(item.label, item.key).toBe(NOTE_STATE_LABELS[item.state]);
    const filtered = filterIssuedNotes(rows, { ...everything, state: "rejeitada" });
    const option = ISSUED_STATE_FILTERS.find(item => item.key === "rejeitada")!.label;
    for (const row of filtered) expect(renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={row} canWrite /></tbody></table>)).toContain(`>${option}<`);
  });
});

describe("notas de teste (ambiente de teste da SEFAZ)", () => {
  const testDocs = consumptionRows([
    nfce("doc-t1", "issued", 3, { environment: "homologation", issuedAt: "2026-11-24T10:00:00Z", amountCents: 9900 }),
    nfce("doc-t2", "rejected", 4, { environment: "homologation", rejectionMessage: "Rejeição de teste" }),
    nfce("doc-t3", "cancelled", 2, { environment: "homologation", cancelledAt: "2026-11-20T10:00:00Z" }),
  ]);
  const mixed = [...rows, ...testDocs];

  it("o ambiente gravado no documento decide: só produção é nota de verdade", () => {
    expect(testDocs.every(row => row.test)).toBe(true);
    expect(rows.every(row => !row.test)).toBe(true);
    // Ambiente ausente ou desconhecido nunca vira nota de verdade.
    expect(consumptionRows([nfce("doc-x", "issued", 1, { environment: undefined as unknown as "production" })])[0].test).toBe(true);
  });

  it("nunca aparece na lista de emitidas nem soma nos totais; fica só na aba Notas de teste", () => {
    const main = filterIssuedNotes(mixed, everything);
    expect(main.some(row => row.test)).toBe(false);
    expect(filterIssuedNotes(mixed, { ...everything, state: "emitida" }).map(row => row.key)).toEqual(["nfce:doc-1", "nfse:inv-1:11"]);
    expect(issuedTotals(mixed)).toEqual({
      nfse: { issued: 1, issuedCents: 90000, cancelled: 1, attention: 1 },
      nfce: { issued: 1, issuedCents: 4500, cancelled: 1, attention: 2 },
      test: 3,
    });
    const tab = parseIssuedFilters({ ambiente: "teste", tipo: "nfse" }, { from: null, to: null });
    expect(tab).toMatchObject({ test: true, kind: "nfce" });
    expect(filterIssuedNotes(mixed, tab).map(row => row.key)).toEqual(["nfce:doc-t1", "nfce:doc-t2", "nfce:doc-t3"]);
    expect(issuedTotals(filterIssuedNotes(mixed, tab))).toMatchObject({ nfce: { issued: 0, issuedCents: 0 }, test: 3 });
  });

  it("mostra Teste, nunca Emitida nem verde, com a situação por extenso", () => {
    expect(issuedRowView(testDocs[0])).toEqual({ state: "test", detail: "Autorizada no ambiente de teste, sem valor fiscal" });
    expect(issuedRowView(testDocs[1])).toEqual({ state: "test", detail: "Não foi aceita no ambiente de teste · Rejeição de teste" });
    expect(issuedRowView(testDocs[2]).detail).toBe("Cancelada no ambiente de teste");
    expect(issuedRowView(rows[3])).toEqual({ state: "issued", detail: null });
    const html = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={testDocs[0]} canWrite issuing={{ enabled: true, environment: "homologation" }} /></tbody></table>);
    expect(html).toContain(">Teste<");
    expect(html).not.toMatch(GREEN);
    expect(html).not.toContain(">Emitida<");
    // As ações continuam valendo para o documento real (PDF, XML, cancelar), com o texto de teste.
    expect(html).toContain("Nota de consumo nº 3 (teste)");
    expect(html).toContain('download="nota-consumo-teste-3.xml"');
    expect(html).toContain("nota de teste, sem valor fiscal");
  });
});

describe("para quem a nota saiu e de qual hóspede é", () => {
  const lodging = rows.find(row => row.key === "nfse:inv-1:11")!;
  const named: IssuedNoteRow[] = [
    { ...lodging, guestName: "Pessoa Teste", recipientName: "Empresa Sintética Ltda" },
    { ...rows.find(row => row.key === "nfce:doc-1")!, guestName: "Outra Hóspede", consumerIdentified: true },
    { ...rows.find(row => row.key === "nfse:inv-2:aberta")!, guestName: "Terceiro Hóspede" },
  ];

  it("a busca com letras procura no hóspede e em quem recebeu a nota, sem acento", () => {
    expect(searchesNames("empresa")).toBe(true);
    expect(searchesNames("0015")).toBe(false);
    expect(filterIssuedNotes(named, { ...everything, search: "sintetica" }).map(row => row.key)).toEqual(["nfse:inv-1:11"]);
    expect(filterIssuedNotes(named, { ...everything, search: "outra hospede" }).map(row => row.key)).toEqual(["nfce:doc-1"]);
    expect(filterIssuedNotes(named, { ...everything, search: "hospede" }).map(row => row.key).sort()).toEqual(["nfce:doc-1", "nfse:inv-2:aberta"]);
    expect(filterIssuedNotes(named, { ...everything, search: "ninguem" })).toEqual([]);
  });

  it("mostra o nome que está na nota ou se o consumidor foi identificado; nunca CPF ou CNPJ", () => {
    expect(recipientText(named[0])).toBe("Empresa Sintética Ltda");
    expect(recipientText({ ...lodging, recipientName: null })).toBe("Sem identificação de quem recebe");
    // Sem leitura do arquivo da nota: indisponível, nunca "sem identificação".
    expect(recipientText(lodging)).toBe("Nome indisponível agora");
    // Nota de consumo para pessoa ou empresa: o texto não afirma CPF (pode ter sido CNPJ).
    expect(recipientText(named[1])).toBe("Cliente identificado na nota");
    expect(recipientText(rows.find(row => row.key === "nfce:doc-1")!)).toBe("Consumidor sem identificação");
    expect(recipientText(named[2])).toBe("—");
    const html = renderToStaticMarkup(<table><tbody>{named.map(row => <IssuedNoteRowView key={row.key} row={row} canWrite />)}</tbody></table>);
    expect(html).toContain("Empresa Sintética Ltda");
    expect(html).toContain("Pessoa Teste");
    expect(html).toContain('data-label="Para quem"');
    expect(html).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|CPF \d|CNPJ/);
  });
});

describe("arquivos da nota de hospedagem", () => {
  const lodging: IssuedNoteRow = { ...rows.find(row => row.key === "nfse:inv-1:11")!, guestName: "Pessoa Teste", recipientName: null };
  const render = (row: IssuedNoteRow, canWrite: boolean) => renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={row} canWrite={canWrite} /></tbody></table>);

  it("'Ver PDF', 'Baixar XML' e 'Mais' saem com o mesmo botão do kit, do mesmo tamanho, lado a lado", () => {
    const html = render(lodging, true);
    const buttonTag = (text: string) => new RegExp(`<(?:button|a)([^>]*)>(?:<svg[\\s\\S]*?</svg>)?${text}</(?:button|a)>`).exec(html)?.[1] ?? "";
    const pdf = buttonTag("Ver PDF");
    const xml = buttonTag("Baixar XML");
    expect(pdf).toContain('data-size="sm"');
    expect(xml).toContain('data-size="sm"');
    expect(pdf.match(/class="([^"]*)"/)?.[1]).toBe(xml.match(/class="([^"]*)"/)?.[1]);
    // O botão do PDF tem o ícone de folha, como os demais do kit.
    expect(html).toMatch(/<svg[^>]*>[\s\S]*?<\/svg>Ver PDF<\/button>/);
    expect(html).not.toContain("buttonQuiet");
  });

  it("administrador vê Baixar XML da nota em vigor, ao lado do PDF", () => {
    const html = render(lodging, true);
    expect(html).toContain("Ver PDF");
    expect(html).toContain('href="/gestao/api/reservations/invoices/inv-1/xml?number=15"');
    expect(html).toContain('download="nota-hospedagem-15.xml"');
  });

  it("nota anterior da mesma reserva (cancelada e substituída): administrador baixa o XML dela e o XML do cancelamento", () => {
    const previous = render(rows.find(row => row.number === "9" && row.kind === "nfse")!, true);
    expect(previous).toContain("Nota anterior da mesma reserva");
    expect(previous).toContain('href="/gestao/api/reservations/invoices/inv-1/xml?number=9"');
    expect(previous).toContain('download="nota-hospedagem-9.xml"');
    expect(previous).toContain('href="/gestao/api/reservations/invoices/inv-1/xml?number=9&amp;tipo=cancelamento"');
    expect(previous).toMatch(/>Baixar XML do cancelamento<\/a>/);
    // nota em vigor e emitida não tem cancelamento a baixar
    expect(render(lodging, true)).not.toContain("Baixar XML do cancelamento");
    // quem só consulta não baixa XML nenhum
    expect(render(rows.find(row => row.number === "9" && row.kind === "nfse")!, false)).not.toContain("Baixar XML");
  });

  it("quem só consulta e nota sem arquivo não têm o botão", () => {
    expect(render(lodging, false)).not.toContain("Baixar XML");
    const open = render(rows.find(row => row.key === "nfse:inv-2:aberta")!, true);
    expect(open).not.toContain("Baixar XML");
    expect(open).not.toContain("Ver PDF");
    expect(open).toContain("Resolver na reserva");
  });

  it("o aviso de PDF indisponível só fala em XML quando a linha tem esse botão", () => {
    expect(previewErrorText(false)).not.toMatch(/XML/);
    expect(previewErrorText(true)).toContain("Baixar XML");
    expect(render(lodging, false)).not.toMatch(/baixe o XML/i);
  });
});

describe("ações da nota de consumo", () => {
  const live = { enabled: true, environment: "production" as const };
  const testing = { enabled: true, environment: "homologation" as const };
  const off = { enabled: false, environment: "production" as const };
  const issued = rows.find(row => row.key === "nfce:doc-1")!;
  const [testIssued] = consumptionRows([nfce("doc-t9", "issued", 3, { environment: "homologation" })]);

  it("emitida: PDF, XML, cancelar com motivo e consultar o resultado (para cancelamento que ficou sem resposta)", () => {
    const actions = nfceRowActions(issued, live);
    expect(actions).toEqual({ query: "confirm", cancel: "allowed" });
    const html = renderToStaticMarkup(<NfceActions id="doc-1" number="7" state="issued" canWrite actions={actions} />);
    expect(html).toContain("Ver PDF");
    expect(html).toContain('href="/gestao/api/fiscal/nfce/doc-1/xml"');
    expect(html).toContain("Cancelar esta nota");
    expect(html).toContain("não pode ser desfeito");
    expect(html).toMatch(/<button[^>]*>Consultar resultado<\/button>/);
    expect(html).not.toMatch(/Emitir|Reenviar/);
  });

  it("cancelar exige a emissão ligada no mesmo ambiente da nota; senão não há botão e a linha diz o motivo", () => {
    // Nota de verdade com o sistema em teste: nunca se oferece cancelar (seria um cancelamento real).
    expect(nfceRowActions(issued, testing)).toEqual({ query: "confirm", cancel: "other_environment" });
    const real = renderToStaticMarkup(<NfceActions id="doc-1" number="7" state="issued" canWrite actions={nfceRowActions(issued, testing)} />);
    expect(real).not.toMatch(/>Cancelar<|Cancelar esta nota/);
    expect(real).toContain("Cancelamento indisponível: o sistema está em ambiente de teste e esta nota tem valor fiscal.");
    expect(real).toContain("Baixar XML");
    // Nota de teste com o sistema emitindo de verdade.
    expect(nfceRowActions(testIssued, live).cancel).toBe("other_environment");
    expect(cancelBlockedText("other_environment", true)).toBe("Cancelamento indisponível: esta nota é de teste e o sistema está emitindo de verdade.");
    expect(nfceRowActions(testIssued, testing).cancel).toBe("allowed");
    // Chave desligada ou ambiente não informado: nem cancelar nem consulta de nota emitida.
    for (const issuing of [off, { enabled: true, environment: null }, { enabled: false, environment: null }]) {
      expect(nfceRowActions(issued, issuing)).toEqual({ query: null, cancel: "off" });
    }
    expect(cancelBlockedText("off", false)).toBe("Cancelamento indisponível: a emissão de notas de consumo está desligada.");
    expect(cancelBlockedText("allowed", false)).toBeNull();
    // Sem dizer o ambiente (padrão do componente e da linha), nada de cancelamento.
    const bare = renderToStaticMarkup(<NfceActions id="doc-1" number="7" state="issued" canWrite />);
    expect(bare).not.toMatch(/>Cancelar<|Cancelar esta nota/);
    const row = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={issued} canWrite /></tbody></table>);
    expect(row).not.toMatch(/>Cancelar<|Cancelar esta nota/);
    expect(renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={issued} canWrite issuing={live} /></tbody></table>)).toMatch(/<button[^>]*>Cancelar<\/button>/);
  });

  it("aba Notas de teste, com a nota como o banco entrega (state 'test'): tem PDF, XML, consultar e cancelar, e o filtro 'Emitida' a encontra", () => {
    // A leitura real devolve a nota de teste emitida com state "test"; a linha guarda a situação de verdade.
    const fromDatabase = nfce("doc-t7", "issued", 21, { environment: "homologation", issuedAt: "2026-11-24T10:00:00Z" });
    expect(fromDatabase.state).toBe("test");
    const [row] = consumptionRows([fromDatabase]);
    expect(row).toMatchObject({ state: "issued", test: true });
    expect(issuedRowView(row)).toEqual({ state: "test", detail: "Autorizada no ambiente de teste, sem valor fiscal" });
    expect(nfceRowActions(row, testing)).toEqual({ query: "confirm", cancel: "allowed" });
    const html = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={row} canWrite issuing={testing} /></tbody></table>);
    expect(html).toContain("Ver PDF");
    expect(html).toContain('href="/gestao/api/fiscal/nfce/doc-t7/xml"');
    expect(html).toMatch(/<button[^>]*>Cancelar<\/button>/);
    expect(html).toMatch(/<button[^>]*>Consultar resultado<\/button>/);
    // continua "Teste", nunca "Emitida" nem verde
    expect(html).toContain(">Teste<");
    expect(html).not.toContain(">Emitida<");
    expect(html).not.toMatch(GREEN);
    // o filtro de situação "Emitida" da aba de teste encontra a nota
    const tab = { ...everything, test: true, kind: "nfce" as const };
    expect(filterIssuedNotes([row], { ...tab, state: "emitida" }).map(item => item.key)).toEqual(["nfce:doc-t7"]);
    expect(filterIssuedNotes([row], { ...tab, state: "cancelada" })).toEqual([]);
    // e cancelada de teste também tem os arquivos, mais o XML do cancelamento
    const [cancelled] = consumptionRows([nfce("doc-t8", "cancelled", 22, { environment: "homologation", cancelledAt: "2026-11-25T10:00:00Z" })]);
    const cancelledHtml = renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={cancelled} canWrite issuing={testing} /></tbody></table>);
    expect(cancelledHtml).toContain('href="/gestao/api/fiscal/nfce/doc-t8/xml?tipo=cancelamento"');
    expect(cancelledHtml).toMatch(/>Baixar XML do cancelamento<\/a>/);
  });

  it("sem resposta: só consultar, nunca reenviar", () => {
    const waiting = rows.find(row => row.key === "nfce:doc-3")!;
    expect(nfceRowActions(waiting, live)).toEqual({ query: "answer", cancel: null });
    // A consulta de nota sem resposta aparece mesmo com a chave desligada: o servidor responde com a frase certa.
    expect(nfceRowActions(waiting, off).query).toBe("answer");
    const html = renderToStaticMarkup(<NfceActions id="doc-3" number="9" state="processing" canWrite actions={nfceRowActions(waiting, live)} />);
    expect(html).toMatch(/<button[^>]*>Consultar resultado<\/button>/);
    expect(html).not.toContain("Baixar XML");
    expect(html).not.toMatch(/Emitir|Reenviar|Cancelar/);
  });

  it("recusada: só oferece conferir a recusa quando a nota chegou a ser enviada e o número continua preso", () => {
    const [stuck, released, neverSent] = consumptionRows([
      nfce("doc-r1", "rejected", 12, { transmissionStartedAt: "2026-11-21T12:00:05Z" }),
      nfce("doc-r2", "rejected", 13, { transmissionStartedAt: "2026-11-21T12:00:05Z", numberReleased: true }),
      nfce("doc-r3", "rejected", 14),
    ]);
    expect([stuck.checkPending, released.checkPending, neverSent.checkPending]).toEqual([true, false, false]);
    // Recusa por causa do próprio número (já usado, inutilizado, denegado): o número nunca é liberado, então a
    // conferência não mudaria nada e o botão não aparece.
    for (const rejectionCode of ["204", "205", "206", "218", "539"]) {
      const [taken] = consumptionRows([nfce("doc-r9", "rejected", 15, { transmissionStartedAt: "2026-11-21T12:00:05Z", rejectionCode })]);
      expect(taken.checkPending, rejectionCode).toBe(false);
      expect(nfceRowActions(taken, live)).toEqual({ query: null, cancel: null });
    }
    expect(nfceRowActions(stuck, live)).toEqual({ query: "rejection", cancel: null });
    expect(nfceRowActions(released, live)).toEqual({ query: null, cancel: null });
    expect(nfceRowActions(neverSent, live)).toEqual({ query: null, cancel: null });
    const html = renderToStaticMarkup(<NfceActions id="doc-r1" number="12" state="rejected" canWrite actions={nfceRowActions(stuck, live)} />);
    expect(html).toMatch(/<button[^>]*>Conferir a recusa na SEFAZ<\/button>/);
    expect(html).not.toContain("Baixar XML");
    expect(renderToStaticMarkup(<NfceActions id="doc-r2" number="13" state="rejected" canWrite actions={nfceRowActions(released, live)} />)).not.toMatch(/<button/);
  });

  it("sem acesso de administrador os botões de escrita ficam desligados", () => {
    const html = renderToStaticMarkup(<NfceActions id="doc-1" number="7" state="issued" canWrite={false} actions={nfceRowActions(issued, live)} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Cancelar<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Consultar resultado<\/button>/);
  });
});

describe("nome do hóspede nas notas emitidas", () => {
  const snapshot = new Map([["ext-1", "Hóspede Sintético"]]);
  const stored = new Map([["ext-2", "  Pessoa   Gravada "], ["ext-3", "   "]]);
  const remembered = new Map([["ext-3", "Pessoa Lembrada"], ["ext-1", "Outro Nome"]]);

  it("usa a primeira fonte que tiver o nome: retrato da Stays, cobranças gravadas, nomes já buscados por outra tela", () => {
    expect(guestNameFrom("ext-1", [snapshot, stored, remembered])).toBe("Hóspede Sintético");
    expect(guestNameFrom("ext-2", [snapshot, stored, remembered])).toBe("Pessoa Gravada");
    // Nome em branco não conta: passa para a próxima fonte.
    expect(guestNameFrom("ext-3", [snapshot, stored, remembered])).toBe("Pessoa Lembrada");
  });

  it("sem reserva ou sem nome em nenhuma fonte, fica sem nome e só aí a linha diz que o hóspede não foi informado", () => {
    expect(guestNameFrom(null, [snapshot])).toBeNull();
    expect(guestNameFrom("ext-9", [snapshot, stored, remembered])).toBeNull();
    const row = rows.find(item => item.key === "nfce:doc-1")!;
    const view = (guestName: string | null) => renderToStaticMarkup(<table><tbody><IssuedNoteRowView row={{ ...row, guestName }} canWrite={false} /></tbody></table>);
    const named = view(guestNameFrom("ext-3", [snapshot, stored, remembered]));
    expect(named).toContain("<strong>Pessoa Lembrada</strong>");
    expect(named).not.toContain("Hóspede não informado");
    expect(view(null)).toContain("Hóspede não informado");
  });
});
