import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildNfeProc } from "../nfce/responses";
import { buildSignedNfce } from "../nfce/service.server";
import { signatureDigestValue } from "../nfce/signature.server";
import { NFE, SYNTHETIC_CPF, buildInput, drinkItem, protNFe, syntheticNfceCertificate, waterItem } from "../nfce/nfce.test-fixture";
import type { NfceBuildInput } from "../nfce/types";
import {
  accountingMonthRange, accountingMonthLabel, localDateTime, localDay, nfceNumberGaps, nfceProblemNote, nfceReportNote, nfceTotals,
  nfceWorkbook, nfseCancellationDate, nfseInMonth, nfseReportNote, nfseTotals, nfseWorkbook, previousAccountingMonth,
  type NfceReportRowFacts, type SheetCell,
} from "./accounting-report";

const certificate = syntheticNfceCertificate();

function nfeProc(overrides: Partial<NfceBuildInput> = {}) {
  const input = buildInput({ environment: "production", ...overrides });
  const { signedXml, accessKey } = buildSignedNfce(input, certificate);
  const prot = protNFe({ accessKey, tpAmb: "1", digVal: signatureDigestValue(signedXml) }).replace("<protNFe ", `<protNFe xmlns="${NFE}" `);
  return { xml: buildNfeProc(signedXml, prot), accessKey };
}

const facts = (accessKey: string, extra: Partial<NfceReportRowFacts> = {}): NfceReportRowFacts => ({
  number: 7, series: 1, accessKey, status: "issued", issuedAt: "2026-11-29T15:00:04Z", cancelledAt: null, protocol: "324260000000123",
  cancellationProtocol: null, reservation: "AB12C", amountCents: 0, serviceFeeCents: 0, ...extra,
});

const NS = "http://www.sped.fazenda.gov.br/nfse";
const KEY = "2".repeat(50);
function nfseXml(options: { dhEmi?: string; dCompet?: string; iss?: string; ret?: string; number?: string } = {}) {
  return `<NFSe xmlns="${NS}"><infNFSe Id="NFS${KEY}"><nNFSe>${options.number ?? "41"}</nNFSe><dhProc>2026-11-05T10:00:05-03:00</dhProc>`
    + `<valores><vBC>1000.00</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>${options.iss ?? "50.00"}</vISSQN><vTotalRet>0.00</vTotalRet><vLiq>1000.00</vLiq></valores>`
    + `<DPS><infDPS><dhEmi>${options.dhEmi ?? "2026-11-05T10:00:00-03:00"}</dhEmi><serie>49002</serie><nDPS>120</nDPS><dCompet>${options.dCompet ?? "2026-11-05"}</dCompet>`
    + `<toma><CPF>52998224725</CPF><xNome>Tomador Sintético</xNome></toma>`
    + `<serv><cServ><cTribNac>090102</cTribNac><xDescServ>Serviços de hospedagem da reserva QA-001</xDescServ></cServ></serv>`
    + `<valores><vServPrest><vServ>1000.00</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>${options.ret ?? "1"}</tpRetISSQN></tribMun></trib></valores>`
    + `</infDPS></DPS></infNFSe></NFSe>`;
}

const values = (rows: SheetCell[][]) => rows.map(row => row.map(cell => cell?.value ?? null));

describe("mês do relatório", () => {
  it("corta no horário da pousada (-03:00), com o fim exclusivo", () => {
    expect(accountingMonthRange("2026-12")).toEqual({ from: "2026-12-01T00:00:00-03:00", to: "2027-01-01T00:00:00-03:00", firstDay: "2026-12-01", lastDay: "2026-12-31" });
    expect(accountingMonthRange("2028-02").lastDay).toBe("2028-02-29");
    expect(() => accountingMonthRange("2026-13")).toThrow("ACCOUNTING_MONTH_INVALID");
    // 01/12 às 01:00 UTC ainda é 30/11 em Brasília.
    expect(localDay("2026-12-01T01:00:00Z")).toBe("2026-11-30");
    expect(localDateTime("2026-12-01T01:00:00Z")).toBe("30/11/2026 22:00");
    expect(previousAccountingMonth(new Date("2026-12-03T12:00:00Z"))).toBe("2026-11");
    expect(previousAccountingMonth(new Date("2027-01-01T02:00:00Z"))).toBe("2026-11");
    expect(previousAccountingMonth(new Date("2027-01-10T12:00:00Z"))).toBe("2026-12");
    expect(accountingMonthLabel("2026-11")).toBe("Novembro de 2026");
  });
});

