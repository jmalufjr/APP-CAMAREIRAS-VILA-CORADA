/**
 * Relatório mensal para a contabilidade: notas de consumo (NFC-e, modelo 65) e notas de hospedagem (NFS-e nacional).
 *
 * Tudo aqui é puro (sem banco, sem rede, sem chave): lê o XML autorizado de cada nota e monta as linhas e as abas da
 * planilha. Quem busca as notas e grava o arquivo é ./accounting-export.server.ts. Os valores saem SEMPRE do XML
 * guardado, nunca da reserva nem da conta: é o que a SEFAZ e o portal nacional têm, e é o que a contabilidade importa.
 */
import { DOMParser, type Element } from "@xmldom/xmldom";
import { parseDanfeNfce } from "../nfce/danfe-data";
import { at, childElements, descendants, parseXml, textAt } from "../nfce/dom";
import { decimalToCents } from "../nfce/text";

export type AccountingKind = "consumo" | "hospedagem";
/** Mês das notas de hospedagem: pela data de emissão (como o portal nacional lista) ou pela competência (ISS). */
export type NfseBasis = "emissao" | "competencia";

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A pousada fica em UTC-03:00 o ano todo (sem horário de verão): é o mesmo corte usado no resto da área fiscal. */
const OFFSET_MS = 3 * 60 * 60 * 1000;

export function isAccountingMonth(value: string | null | undefined): value is string {
  return !!value && MONTH.test(value);
}

