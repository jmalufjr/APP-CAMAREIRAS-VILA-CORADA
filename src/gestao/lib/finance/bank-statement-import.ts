import { createHash } from "node:crypto";
import path from "node:path";
import { unzipSync } from "fflate";
import { DOMParser, type Element as XmlElement } from "@xmldom/xmldom";

export type BankStatementEntryInput = {
  sourceKey: string;
  fitidHash: string | null;
  postedOn: string;
  amountCents: number;
  description: string;
  documentNumber: string | null;
  bankType: string | null;
};
export type ParsedBankStatement = {
  format: "ofx" | "xlsx";
  fileHash: string;
  entries: BankStatementEntryInput[];
  periodFrom: string;
  periodTo: string;
  accountHint: { bankCode: string; agency: string; accountNumber: string } | null;
};

const MAX_FILE_BYTES = 5_000_000;
const MAX_ROWS = 5_000;
const MAX_ZIP_ENTRY_BYTES = 10_000_000;
const MAX_ZIP_TOTAL_BYTES = 20_000_000;
const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const text = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const normalized = (value: string) => text(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const documentKey = (value: string) => {
  const cleaned = text(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^\d+$/.test(cleaned) ? cleaned.replace(/^0+(?=\d)/, "") : cleaned;
};
const validDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    throw new Error("STATEMENT_DATE_INVALID");
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
};
function parseDate(raw: string, excel1904 = false) {
  const value = raw.trim();
  if (/^\d{8}(?:\d{6})?(?:\[.*\])?$/.test(value)) return validDate(Number(value.slice(0, 4)), Number(value.slice(4, 6)), Number(value.slice(6, 8)));
  const br = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return validDate(Number(br[3]), Number(br[2]), Number(br[1]));
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  if (/^\d{1,6}(?:\.0+)?$/.test(value)) {
    const serial = Number(value);
    if (serial < 1 || serial > 100_000) throw new Error("STATEMENT_DATE_INVALID");
    const date = new Date(Date.UTC(excel1904 ? 1904 : 1899, excel1904 ? 0 : 11, excel1904 ? 1 : 30) + serial * 86_400_000);
    return validDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  throw new Error("STATEMENT_DATE_INVALID");
}
function parseAmount(raw: string, format: "ofx" | "xlsx", numericCell = false) {
  let value = raw.trim().replace(/^R\$\s*/, "").replace(/\s/g, "");
  if (format === "xlsx" && !numericCell && value.includes(",")) value = value.replace(/\./g, "").replace(",", ".");
  if (!/^[+-]?\d{1,12}(?:\.\d{1,2})?$/.test(value)) throw new Error("STATEMENT_AMOUNT_INVALID");
  const sign = value.startsWith("-") ? -1 : 1;
  const [whole, fraction = ""] = value.replace(/^[+-]/, "").split(".");
  const cents = sign * (Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
  if (!Number.isSafeInteger(cents) || cents === 0) throw new Error("STATEMENT_AMOUNT_INVALID");
  return cents;
}
function sourceKey(entry: Pick<BankStatementEntryInput, "postedOn" | "amountCents" | "description" | "documentNumber">,
  fitid: string | null, occurrence: number) {
  const doc = documentKey(entry.documentNumber ?? "");
  if (doc) return sha256(`document|${entry.postedOn}|${entry.amountCents}|${doc}`);
  if (fitid) return sha256(`fitid|${fitid}`);
  return sha256(`excel|${entry.postedOn}|${entry.amountCents}|${normalized(entry.description)}|${occurrence}`);
}
function complete(format: ParsedBankStatement["format"], bytes: Uint8Array, entries: BankStatementEntryInput[],
  accountHint: ParsedBankStatement["accountHint"]): ParsedBankStatement {
  if (!entries.length || entries.length > MAX_ROWS) throw new Error("STATEMENT_ROWS_INVALID");
  const keys = new Set(entries.map(entry => entry.sourceKey));
  if (keys.size !== entries.length) throw new Error("STATEMENT_DUPLICATE_ROWS");
  const dates = entries.map(entry => entry.postedOn).sort();
  return { format, fileHash: sha256(bytes), entries, periodFrom: dates[0], periodTo: dates[dates.length - 1], accountHint };
}
const ofxField = (block: string, name: string) => text(block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"))?.[1] ?? "");
const decodeEntities = (value: string) => value.replace(/&(amp|lt|gt|quot|apos|#\d+);/gi, token => {
  const known: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
  if (known[token.toLowerCase()]) return known[token.toLowerCase()];
  const codepoint = Number(token.slice(2, -1));
  if (!Number.isInteger(codepoint) || codepoint < 0 || codepoint > 0x10ffff) throw new Error("STATEMENT_FORMAT_INVALID");
  return String.fromCodePoint(codepoint);
});
function parseOfx(bytes: Uint8Array): ParsedBankStatement {
  const header = new TextDecoder("ascii").decode(bytes.subarray(0, Math.min(bytes.length, 500)));
  const encoding = /ENCODING\s*:\s*UTF-?8/i.test(header) || /CHARSET\s*:\s*UTF-?8/i.test(header) ? "utf-8" : "windows-1252";
  const content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (!/<OFX[>\s]/i.test(content) || !/<BANKTRANLIST>/i.test(content)) throw new Error("STATEMENT_FORMAT_INVALID");
  const blocks = [...content.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)].map(match => match[1]);
  if (!blocks.length || blocks.length > MAX_ROWS || (content.match(/<STMTTRN>/gi) ?? []).length !== blocks.length)
    throw new Error("STATEMENT_ROWS_INVALID");
  const fitids = new Set<string>();
  const entries = blocks.map(block => {
    const fitid = ofxField(block, "FITID");
    if (!fitid || fitid.length > 255 || fitids.has(fitid)) throw new Error("STATEMENT_FITID_INVALID");
    fitids.add(fitid);
    const postedOn = parseDate(ofxField(block, "DTPOSTED"));
    const amountCents = parseAmount(ofxField(block, "TRNAMT"), "ofx");
    const description = text(decodeEntities([ofxField(block, "NAME"), ofxField(block, "MEMO")]
      .filter((value, index, all) => value && all.indexOf(value) === index).join(" · "))).slice(0, 300);
    const documentNumber = text(ofxField(block, "CHECKNUM")).slice(0, 80) || null;
    const bankType = text(ofxField(block, "TRNTYPE")).slice(0, 80) || null;
    if (!description) throw new Error("STATEMENT_DESCRIPTION_INVALID");
    const entry = { postedOn, amountCents, description, documentNumber, bankType, fitidHash: sha256(fitid), sourceKey: "" };
    entry.sourceKey = sourceKey(entry, fitid, 1);
    return entry;
  });
  const accountBlock = content.match(/<BANKACCTFROM>([\s\S]*?)<\/BANKACCTFROM>/i)?.[1];
  const accountHint = accountBlock ? { bankCode: ofxField(accountBlock, "BANKID"), agency: ofxField(accountBlock, "BRANCHID"),
    accountNumber: ofxField(accountBlock, "ACCTID") } : null;
  return complete("ofx", bytes, entries, accountHint);
}
function xml(bytes: Uint8Array | undefined) {
  if (!bytes) throw new Error("STATEMENT_FORMAT_INVALID");
  const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(content)) throw new Error("STATEMENT_FORMAT_INVALID");
  return new DOMParser().parseFromString(content, "application/xml");
}
function parseXlsx(bytes: Uint8Array): ParsedBankStatement {
  let totalSize = 0, fileCount = 0, forbidden = false;
  const parts = unzipSync(bytes, { filter: file => {
    fileCount++;
    if (fileCount > 200 || file.originalSize > MAX_ZIP_ENTRY_BYTES) throw new Error("STATEMENT_FILE_TOO_LARGE");
    if (/vbaProject|externalLinks|embeddings/i.test(file.name)) forbidden = true;
    const keep = file.name === "xl/workbook.xml" || file.name === "xl/_rels/workbook.xml.rels"
      || file.name === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(file.name);
    if (keep) { totalSize += file.originalSize; if (totalSize > MAX_ZIP_TOTAL_BYTES) throw new Error("STATEMENT_FILE_TOO_LARGE"); }
    return keep;
  } });
  if (forbidden) throw new Error("STATEMENT_FORMAT_INVALID");
  const workbook = xml(parts["xl/workbook.xml"]);
  const firstSheet = workbook.getElementsByTagName("sheet")[0];
  const relationId = firstSheet?.getAttribute("r:id");
  const relationships = xml(parts["xl/_rels/workbook.xml.rels"]);
  const relation = Array.from(relationships.getElementsByTagName("Relationship"))
    .find(item => item.getAttribute("Id") === relationId);
  const target = relation?.getAttribute("Target") ?? "";
  const sheetPath = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join("xl", target));
  if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(sheetPath)) throw new Error("STATEMENT_FORMAT_INVALID");
  const sheet = xml(parts[sheetPath]);
  if (sheet.getElementsByTagName("f").length) throw new Error("STATEMENT_FORMULA_NOT_ALLOWED");
  const shared = parts["xl/sharedStrings.xml"]
    ? Array.from(xml(parts["xl/sharedStrings.xml"]).getElementsByTagName("si")).map(item => item.textContent ?? "") : [];
  if (shared.length > 100_000) throw new Error("STATEMENT_FILE_TOO_LARGE");
  const rows = Array.from(sheet.getElementsByTagName("row"));
  if (rows.length > MAX_ROWS + 150) throw new Error("STATEMENT_ROWS_INVALID");
  const cell = (row: XmlElement, column: string) => {
    const item = Array.from(row.getElementsByTagName("c")).find(value => value.getAttribute("r")?.replace(/\d/g, "") === column);
    if (!item) return { value: "", numeric: false };
    if (item.getElementsByTagName("f").length) throw new Error("STATEMENT_FORMULA_NOT_ALLOWED");
    const raw = item.getElementsByTagName("v")[0]?.textContent ?? "";
    const type = item.getAttribute("t");
    if (type === "s") {
      const index = Number(raw);
      if (!Number.isInteger(index) || index < 0 || index >= shared.length) throw new Error("STATEMENT_FORMAT_INVALID");
      return { value: shared[index], numeric: false };
    }
    if (type === "inlineStr") return { value: item.getElementsByTagName("is")[0]?.textContent ?? "", numeric: false };
    return { value: raw, numeric: type === null || type === "n" };
  };
  const column = (reference: string) => reference.replace(/\d/g, "");
  let headerIndex = -1;
  const headers = new Map<string, string>();
  for (let index = 0; index < Math.min(rows.length, 10); index++) {
    const current = new Map<string, string>();
    for (const item of Array.from(rows[index].getElementsByTagName("c"))) {
      const col = column(item.getAttribute("r") ?? "");
      if (col) current.set(normalized(cell(rows[index], col).value), col);
    }
    if (current.has("data") && current.has("valor") && (current.has("lancamento") || current.has("historico"))) {
      headerIndex = index;
      for (const [label, col] of current) headers.set(label, col);
      break;
    }
  }
  if (headerIndex < 0) throw new Error("STATEMENT_COLUMNS_INVALID");
  const col = (...labels: string[]) => labels.map(label => headers.get(label)).find(Boolean) ?? "";
  const dateCol = col("data"), amountCol = col("valor"), primaryCol = col("lancamento", "historico");
  const detailCol = col("detalhes", "descricao"), documentCol = col("n documento", "numero documento", "documento");
  const typeCol = col("tipo lancamento", "tipo");
  const excel1904 = workbook.documentElement?.getAttribute("date1904") === "1"
    || workbook.getElementsByTagName("workbookPr")[0]?.getAttribute("date1904") === "1";
  const entries: BankStatementEntryInput[] = [];
  const occurrences = new Map<string, number>();
  for (const row of rows.slice(headerIndex + 1)) {
    const kind = normalized(typeCol ? cell(row, typeCol).value : "");
    const primary = text(cell(row, primaryCol).value);
    const amount = cell(row, amountCol);
    if (!kind && !primary && !amount.value.trim()) continue;
    const label = normalized(primary);
    if (!kind && (label === "saldo" || label.startsWith("saldo ") || label.replace(/\s/g, "") === "saldo")) continue;
    if (typeCol && !kind) throw new Error("STATEMENT_ROW_INVALID");
    if (kind && kind !== "entrada" && kind !== "saida") throw new Error("STATEMENT_ROW_INVALID");
    const amountCents = parseAmount(amount.value, "xlsx", amount.numeric);
    if ((kind === "entrada" && amountCents < 0) || (kind === "saida" && amountCents > 0))
      throw new Error("STATEMENT_AMOUNT_SIGN_INVALID");
    const postedOn = parseDate(cell(row, dateCol).value, excel1904);
    const description = text([primary, detailCol ? cell(row, detailCol).value : ""].filter(Boolean).join(" · ")).slice(0, 300);
    if (!description) throw new Error("STATEMENT_DESCRIPTION_INVALID");
    const documentNumber = text(documentCol ? cell(row, documentCol).value : "").slice(0, 80) || null;
    const bankType = kind === "entrada" ? "CREDIT" : kind === "saida" ? "DEBIT" : null;
    const entry = { postedOn, amountCents, description, documentNumber, bankType, fitidHash: null, sourceKey: "" };
    const base = `${postedOn}|${amountCents}|${normalized(description)}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    entry.sourceKey = sourceKey(entry, null, occurrence);
    entries.push(entry);
  }
  return complete("xlsx", bytes, entries, null);
}

/** Read and normalize a bank statement; never retain or return the raw file. */
export function parseBankStatement(bytes: Uint8Array, fileName: string): ParsedBankStatement {
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw new Error("STATEMENT_FILE_TOO_LARGE");
  const extension = fileName.toLowerCase().match(/\.[a-z]+$/)?.[0];
  if (extension === ".ofx" && new TextDecoder("ascii").decode(bytes.subarray(0, 40)).includes("OFXHEADER")) return parseOfx(bytes);
  if ([".xlsx", ".excel"].includes(extension ?? "") && bytes[0] === 0x50 && bytes[1] === 0x4b) return parseXlsx(bytes);
  throw new Error("STATEMENT_FORMAT_INVALID");
}

export function accountHintMatches(hint: ParsedBankStatement["accountHint"], account: {
  bankCode: string | null; agency: string | null; accountNumber: string | null; accountDigit: string | null;
}) {
  if (!hint) return "unverified" as const;
  const digits = (value: string | null) => (value ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const accountNumber = digits(account.accountNumber);
  const bankNumber = digits(hint.accountNumber);
  const withDigit = digits(`${account.accountNumber ?? ""}${account.accountDigit ?? ""}`);
  return digits(hint.bankCode) === digits(account.bankCode) && digits(hint.agency) === digits(account.agency)
    && (bankNumber === accountNumber || bankNumber === withDigit) ? "verified" as const : "mismatch" as const;
}