describe("notas de consumo (NFC-e)", () => {
  it("lê do XML autorizado os valores, a taxa de serviço de 10% separada e os impostos de cada item", () => {
    const { xml, accessKey } = nfeProc({ items: [waterItem, { ...drinkItem, otherCents: 867 }], payments: [{ tPag: "17", amountCents: 10537 }], consumerCpf: SYNTHETIC_CPF });
    const note = nfceReportNote(xml, facts(accessKey));
    expect(note).toMatchObject({
      number: 7, series: 1, accessKey, status: "authorized", authorizationProtocol: "324260000000123", consumerDocument: SYNTHETIC_CPF,
      reservation: "AB12C", productsCents: 9670, serviceFeeCents: 867, discountCents: 0, totalCents: 10537, payments: "PIX", problem: null,
    });
    expect(note.items).toEqual([
      expect.objectContaining({ lineNumber: 1, code: "MB-AGUA", ncm: waterItem.ncm, cfop: waterItem.cfop, csosn: waterItem.csosn, quantity: 2, unit: "UN",
        unitPriceCents: 500, productCents: 1000, serviceFeeCents: 0, totalCents: 1000 }),
      expect.objectContaining({ lineNumber: 2, code: "PB-CAIPIRINHA", productCents: 8670, serviceFeeCents: 867, totalCents: 9537,
        pisCst: drinkItem.pisCst, cofinsCst: drinkItem.cofinsCst }),
    ]);
    expect(() => nfceReportNote(xml, facts("3".repeat(44)))).toThrow("ACCOUNTING_XML_MISMATCH");
  });

  it("nota cancelada aparece na lista e fica fora dos totais; nota ilegível entra com o aviso", () => {
    const { xml, accessKey } = nfeProc({ items: [waterItem], payments: [{ tPag: "01", amountCents: 1000 }] });
    const issued = nfceReportNote(xml, facts(accessKey));
    const cancelled = nfceReportNote(xml, facts(accessKey, { number: 8, status: "cancelled", cancelledAt: "2026-11-29T18:00:00Z", cancellationProtocol: "324260000000999" }));
    const broken = nfceProblemNote(facts("4".repeat(44), { number: 9, amountCents: 2200, serviceFeeCents: 200 }), "Não foi possível abrir o XML guardado desta nota");
    expect(broken).toMatchObject({ productsCents: 2000, serviceFeeCents: 200, totalCents: 2200, problem: expect.any(String), unread: true });
    // A nota ilegível conta como autorizada, mas o valor dela fica fora dos totais (mostrado à parte).
    expect(nfceTotals([issued, { ...cancelled }, broken])).toEqual({
      authorized: 2, cancelled: 1, problems: 1, unreadCents: 2200, productsCents: 1000, serviceFeeCents: 0, discountCents: 0, totalCents: 1000,
    });
    const brokenSummary = values(nfceWorkbook([issued, broken], [], { month: "2026-11", generatedAt: "2026-12-03T15:00:00Z", environmentLabel: null })[0].data).flat().join(" | ");
    expect(brokenSummary).toContain("Valor das notas não lidas (fora dos totais abaixo, conferir) | 22");
    const [summary, notes, items] = nfceWorkbook([issued, cancelled], [{ number: 10, reason: "Recusada pela SEFAZ (sem valor fiscal)" }],
      { month: "2026-11", generatedAt: "2026-12-03T15:00:00Z", environmentLabel: null });
    const noteRows = values(notes.data);
    expect(noteRows[0]).toContain("Taxa de serviço 10% bar (R$)");
    expect(noteRows[2]).toEqual(expect.arrayContaining([7, "Cancelada", "29/11/2026 15:00", "Não"]));
    expect(noteRows.at(-1)).toEqual(expect.arrayContaining(["Totais (só autorizadas)", 10]));
    expect(values(items.data)).toHaveLength(3);
    const summaryText = values(summary.data).flat().join(" | ");
    expect(summaryText).toContain("Novembro de 2026");
    expect(summaryText).toContain("Taxa de serviço 10% do bar");
    expect(summaryText).toContain("Números sem nota na faixa | 1");
  });

  it("aponta cada número da sequência que ficou sem nota, com o motivo", () => {
    expect(nfceNumberGaps([1, 2, 5, 6], new Map([[3, "rejected"], [4, "submitting"]]), new Set())).toEqual([
      { number: 3, reason: "Recusada pela SEFAZ (sem valor fiscal)" },
      { number: 4, reason: "Envio sem resposta da SEFAZ (conferir)" },
    ]);
    expect(nfceNumberGaps([10, 13], new Map(), new Set([11]))).toEqual([
      { number: 11, reason: "Número descartado (não usado)" },
      { number: 12, reason: "Sem nota no sistema (conferir)" },
    ]);
    expect(nfceNumberGaps([20, 22], new Map([[21, "issued"]]), new Set())).toEqual([{ number: 21, reason: "Nota autorizada em outro mês" }]);
    expect(nfceNumberGaps([], new Map(), new Set())).toEqual([]);
  });
});

