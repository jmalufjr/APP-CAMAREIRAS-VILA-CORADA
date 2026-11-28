import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { accountHintMatches, parseBankStatement } from "./bank-statement-import";

const syntheticOfx = (amount = "125.40") => strToU8(`OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260923120000<TRNAMT>${amount}<FITID>QA-FIT-1<NAME>Depósito sintético<CHECKNUM>000123</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260924<TRNAMT>-8.50<FITID>QA-FIT-2<NAME>Tarifa sintética<CHECKNUM>000124</STMTTRN>
</BANKTRANLIST><BANKACCTFROM><BANKID>1<BRANCHID>001234-5<ACCTID>00009876</BANKACCTFROM></OFX>`);
const syntheticXlsx = (formula = false) => zipSync({
  "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="0"/><sheets><sheet name="Extrato" r:id="rId1"/></sheets></workbook>'),
  "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Data</t></is></c><c r="B1" t="inlineStr"><is><t>Lançamento</t></is></c>
      <c r="D1" t="inlineStr"><is><t>N° documento</t></is></c><c r="E1" t="inlineStr"><is><t>Valor</t></is></c>
      <c r="F1" t="inlineStr"><is><t>Tipo Lançamento</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>23/09/2026</t></is></c><c r="B2" t="inlineStr"><is><t>Depósito sintético</t></is></c>
      <c r="D2" t="inlineStr"><is><t>123</t></is></c><c r="E2" t="inlineStr"><is><t>125,40</t></is>${formula ? "<f>1+1</f>" : ""}</c>
      <c r="F2" t="inlineStr"><is><t>Entrada</t></is></c></row>
    <row r="3"><c r="A3" t="inlineStr"><is><t>24/09/2026</t></is></c><c r="B3" t="inlineStr"><is><t>Tarifa sintética</t></is></c>
      <c r="D3" t="inlineStr"><is><t>124</t></is></c><c r="E3" t="inlineStr"><is><t>-8,50</t></is></c>
      <c r="F3" t="inlineStr"><is><t>Saída</t></is></c></row>
    <row r="4"><c r="B4" t="inlineStr"><is><t>S A L D O</t></is></c><c r="E4" t="inlineStr"><is><t>116,90</t></is></c></row>
  </sheetData></worksheet>`),
});

describe("bank statement parsing", () => {
  it("reads credits and debits in cents and deduplicates the same OFX/Excel movement key", () => {
    const ofx = parseBankStatement(syntheticOfx(), "extrato.ofx");
    const excel = parseBankStatement(syntheticXlsx(), "extrato.excel");
    expect(ofx.entries.map(entry => entry.amountCents)).toEqual([12540, -850]);
    expect(excel.entries.map(entry => entry.amountCents)).toEqual([12540, -850]);
    expect(excel.entries.map(entry => entry.sourceKey)).toEqual(ofx.entries.map(entry => entry.sourceKey));
    expect(excel.entries).toHaveLength(2);
    expect(ofx.periodFrom).toBe("2026-09-23");
    expect(ofx.periodTo).toBe("2026-09-24");
  });
  it("rejects malformed amounts, mismatched signatures and spreadsheet formulas", () => {
    expect(() => parseBankStatement(syntheticOfx("1e6"), "extrato.ofx")).toThrow("STATEMENT_AMOUNT_INVALID");
    expect(() => parseBankStatement(syntheticOfx(), "extrato.xlsx")).toThrow("STATEMENT_FORMAT_INVALID");
    expect(() => parseBankStatement(syntheticXlsx(true), "extrato.xlsx")).toThrow("STATEMENT_FORMULA_NOT_ALLOWED");
  });
  it("checks OFX account identifiers against the selected financial account", () => {
    const hint = parseBankStatement(syntheticOfx(), "extrato.ofx").accountHint;
    expect(accountHintMatches(hint, { bankCode: "001", agency: "1234-5", accountNumber: "9876", accountDigit: null })).toBe("verified");
    expect(accountHintMatches(hint, { bankCode: "001", agency: "1234-5", accountNumber: "9999", accountDigit: null })).toBe("mismatch");
    expect(accountHintMatches(null, { bankCode: "001", agency: "1234-5", accountNumber: "9876", accountDigit: null })).toBe("unverified");
  });
});