/** Início do mês e início do mês seguinte, no horário da pousada (fim exclusivo). */
export function accountingMonthRange(month: string): { from: string; to: string; firstDay: string; lastDay: string } {
  if (!isAccountingMonth(month)) throw new Error("ACCOUNTING_MONTH_INVALID");
  const [year, index] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, index, 1));
  const nextMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01T00:00:00-03:00`, to: `${nextMonth}-01T00:00:00-03:00`, firstDay: `${month}-01`, lastDay: `${month}-${String(last).padStart(2, "0")}` };
}

/** Dia (AAAA-MM-DD) de um instante no horário da pousada; null se o texto não é uma data. */
export function localDay(value: string | null | undefined): string | null {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time - OFFSET_MS).toISOString().slice(0, 10) : null;
}

/** Mês anterior ao de `now` (horário da pousada): é o mês que se fecha com a contabilidade. */
export function previousAccountingMonth(now: Date = new Date()): string {
  const day = localDay(now.toISOString())!;
  const [year, month] = day.split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Instante ISO deslocado em dias (para as janelas de busca). */
export function shiftDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * DAY_MS).toISOString();
}

/** "2026-11" → "Novembro de 2026". */
export function accountingMonthLabel(month: string): string {
  if (!isAccountingMonth(month)) return month;
  const [year, index] = month.split("-").map(Number);
  const label = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, index - 1, 1)));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// ---------------------------------------------------------------------------------------------------------------
// Formatação das células
// ---------------------------------------------------------------------------------------------------------------

/** "DD/MM/AAAA HH:MM" no horário da pousada. */
export function localDateTime(value: string | null | undefined): string {
  const time = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) return "";
  const iso = new Date(time - OFFSET_MS).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
}

/** "AAAA-MM-DD" → "DD/MM/AAAA". */
export function calendarDate(value: string | null | undefined): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : "";
}

export function formatTaxId(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 11) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  if (digits.length === 14) return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  return digits;
}

const cents = (value: string): number => decimalToCents(value) ?? 0;

// ---------------------------------------------------------------------------------------------------------------
// NFC-e (consumo)
// ---------------------------------------------------------------------------------------------------------------

export type NfceReportItem = {
  lineNumber: number;
  code: string;
  description: string;
  ncm: string;
  cest: string;
  cfop: string;
  csosn: string;
  pisCst: string;
  cofinsCst: string;
  quantity: number;
  unit: string;
  unitPriceCents: number;
  productCents: number;
  /** Parte da taxa de serviço de 10% do bar que caiu neste item (vOutro do item). */
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
};

export type NfceReportNote = {
  number: number;
  series: number;
  accessKey: string;
  issuedAt: string;
  status: "authorized" | "cancelled";
  cancelledAt: string | null;
  authorizationProtocol: string;
  cancellationProtocol: string;
  consumerDocument: string;
  consumerName: string;
  reservation: string;
  productsCents: number;
  /** Taxa de serviço de 10% do bar (vOutro da nota). É tributada junto com os produtos. */
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  payments: string;
  items: NfceReportItem[];
  /** Nota que não pôde ser lida: entra na lista para ninguém achar que ela não existe. */
  problem: string | null;
  /** XML não lido: valores incompletos, por isso fica fora dos totais (com o valor mostrado à parte). */
  unread?: boolean;
};

/** O que o banco sabe da nota, sem abrir o conteúdo. Serve para a linha quando o XML não pode ser lido. */
export type NfceReportRowFacts = {
  number: number;
  series: number;
  accessKey: string | null;
  status: "issued" | "cancelled";
  issuedAt: string | null;
  cancelledAt: string | null;
  protocol: string | null;
  cancellationProtocol: string | null;
  reservation: string | null;
  amountCents: number;
  serviceFeeCents: number;
};

function firstChildElement(parent: Element | null): Element | null {
  if (!parent) return null;
  return (Array.from(parent.childNodes).find(node => node.nodeType === 1) as Element | undefined) ?? null;
}

function directText(parent: Element | null, name: string): string {
  if (!parent) return "";
  const found = Array.from(parent.childNodes).find(node => node.nodeType === 1 && (node as Element).localName === name) as Element | undefined;
  return found?.textContent?.trim() ?? "";
}

/** Itens da nota com os campos de imposto, tirados do XML (o DANFE não precisa deles; a contabilidade precisa). */
function nfceItemsFromXml(xml: string): Map<number, Omit<NfceReportItem, "code" | "description" | "quantity" | "unit" | "unitPriceCents" | "lineNumber">> {
  const document = parseXml(xml);
  const result = new Map<number, Omit<NfceReportItem, "code" | "description" | "quantity" | "unit" | "unitPriceCents" | "lineNumber">>();
  if (!document) return result;
  for (const det of descendants(document, "det")) {
    const line = Number(det.getAttribute("nItem"));
    const prod = at(det, "prod");
    const imposto = at(det, "imposto");
    const icms = firstChildElement(imposto ? childElements(imposto, "ICMS")[0] ?? null : null);
    const pis = firstChildElement(imposto ? childElements(imposto, "PIS")[0] ?? null : null);
    const cofins = firstChildElement(imposto ? childElements(imposto, "COFINS")[0] ?? null : null);
    const productCents = cents(textAt(prod, "vProd"));
    const serviceFeeCents = cents(textAt(prod, "vOutro"));
    const discountCents = cents(textAt(prod, "vDesc"));
    result.set(line, {
      ncm: textAt(prod, "NCM"), cest: textAt(prod, "CEST"), cfop: textAt(prod, "CFOP"),
      csosn: directText(icms, "CSOSN") || directText(icms, "CST"), pisCst: directText(pis, "CST"), cofinsCst: directText(cofins, "CST"),
      productCents, serviceFeeCents, discountCents, totalCents: productCents + serviceFeeCents - discountCents,
    });
  }
  return result;
}

/**
 * Linha do relatório a partir do nfeProc guardado. `facts` vem do banco: situação (cancelada ou não), data e
 * protocolo do cancelamento e a reserva, que não estão no XML da nota.
 */
export function nfceReportNote(nfeProcXml: string, facts: NfceReportRowFacts, consumerName = ""): NfceReportNote {
  const data = parseDanfeNfce(nfeProcXml);
  if (facts.accessKey && data.accessKey !== facts.accessKey) throw new Error("ACCOUNTING_XML_MISMATCH");
  const taxes = nfceItemsFromXml(nfeProcXml);
  const items: NfceReportItem[] = data.items.map(item => {
    const tax = taxes.get(item.lineNumber);
    const productCents = tax?.productCents ?? item.totalCents;
    const serviceFeeCents = tax?.serviceFeeCents ?? 0;
    const discountCents = tax?.discountCents ?? 0;
    return {
      lineNumber: item.lineNumber, code: item.code, description: item.description, ncm: tax?.ncm ?? "", cest: tax?.cest ?? "",
      cfop: tax?.cfop ?? "", csosn: tax?.csosn ?? "", pisCst: tax?.pisCst ?? "", cofinsCst: tax?.cofinsCst ?? "",
      quantity: item.quantity, unit: item.unit, unitPriceCents: item.unitPriceCents, productCents, serviceFeeCents, discountCents,
      totalCents: productCents + serviceFeeCents - discountCents,
    };
  });
  return {
    number: data.number, series: data.series, accessKey: data.accessKey, issuedAt: data.issuedAt,
    status: facts.status === "cancelled" ? "cancelled" : "authorized", cancelledAt: facts.cancelledAt,
    authorizationProtocol: data.protocol ?? facts.protocol ?? "", cancellationProtocol: facts.cancellationProtocol ?? "",
    consumerDocument: data.consumerCnpj ?? data.consumerCpf ?? "", consumerName: data.consumerName ?? consumerName ?? "",
    reservation: facts.reservation ?? "", productsCents: data.productsCents, serviceFeeCents: data.otherCents,
    discountCents: data.discountCents, totalCents: data.totalCents,
    payments: data.payments.map(payment => payment.label).filter((label, index, all) => all.indexOf(label) === index).join(", "),
    items, problem: null,
  };
}

/** Linha de uma nota cujo XML não pôde ser lido: valores do banco, marcada como problema. */
export function nfceProblemNote(facts: NfceReportRowFacts, problem: string): NfceReportNote {
  return {
    number: facts.number, series: facts.series, accessKey: facts.accessKey ?? "", issuedAt: facts.issuedAt ?? "",
    status: facts.status === "cancelled" ? "cancelled" : "authorized", cancelledAt: facts.cancelledAt,
    authorizationProtocol: facts.protocol ?? "", cancellationProtocol: facts.cancellationProtocol ?? "", consumerDocument: "", consumerName: "",
    reservation: facts.reservation ?? "", productsCents: facts.amountCents - facts.serviceFeeCents, serviceFeeCents: facts.serviceFeeCents,
    discountCents: 0, totalCents: facts.amountCents, payments: "", items: [], problem, unread: true,
  };
}

export type NumberGap = { number: number; reason: string };

/**
 * Números da série que ficaram sem nota autorizada entre o primeiro e o último número do mês.
 * `attempts` = situação de outras tentativas com o mesmo número (recusada, em envio...); `retired` = números
 * descartados de propósito. A contabilidade precisa saber de cada buraco para conferir a sequência.
 */
export function nfceNumberGaps(numbers: readonly number[], attempts: ReadonlyMap<number, string>, retired: ReadonlySet<number>): NumberGap[] {
  if (!numbers.length) return [];
  const used = new Set(numbers);
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  const gaps: NumberGap[] = [];
  for (let number = first; number <= last && gaps.length < 5000; number += 1) {
    if (used.has(number)) continue;
    const attempt = attempts.get(number);
    gaps.push({
      number,
      reason: retired.has(number) ? "Número descartado (não usado)"
        : attempt === "rejected" ? "Recusada pela SEFAZ (sem valor fiscal)"
          : attempt === "submitting" || attempt === "unknown" ? "Envio sem resposta da SEFAZ (conferir)"
            : attempt === "issued" || attempt === "cancelled" ? "Nota autorizada em outro mês"
              : "Sem nota no sistema (conferir)",
    });
  }
  return gaps;
}

// ---------------------------------------------------------------------------------------------------------------
// NFS-e (hospedagem)
// ---------------------------------------------------------------------------------------------------------------

const NFSE_NS = "http://www.sped.fazenda.gov.br/nfse";

export type NfseReportNote = {
  number: string;
  accessKey: string;
  dpsSeries: string;
  dpsNumber: string;
  issuedAt: string;
  processedAt: string;
  competence: string;
  status: "authorized" | "cancelled";
  cancelledAt: string | null;
  recipientDocument: string;
  recipientName: string;
  serviceCode: string;
  description: string;
  serviceCents: number;
  unconditionalDiscountCents: number;
  conditionalDiscountCents: number;
  baseCents: number;
  /** Alíquota do ISS como veio na nota ("5.00"), sem conta. */
  issRate: string;
  issCents: number;
  /** 1 = não retido; 2 = retido pelo tomador; 3 = retido pelo intermediário. */
  issWithholding: string;
  federalWithheldCents: number;
  netCents: number;
  problem: string | null;
  /** XML não lido: valores incompletos, por isso fica fora dos totais (com o valor mostrado à parte). */
  unread?: boolean;
};

function nfseAt(parent: Element | null, path: string): Element | null {
  let current = parent;
  for (const name of path.split("/")) {
    if (!current) return null;
    const matches = Array.from(current.childNodes).filter(node => node.nodeType === 1).map(node => node as Element)
      .filter(node => node.namespaceURI === NFSE_NS && node.localName === name);
    current = matches.length === 1 ? matches[0] : null;
  }
  return current;
}

function nfseDocument(xml: string): Element | null {
  if (typeof xml !== "string" || !xml.trim() || xml.length > 4_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  try {
    return new DOMParser({ onError: () => { throw new Error("XML_INVALID"); } }).parseFromString(xml.replace(/^﻿/, ""), "text/xml").documentElement ?? null;
  } catch {
    return null;
  }
}

/** Linha do relatório a partir do XML autorizado da NFS-e (o que o portal nacional devolveu). */
export function nfseReportNote(xml: string, facts: { key: string; number: string; cancelled: boolean; cancelledAt?: string | null }): NfseReportNote {
  const root = nfseDocument(xml);
  if (!root || root.namespaceURI !== NFSE_NS || root.localName !== "NFSe") throw new Error("ACCOUNTING_XML_INVALID");
  const info = nfseAt(root, "infNFSe");
  const dps = nfseAt(info, "DPS/infDPS");
  if (!info || !dps) throw new Error("ACCOUNTING_XML_INVALID");
  const value = (path: string) => nfseAt(info, path)?.textContent?.trim() ?? "";
  const input = (path: string) => nfseAt(dps, path)?.textContent?.trim() ?? "";
  if (info.getAttribute("Id") !== `NFS${facts.key}` || value("nNFSe") !== facts.number) throw new Error("ACCOUNTING_XML_MISMATCH");
  const recipient = nfseAt(dps, "toma");
  const document = (path: string) => nfseAt(recipient, path)?.textContent?.trim() ?? "";
  const serviceCents = cents(input("valores/vServPrest/vServ"));
  return {
    number: facts.number, accessKey: facts.key, dpsSeries: input("serie"), dpsNumber: input("nDPS"),
    issuedAt: input("dhEmi"), processedAt: value("dhProc"), competence: input("dCompet"),
    status: facts.cancelled ? "cancelled" : "authorized", cancelledAt: facts.cancelledAt ?? null,
    recipientDocument: document("CNPJ") || document("CPF") || document("NIF"), recipientName: document("xNome"),
    serviceCode: input("serv/cServ/cTribNac"), description: input("serv/cServ/xDescServ"),
    serviceCents, unconditionalDiscountCents: cents(input("valores/vDescCondIncond/vDescIncond")),
    conditionalDiscountCents: cents(input("valores/vDescCondIncond/vDescCond")),
    baseCents: value("valores/vBC") ? cents(value("valores/vBC")) : serviceCents,
    issRate: value("valores/pAliqAplic") || input("valores/trib/tribMun/pAliq"),
    issCents: cents(value("valores/vISSQN")), issWithholding: input("valores/trib/tribMun/tpRetISSQN"),
    federalWithheldCents: cents(value("valores/vTotalRet")), netCents: cents(value("valores/vLiq")), problem: null,
  };
}

/** Data do evento de cancelamento (dhEvento ou dhProc), quando o XML do evento a traz. */
export function nfseCancellationDate(eventXml: string | null | undefined): string | null {
  const root = eventXml ? nfseDocument(eventXml) : null;
  if (!root) return null;
  for (const name of ["dhProc", "dhEvento"]) {
    const found = Array.from(root.getElementsByTagNameNS(NFSE_NS, name))[0];
    const text = found?.textContent?.trim();
    if (text && Number.isFinite(Date.parse(text))) return text;
  }
  return null;
}

export function nfseProblemNote(facts: { number: string; key?: string; cancelled: boolean; amountCents: number; createdAt: string }, problem: string): NfseReportNote {
  return {
    number: facts.number, accessKey: facts.key ?? "", dpsSeries: "", dpsNumber: "", issuedAt: facts.createdAt, processedAt: "", competence: "",
    status: facts.cancelled ? "cancelled" : "authorized", cancelledAt: null, recipientDocument: "", recipientName: "", serviceCode: "",
    description: "", serviceCents: facts.amountCents, unconditionalDiscountCents: 0, conditionalDiscountCents: 0, baseCents: 0, issRate: "",
    issCents: 0, issWithholding: "", federalWithheldCents: 0, netCents: 0, problem, unread: true,
  };
}

/** A nota pertence ao mês pedido? Emissão = dhEmi; competência = dCompet. Nota sem XML fica pela data do registro. */
export function nfseInMonth(note: NfseReportNote, month: string, basis: NfseBasis): boolean {
  if (basis === "competencia" && note.competence) return note.competence.slice(0, 7) === month;
  return localDay(note.issuedAt)?.slice(0, 7) === month;
}

const ISS_WITHHOLDING: Record<string, string> = { "1": "Não retido", "2": "Retido pelo tomador", "3": "Retido pelo intermediário" };

// ---------------------------------------------------------------------------------------------------------------
// Planilha
// ---------------------------------------------------------------------------------------------------------------

/** Célula no formato do write-excel-file. Valores em reais (número) com duas casas; datas como texto. */
export type SheetCell = { value: string | number; type?: typeof Number | typeof String; format?: string; fontWeight?: "bold"; wrap?: boolean } | null;
export type SheetSpec = { sheet: string; data: SheetCell[][]; columns: { width: number }[]; stickyRowsCount?: number };

const MONEY_FORMAT = "#,##0.00";
const text = (value: string | number | null | undefined): SheetCell => ({ value: value === null || value === undefined ? "" : String(value), type: String });
const bold = (value: string): SheetCell => ({ value, type: String, fontWeight: "bold" });
const money = (valueCents: number): SheetCell => ({ value: Math.round(valueCents) / 100, type: Number, format: MONEY_FORMAT });
const integer = (value: number): SheetCell => ({ value, type: Number, format: "0" });
const decimal = (value: number): SheetCell => ({ value, type: Number, format: "0.####" });
const header = (labels: readonly string[]): SheetCell[] => labels.map(label => bold(label));
const widths = (...values: number[]) => values.map(width => ({ width }));

const STATUS_LABEL = { authorized: "Autorizada", cancelled: "Cancelada" } as const;

export type ReportMeta = { month: string; generatedAt: string; environmentLabel: string | null; emitter?: string };

function titleRows(title: string, meta: ReportMeta, criteria: string): SheetCell[][] {
  const rows: SheetCell[][] = [
    [bold(title)],
    [text(`Mês: ${accountingMonthLabel(meta.month)}`)],
    [text(criteria)],
    [text(`Gerado em ${localDateTime(meta.generatedAt)} (horário de Brasília)`)],
  ];
  if (meta.environmentLabel) rows.push([bold(meta.environmentLabel)]);
  rows.push([]);
  return rows;
}

function sumBy<T>(rows: readonly T[], value: (row: T) => number): number {
  return rows.reduce((total, row) => total + value(row), 0);
}

export function nfceTotals(notes: readonly NfceReportNote[]) {
  const listed = notes.filter(note => note.status === "authorized");
  const authorized = listed.filter(note => !note.unread);
  return {
    authorized: listed.length,
    cancelled: notes.length - listed.length,
    problems: notes.filter(note => note.problem).length,
    unreadCents: sumBy(listed.filter(note => note.unread), note => note.totalCents),
    productsCents: sumBy(authorized, note => note.productsCents),
    serviceFeeCents: sumBy(authorized, note => note.serviceFeeCents),
    discountCents: sumBy(authorized, note => note.discountCents),
    totalCents: sumBy(authorized, note => note.totalCents),
  };
}

const NFCE_NOTE_COLUMNS = [
  "Número", "Série", "Chave de acesso", "Emissão", "Situação", "Cancelada em", "Protocolo de autorização", "Protocolo do cancelamento",
  "CPF/CNPJ do consumidor", "Nome do consumidor", "Reserva", "Valor dos produtos (R$)", "Taxa de serviço 10% bar (R$)",
  "Desconto (R$)", "Valor total da nota (R$)", "Forma de pagamento", "Entra nos totais", "Observação",
] as const;

export function nfceNoteRows(notes: readonly NfceReportNote[]): SheetCell[][] {
  return notes.map(note => [
    integer(note.number), integer(note.series), text(note.accessKey), text(localDateTime(note.issuedAt)), text(STATUS_LABEL[note.status]),
    text(localDateTime(note.cancelledAt)), text(note.authorizationProtocol), text(note.cancellationProtocol),
    text(formatTaxId(note.consumerDocument) || "Não identificado"), text(note.consumerName), text(note.reservation),
    money(note.productsCents), money(note.serviceFeeCents), money(note.discountCents), money(note.totalCents),
    text(note.payments), text(note.status === "authorized" ? "Sim" : "Não"), text(note.problem ?? ""),
  ]);
}

/** Abas da planilha das notas de consumo: Resumo, Notas, Itens e (se houver) Números sem nota. */
export function nfceWorkbook(notes: readonly NfceReportNote[], gaps: readonly NumberGap[], meta: ReportMeta): SheetSpec[] {
  const totals = nfceTotals(notes);
  const authorized = notes.filter(note => note.status === "authorized");
  const numbers = notes.map(note => note.number);
  const byCfop = new Map<string, { products: number; fee: number; discount: number; total: number }>();
  for (const item of authorized.flatMap(note => note.items)) {
    const entry = byCfop.get(item.cfop || "—") ?? { products: 0, fee: 0, discount: 0, total: 0 };
    entry.products += item.productCents; entry.fee += item.serviceFeeCents; entry.discount += item.discountCents; entry.total += item.totalCents;
    byCfop.set(item.cfop || "—", entry);
  }
  const byPayment = new Map<string, { count: number; total: number }>();
  for (const note of authorized) {
    const label = note.payments || "Não informado";
    const entry = byPayment.get(label) ?? { count: 0, total: 0 };
    entry.count += 1; entry.total += note.totalCents;
    byPayment.set(label, entry);
  }
  const summary: SheetCell[][] = [
    ...titleRows("Notas fiscais de consumo (NFC-e, modelo 65) — bar e frigobar", meta,
      "Critério: notas autorizadas pela SEFAZ dentro do mês (data e hora de Brasília). Canceladas aparecem na lista, fora dos totais."),
    [bold("Quantidade"), null],
    [text("Notas autorizadas"), integer(totals.authorized)],
    [text("Notas canceladas"), integer(totals.cancelled)],
    [text("Faixa de numeração"), text(numbers.length ? `${Math.min(...numbers)} a ${Math.max(...numbers)}` : "—")],
    [text("Números sem nota na faixa"), integer(gaps.length)],
    ...(totals.problems ? [[text("Notas que não puderam ser lidas (ver Observação)"), integer(totals.problems)]] : []),
    ...(totals.unreadCents ? [[text("Valor das notas não lidas (fora dos totais abaixo, conferir)"), money(totals.unreadCents)]] : []),
    [],
    [bold("Valores das notas autorizadas"), bold("R$")],
    [text("Valor dos produtos"), money(totals.productsCents)],
    [text("Taxa de serviço 10% do bar (tributada, em \"outras despesas\" — vOutro)"), money(totals.serviceFeeCents)],
    [text("Descontos"), money(totals.discountCents)],
    [bold("Valor total das notas"), money(totals.totalCents)],
    [],
    [bold("Por CFOP"), bold("Produtos (R$)"), bold("Taxa de serviço 10% (R$)"), bold("Descontos (R$)"), bold("Total (R$)")],
    ...[...byCfop.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([cfop, entry]) => [text(cfop), money(entry.products), money(entry.fee), money(entry.discount), money(entry.total)]),
    [],
    [bold("Por forma de pagamento"), bold("Notas"), bold("Total (R$)")],
    ...[...byPayment.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, entry]) => [text(label), integer(entry.count), money(entry.total)]),
  ];
  const noteSheet: SheetCell[][] = [header(NFCE_NOTE_COLUMNS), ...nfceNoteRows(notes)];
  if (notes.length) noteSheet.push([
    bold("Totais (só autorizadas)"), null, null, null, null, null, null, null, null, null, null,
    money(totals.productsCents), money(totals.serviceFeeCents), money(totals.discountCents), money(totals.totalCents), null, null, null,
  ]);
  const itemSheet: SheetCell[][] = [header([
    "Número da nota", "Chave de acesso", "Situação", "Item", "Código", "Descrição", "NCM", "CEST", "CFOP", "CSOSN", "CST PIS", "CST COFINS",
    "Quantidade", "Unidade", "Valor unitário (R$)", "Valor do produto (R$)", "Taxa de serviço 10% (R$)", "Desconto (R$)", "Total do item (R$)",
  ]), ...notes.flatMap(note => note.items.map(item => [
    integer(note.number), text(note.accessKey), text(STATUS_LABEL[note.status]), integer(item.lineNumber), text(item.code), text(item.description),
    text(item.ncm), text(item.cest), text(item.cfop), text(item.csosn), text(item.pisCst), text(item.cofinsCst), decimal(item.quantity), text(item.unit),
    money(item.unitPriceCents), money(item.productCents), money(item.serviceFeeCents), money(item.discountCents), money(item.totalCents),
  ]))];
  const sheets: SheetSpec[] = [
    { sheet: "Resumo", data: summary, columns: widths(62, 18, 24, 16, 16) },
    { sheet: "Notas", data: noteSheet, columns: widths(10, 7, 48, 17, 12, 17, 18, 18, 20, 28, 12, 14, 14, 12, 14, 26, 10, 36), stickyRowsCount: 1 },
    { sheet: "Itens", data: itemSheet, columns: widths(10, 48, 12, 6, 30, 36, 11, 10, 7, 8, 9, 11, 11, 9, 12, 12, 14, 11, 12), stickyRowsCount: 1 },
  ];
  if (gaps.length) sheets.push({
    sheet: "Números sem nota",
    data: [header(["Número", "Situação no sistema"]), ...gaps.map(gap => [integer(gap.number), text(gap.reason)])],
    columns: widths(10, 48), stickyRowsCount: 1,
  });
  return sheets;
}

export function nfseTotals(notes: readonly NfseReportNote[]) {
  const listed = notes.filter(note => note.status === "authorized");
  const authorized = listed.filter(note => !note.unread);
  return {
    authorized: listed.length,
    cancelled: notes.length - listed.length,
    problems: notes.filter(note => note.problem).length,
    unreadCents: sumBy(listed.filter(note => note.unread), note => note.serviceCents),
    serviceCents: sumBy(authorized, note => note.serviceCents),
    discountCents: sumBy(authorized, note => note.unconditionalDiscountCents + note.conditionalDiscountCents),
    baseCents: sumBy(authorized, note => note.baseCents),
    issCents: sumBy(authorized, note => note.issCents),
    withheldIssCents: sumBy(authorized.filter(note => note.issWithholding === "2" || note.issWithholding === "3"), note => note.issCents),
    federalWithheldCents: sumBy(authorized, note => note.federalWithheldCents),
    netCents: sumBy(authorized, note => note.netCents),
  };
}

const NFSE_NOTE_COLUMNS = [
  "Número da NFS-e", "Chave de acesso", "Série da DPS", "Número da DPS", "Emissão", "Processamento no portal", "Competência", "Situação",
  "Cancelada em", "CPF/CNPJ do tomador", "Nome do tomador", "Código de tributação nacional", "Descrição do serviço", "Valor do serviço (R$)",
  "Desconto incondicionado (R$)", "Desconto condicionado (R$)", "Base de cálculo (R$)", "Alíquota ISS (%)", "Valor do ISS (R$)",
  "ISS retido", "Retenções federais (R$)", "Valor líquido (R$)", "Entra nos totais", "Observação",
] as const;

export type PortalCheck = { accessKey: string; generatedAt: string; inReport: boolean };

export function nfseNoteRows(notes: readonly NfseReportNote[]): SheetCell[][] {
  return notes.map(note => [
    text(note.number), text(note.accessKey), text(note.dpsSeries), text(note.dpsNumber), text(localDateTime(note.issuedAt)),
    text(localDateTime(note.processedAt)), text(calendarDate(note.competence)), text(STATUS_LABEL[note.status]), text(localDateTime(note.cancelledAt)),
    text(formatTaxId(note.recipientDocument) || "Não informado"), text(note.recipientName), text(note.serviceCode), text(note.description),
    money(note.serviceCents), money(note.unconditionalDiscountCents), money(note.conditionalDiscountCents), money(note.baseCents),
    text(note.issRate ? note.issRate.replace(".", ",") : ""), money(note.issCents), text(ISS_WITHHOLDING[note.issWithholding] ?? note.issWithholding),
    money(note.federalWithheldCents), money(note.netCents), text(note.status === "authorized" ? "Sim" : "Não"), text(note.problem ?? ""),
  ]);
}

/** Abas da planilha das notas de hospedagem: Resumo, Notas e Conferência com o portal nacional. */
export function nfseWorkbook(notes: readonly NfseReportNote[], portal: readonly PortalCheck[] | null, meta: ReportMeta & { basis: NfseBasis }): SheetSpec[] {
  const totals = nfseTotals(notes);
  const missing = (portal ?? []).filter(entry => !entry.inReport);
  const criteria = meta.basis === "competencia"
    ? "Critério: notas com competência dentro do mês (emitidas em qualquer data). Canceladas aparecem na lista, fora dos totais."
    : "Critério: notas emitidas dentro do mês (data e hora de Brasília), como o portal nacional lista. Canceladas aparecem na lista, fora dos totais.";
  const summary: SheetCell[][] = [
    ...titleRows("Notas fiscais de serviço (NFS-e nacional) — hospedagem", meta, criteria),
    [bold("Quantidade"), null],
    [text("Notas autorizadas"), integer(totals.authorized)],
    [text("Notas canceladas"), integer(totals.cancelled)],
    ...(totals.problems ? [[text("Notas que não puderam ser lidas (ver Observação)"), integer(totals.problems)]] : []),
    ...(totals.unreadCents ? [[text("Valor das notas não lidas (fora dos totais abaixo, conferir)"), money(totals.unreadCents)]] : []),
    [],
    [bold("Valores das notas autorizadas"), bold("R$")],
    [text("Valor dos serviços"), money(totals.serviceCents)],
    [text("Descontos"), money(totals.discountCents)],
    [text("Base de cálculo do ISS"), money(totals.baseCents)],
    [text("ISS"), money(totals.issCents)],
    [text("ISS retido"), money(totals.withheldIssCents)],
    [text("Retenções federais"), money(totals.federalWithheldCents)],
    [bold("Valor líquido"), money(totals.netCents)],
    [],
    [bold("Conferência com o portal nacional"), null],
    ...(portal === null
      ? [[text("Não foi possível ler as notas baixadas do portal nacional agora.")]]
      : [
        [text("Notas da pousada baixadas do portal neste mês"), integer(portal.length)],
        [text("Delas, fora desta lista"), integer(missing.length)],
        [text(meta.basis === "competencia"
          ? "Pela competência, uma nota emitida em outro mês pode aparecer aqui como \"fora\": confira a aba Portal nacional."
          : "\"Fora desta lista\" = nota no portal que o sistema não emitiu ou não guardou: confira a aba Portal nacional.")],
      ]),
  ];
  const noteSheet: SheetCell[][] = [header(NFSE_NOTE_COLUMNS), ...nfseNoteRows(notes)];
  if (notes.length) noteSheet.push([
    bold("Totais (só autorizadas)"), null, null, null, null, null, null, null, null, null, null, null, null,
    money(totals.serviceCents), null, null, money(totals.baseCents), null, money(totals.issCents), null, money(totals.federalWithheldCents),
    money(totals.netCents), null, null,
  ]);
  const sheets: SheetSpec[] = [
    { sheet: "Resumo", data: summary, columns: widths(62, 18) },
    { sheet: "Notas", data: noteSheet, columns: widths(12, 56, 10, 11, 17, 17, 12, 12, 17, 20, 30, 14, 48, 14, 14, 14, 14, 10, 12, 20, 14, 14, 10, 36), stickyRowsCount: 1 },
  ];
  if (portal && portal.length) sheets.push({
    sheet: "Portal nacional",
    data: [header(["Chave de acesso", "Baixada do portal em", "Está nesta lista"]),
      ...portal.map(entry => [text(entry.accessKey), text(localDateTime(entry.generatedAt)), text(entry.inReport ? "Sim" : "Não (conferir)")])],
    columns: widths(56, 20, 16), stickyRowsCount: 1,
  });
  return sheets;
}