describe("notas de hospedagem (NFS-e)", () => {
  it("lê do XML a competência, o tomador, a base, a alíquota e o ISS", () => {
    const note = nfseReportNote(nfseXml(), { key: KEY, number: "41", cancelled: false });
    expect(note).toMatchObject({
      number: "41", accessKey: KEY, dpsSeries: "49002", dpsNumber: "120", competence: "2026-11-05", status: "authorized",
      recipientDocument: "52998224725", recipientName: "Tomador Sintético", serviceCode: "090102", serviceCents: 100000, baseCents: 100000,
      issRate: "5.00", issCents: 5000, issWithholding: "1", netCents: 100000, problem: null,
    });
    expect(() => nfseReportNote(nfseXml(), { key: "9".repeat(50), number: "41", cancelled: false })).toThrow("ACCOUNTING_XML_MISMATCH");
    expect(() => nfseReportNote("<!DOCTYPE x><NFSe/>", { key: KEY, number: "41", cancelled: false })).toThrow("ACCOUNTING_XML_INVALID");
  });

  it("o mês sai da emissão ou da competência, conforme o pedido", () => {
    const late = nfseReportNote(nfseXml({ dhEmi: "2026-12-02T09:00:00-03:00", dCompet: "2026-11-30" }), { key: KEY, number: "41", cancelled: false });
    expect(nfseInMonth(late, "2026-11", "emissao")).toBe(false);
    expect(nfseInMonth(late, "2026-12", "emissao")).toBe(true);
    expect(nfseInMonth(late, "2026-11", "competencia")).toBe(true);
  });

  it("planilha: canceladas fora dos totais, ISS retido somado à parte e conferência com o portal", () => {
    const authorized = nfseReportNote(nfseXml({ ret: "2" }), { key: KEY, number: "41", cancelled: false });
    const cancelled = { ...nfseReportNote(nfseXml({ number: "42" }), { key: KEY, number: "42", cancelled: true, cancelledAt: "2026-11-06T12:00:00Z" }) };
    expect(nfseTotals([authorized, cancelled])).toMatchObject({ authorized: 1, cancelled: 1, serviceCents: 100000, issCents: 5000, withheldIssCents: 5000 });
    const sheets = nfseWorkbook([authorized, cancelled], [{ accessKey: KEY, generatedAt: "2026-11-05T13:00:05Z", inReport: true },
      { accessKey: "5".repeat(50), generatedAt: "2026-11-07T13:00:05Z", inReport: false }],
    { month: "2026-11", generatedAt: "2026-12-03T15:00:00Z", environmentLabel: null, basis: "emissao" });
    expect(sheets.map(sheet => sheet.sheet)).toEqual(["Resumo", "Notas", "Portal nacional"]);
    const notes = values(sheets[1].data);
    expect(notes[1]).toEqual(expect.arrayContaining(["41", "529.982.247-25", "05/11/2026", "5,00", "Retido pelo tomador", "Sim"]));
    expect(notes[2]).toEqual(expect.arrayContaining(["42", "Cancelada", "Não"]));
    expect(values(sheets[2].data)[2]).toContain("Não (conferir)");
    expect(values(sheets[0].data).flat().join(" | ")).toContain("Delas, fora desta lista | 1");
  });

  it("data do cancelamento vem do XML do evento", () => {
    expect(nfseCancellationDate(`<evento xmlns="${NS}"><infEvento><dhProc>2026-11-06T09:00:00-03:00</dhProc></infEvento></evento>`)).toBe("2026-11-06T09:00:00-03:00");
    expect(nfseCancellationDate("<nada/>")).toBeNull();
    expect(nfseCancellationDate(null)).toBeNull();
  });
});

describe("arquivo Excel", () => {
  it("as abas montadas viram uma planilha válida, com os textos e os valores", async () => {
    const { unzipSync, strFromU8 } = await import("fflate");
    const { default: writeXlsxFile } = await import("write-excel-file/node");
    const { xml, accessKey } = nfeProc({ items: [waterItem, { ...drinkItem, otherCents: 867 }], payments: [{ tPag: "17", amountCents: 10537 }] });
    const sheets = nfceWorkbook([nfceReportNote(xml, facts(accessKey))], [], { month: "2026-11", generatedAt: "2026-12-03T15:00:00Z", environmentLabel: null });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const buffer = await writeXlsxFile(sheets as any).toBuffer();
    const files = unzipSync(new Uint8Array(buffer));
    const workbookXml = strFromU8(files["xl/workbook.xml"]);
    for (const name of ["Resumo", "Notas", "Itens"]) expect(workbookXml).toContain(`name="${name}"`);
    const strings = strFromU8(files["xl/sharedStrings.xml"] ?? new Uint8Array());
    expect(strings).toContain(accessKey);
    expect(strings).toContain("Taxa de serviço 10% bar (R$)");
    expect(strFromU8(files["xl/worksheets/sheet2.xml"])).toContain("<v>8.67</v>");
  });
});
