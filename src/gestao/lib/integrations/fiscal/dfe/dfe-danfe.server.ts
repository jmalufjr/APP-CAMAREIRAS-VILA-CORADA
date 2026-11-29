import "server-only";

import type { Element } from "@xmldom/xmldom";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { at, child, children, descendant, parseXml, text, textAt } from "./dfe-xml";

/**
 * DANFE simplificado de uma NF-e recebida COMPLETA (procNFe), montado só a partir do XML guardado no acervo.
 * É um documento de conferência para o dono: não tem código de barras e não substitui o DANFE do fornecedor.
 * Tudo em memória; nenhuma leitura de rede.
 */

export type DanfeParty = { name: string; document: string; stateRegistration: string; address: string };
export type DanfeItem = { index: string; code: string; description: string; ncm: string; cfop: string; unit: string; quantity: string; unitPrice: string; total: string };
export type DanfeData = {
  accessKey: string;
  number: string;
  series: string;
  direction: string;
  operation: string;
  issuedAt: string;
  protocol: string;
  issuer: DanfeParty;
  recipient: DanfeParty;
  items: DanfeItem[];
  totals: { label: string; value: string }[];
  total: string;
  installments: { number: string; dueDate: string; amount: string }[];
  carrier: string;
  additionalInfo: string;
  cancelled: boolean;
};

const fail = (): never => { throw new Error("FISCAL_PDF_INVALID"); };

function decimal(value: string | null, minimum: number, maximum: number): string {
  if (!value) return "";
  if (!/^\d{1,15}(?:\.\d{1,10})?$/.test(value)) return fail();
  const [whole, rawFraction = ""] = value.split(".");
  let fraction = rawFraction.slice(0, maximum).replace(/0+$/, "");
  fraction = fraction.padEnd(minimum, "0");
  const grouped = BigInt(whole).toLocaleString("pt-BR");
  return fraction ? `${grouped},${fraction}` : grouped;
}
const money = (value: string | null) => value ? `R$ ${decimal(value, 2, 2)}` : "";
function person(value: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 14) return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (digits.length === 11) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return "";
}
/** Mostra a data como veio na nota (sem converter fuso). */
function moment(value: string | null): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value ?? "");
  if (!match) return "";
  return `${match[3]}/${match[2]}/${match[1]}${match[4] ? ` ${match[4]}:${match[5]}` : ""}`;
}
function party(group: Element | null, addressName: string): DanfeParty {
  const address = child(group, addressName);
  const street = [textAt(address, "xLgr"), textAt(address, "nro"), textAt(address, "xCpl")].filter(Boolean).join(", ");
  const city = [textAt(address, "xMun"), textAt(address, "UF")].filter(Boolean).join("/");
  const cep = (textAt(address, "CEP") ?? "").replace(/^(\d{5})(\d{3})$/, "$1-$2");
  return {
    name: textAt(group, "xNome") ?? "",
    document: person(textAt(group, "CNPJ") ?? textAt(group, "CPF")),
    stateRegistration: textAt(group, "IE") ?? "",
    address: [street, textAt(address, "xBairro"), city, cep ? `CEP ${cep}` : ""].filter(Boolean).join(" - "),
  };
}

/** Só aceita o XML completo e autorizado de uma NF-e (modelo 55) com a chave esperada. */
export function parseDanfe(xml: string, expected: { accessKey: string; cancelled: boolean }): DanfeData {
  if (!/^\d{44}$/.test(expected.accessKey)) fail();
  const document = parseXml(xml, "FISCAL_PDF_INVALID");
  const info = descendant(document, "infNFe");
  if (!info || info.getAttribute("Id") !== `NFe${expected.accessKey}`) return fail();
  const ide = child(info, "ide");
  const totals = at(info, "total/ICMSTot");
  const protocol = descendant(descendant(document, "protNFe"), "infProt");
  if (textAt(ide, "mod") !== "55" || !textAt(ide, "nNF") || !totals || !textAt(totals, "vNF")) return fail();
  const items = children(info, "det").map((detail, index) => {
    const product = child(detail, "prod");
    return {
      index: detail.getAttribute("nItem") || String(index + 1),
      code: textAt(product, "cProd") ?? "",
      description: textAt(product, "xProd") ?? "",
      ncm: textAt(product, "NCM") ?? "",
      cfop: textAt(product, "CFOP") ?? "",
      unit: textAt(product, "uCom") ?? "",
      quantity: decimal(textAt(product, "qCom"), 0, 4),
      unitPrice: decimal(textAt(product, "vUnCom"), 2, 4),
      total: decimal(textAt(product, "vProd"), 2, 2),
    };
  });
  if (!items.length || items.length > 990) return fail();
  const line = (label: string, name: string) => ({ label, value: money(textAt(totals, name)) });
  const carrier = at(info, "transp/transporta");
  const protocolNumber = textAt(protocol, "nProt");
  return {
    accessKey: expected.accessKey,
    number: textAt(ide, "nNF") ?? "",
    series: textAt(ide, "serie") ?? "",
    direction: textAt(ide, "tpNF") === "0" ? "Entrada" : "Saída",
    operation: textAt(ide, "natOp") ?? "",
    issuedAt: moment(textAt(ide, "dhEmi") ?? textAt(ide, "dEmi")),
    protocol: protocolNumber ? `${protocolNumber}${moment(textAt(protocol, "dhRecbto")) ? ` - ${moment(textAt(protocol, "dhRecbto"))}` : ""}` : "",
    issuer: party(child(info, "emit"), "enderEmit"),
    recipient: party(child(info, "dest"), "enderDest"),
    items,
    totals: [
      line("Produtos", "vProd"), line("Frete", "vFrete"), line("Seguro", "vSeg"), line("Desconto", "vDesc"),
      line("Outras despesas", "vOutro"), line("IPI", "vIPI"), line("ICMS ST", "vST"), line("ICMS", "vICMS"),
    ],
    total: money(textAt(totals, "vNF")),
    installments: children(at(info, "cobr"), "dup").slice(0, 24).map(installment => ({
      number: textAt(installment, "nDup") ?? "", dueDate: moment(textAt(installment, "dVenc")), amount: money(textAt(installment, "vDup")),
    })),
    carrier: [textAt(carrier, "xNome"), person(textAt(carrier, "CNPJ") ?? textAt(carrier, "CPF"))].filter(Boolean).join(" - "),
    additionalInfo: [text(at(info, "infAdic/infCpl")), text(at(info, "infAdic/infAdFisco"))].filter(Boolean).join(" | "),
    cancelled: expected.cancelled,
  };
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 26;
const WIDTH = PAGE_WIDTH - MARGIN * 2;
const BLACK = rgb(0, 0, 0);
const GRAY = rgb(0.93, 0.93, 0.93);
const MUTED = rgb(0.35, 0.35, 0.35);
const COLUMNS = [
  { key: "index", label: "#", width: 20, right: false },
  { key: "description", label: "Descrição", width: 205, right: false },
  { key: "ncm", label: "NCM", width: 48, right: false },
  { key: "cfop", label: "CFOP", width: 32, right: false },
  { key: "unit", label: "Un.", width: 28, right: false },
  { key: "quantity", label: "Qtd.", width: 56, right: true },
  { key: "unitPrice", label: "V. unit.", width: 72, right: true },
  { key: "total", label: "Total", width: WIDTH - 461, right: true },
] as const;

export async function renderDanfe(data: DanfeData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`NF-e ${data.number}`);
  pdf.setAuthor("Vila Corada");
  pdf.setCreator("Vila Corada - DANFE simplificado");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(normal.getCharacterSet());
  // A fonte padrão do PDF só tem o alfabeto latino: o que ela não tem vira "?", em vez de derrubar o PDF.
  const clean = (value: string) => Array.from(value.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim())
    .map(character => supported.has(character.codePointAt(0)!) ? character : "?").join("");
  const wrap = (value: string, font: PDFFont, size: number, width: number, maxLines: number): string[] => {
    const lines: string[] = [];
    let line = "";
    for (const word of clean(value).split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      line = "";
      for (const character of word) {
        if (font.widthOfTextAtSize(line + character, size) > width) { lines.push(line); line = ""; }
        line += character;
      }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (last && font.widthOfTextAtSize(`${last}...`, size) > width) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}...`;
    }
    return lines;
  };

  let page: PDFPage = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = MARGIN;
  const write = (value: string, x: number, top: number, options: { font?: PDFFont; size?: number; width?: number; lines?: number; right?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    const font = options.font ?? normal;
    const size = options.size ?? 8;
    const width = options.width ?? WIDTH;
    const lines = wrap(value, font, size, width, options.lines ?? 1);
    lines.forEach((line, index) => page.drawText(line, {
      x: options.right ? x + width - font.widthOfTextAtSize(line, size) : x,
      y: PAGE_HEIGHT - top - size - index * (size + 2), size, font, color: options.color ?? BLACK,
    }));
    return lines.length;
  };
  const box = (x: number, top: number, width: number, height: number, fill = false) => page.drawRectangle({
    x, y: PAGE_HEIGHT - top - height, width, height, borderColor: BLACK, borderWidth: 0.5, ...(fill ? { color: GRAY } : {}),
  });
  const field = (label: string, value: string, x: number, top: number, width: number, height: number, lines = 1) => {
    box(x, top, width, height);
    write(label.toUpperCase(), x + 3, top + 3, { font: bold, size: 5.5, width: width - 6, color: MUTED });
    write(value || "-", x + 3, top + 11, { size: 8, width: width - 6, lines });
  };
  const heading = (label: string) => {
    box(MARGIN, y, WIDTH, 13, true);
    write(label.toUpperCase(), MARGIN + 3, y + 3, { font: bold, size: 7 });
    y += 13;
  };
  const tableHeader = () => {
    let x = MARGIN;
    box(MARGIN, y, WIDTH, 13, true);
    for (const column of COLUMNS) {
      write(column.label, x + 2, y + 3, { font: bold, size: 6.5, width: column.width - 4, right: column.right });
      x += column.width;
    }
    y += 13;
  };
  const ensure = (height: number, repeatTable = false) => {
    if (y + height <= PAGE_HEIGHT - MARGIN - 14) return;
    page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = MARGIN;
    if (repeatTable) tableHeader();
  };
  const partyBlock = (label: string, value: DanfeParty) => {
    ensure(13 + 24 + 24);
    heading(label);
    field("Nome / razão social", value.name, MARGIN, y, WIDTH * 0.6, 24);
    field("CNPJ / CPF", value.document, MARGIN + WIDTH * 0.6, y, WIDTH * 0.22, 24);
    field("Inscrição estadual", value.stateRegistration, MARGIN + WIDTH * 0.82, y, WIDTH * 0.18, 24);
    y += 24;
    field("Endereço", value.address, MARGIN, y, WIDTH, 24);
    y += 24;
  };

  // Cabeçalho
  box(MARGIN, y, WIDTH, 62);
  write("DANFE simplificado", MARGIN + 6, y + 6, { font: bold, size: 13, width: 250 });
  write("Documento Auxiliar da Nota Fiscal Eletrônica", MARGIN + 6, y + 23, { size: 8, width: 250 });
  write(`NF-e nº ${data.number}  -  série ${data.series}  -  ${data.direction}`, MARGIN + 6, y + 37, { font: bold, size: 9, width: 250 });
  write("Conferência interna: não substitui o DANFE do fornecedor.", MARGIN + 6, y + 50, { size: 6.5, width: 250, color: MUTED });
  write("CHAVE DE ACESSO", MARGIN + 268, y + 6, { font: bold, size: 6, width: WIDTH - 274, color: MUTED });
  write(data.accessKey.replace(/(\d{4})(?=\d)/g, "$1 "), MARGIN + 268, y + 15, { font: bold, size: 8, width: WIDTH - 274 });
  write("PROTOCOLO DE AUTORIZAÇÃO", MARGIN + 268, y + 31, { font: bold, size: 6, width: WIDTH - 274, color: MUTED });
  write(data.protocol || "-", MARGIN + 268, y + 40, { size: 8, width: WIDTH - 274 });
  y += 62;
  field("Natureza da operação", data.operation, MARGIN, y, WIDTH * 0.7, 24);
  field("Emissão", data.issuedAt, MARGIN + WIDTH * 0.7, y, WIDTH * 0.3, 24);
  y += 24;
  partyBlock("Emitente (fornecedor)", data.issuer);
  partyBlock("Destinatário", data.recipient);

  // Itens
  ensure(13 + 13 + 14);
  heading(`Itens da nota (${data.items.length})`);
  tableHeader();
  for (const item of data.items) {
    const description = item.code ? `${item.description} (cód. ${item.code})` : item.description;
    const lines = wrap(description, normal, 7, COLUMNS[1].width - 4, 3);
    const height = Math.max(12, 4 + lines.length * 9);
    ensure(height, true);
    box(MARGIN, y, WIDTH, height);
    let x = MARGIN;
    for (const column of COLUMNS) {
      const value = column.key === "description" ? description : item[column.key];
      write(value, x + 2, y + 3, { size: 7, width: column.width - 4, lines: column.key === "description" ? 3 : 1, right: column.right });
      x += column.width;
    }
    y += height;
  }

  // Totais
  ensure(13 + 24 + 24 + 4);
  y += 4;
  heading("Totais da nota");
  const totalWidth = WIDTH / 4;
  data.totals.forEach((total, index) => {
    if (index === 4) y += 24;
    field(total.label, total.value || "R$ 0,00", MARGIN + (index % 4) * totalWidth, y, totalWidth, 24);
  });
  y += 24;
  box(MARGIN, y, WIDTH, 20, true);
  write("TOTAL DA NOTA", MARGIN + 4, y + 6, { font: bold, size: 8, width: 200 });
  write(data.total, MARGIN + 4, y + 5, { font: bold, size: 10, width: WIDTH - 8, right: true });
  y += 20;

  if (data.installments.length) {
    const rows = Math.ceil(data.installments.length / 3);
    ensure(13 + rows * 24 + 4);
    y += 4;
    heading("Duplicatas");
    data.installments.forEach((installment, index) => {
      if (index > 0 && index % 3 === 0) y += 24;
      field(`Nº ${installment.number || index + 1}`, `${installment.dueDate || "sem vencimento"}  -  ${installment.amount}`, MARGIN + (index % 3) * (WIDTH / 3), y, WIDTH / 3, 24);
    });
    y += 24;
  }
  if (data.carrier) {
    ensure(28);
    y += 4;
    field("Transportadora", data.carrier, MARGIN, y, WIDTH, 24);
    y += 24;
  }
  if (data.additionalInfo) {
    const lines = Math.min(14, wrap(data.additionalInfo, normal, 7, WIDTH - 6, 14).length);
    const height = 14 + lines * 9;
    ensure(height + 4);
    y += 4;
    box(MARGIN, y, WIDTH, height);
    write("INFORMAÇÕES COMPLEMENTARES", MARGIN + 3, y + 3, { font: bold, size: 5.5, color: MUTED });
    write(data.additionalInfo, MARGIN + 3, y + 11, { size: 7, width: WIDTH - 6, lines: 14 });
    y += height;
  }

  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    page = current;
    write(`NF-e ${data.number} - página ${index + 1} de ${pages.length} - autenticidade: consulte a chave de acesso no portal nacional da NF-e`,
      MARGIN, PAGE_HEIGHT - MARGIN - 6, { size: 6, color: MUTED });
    if (data.cancelled) current.drawText("CANCELADA", { x: 100, y: 290, size: 65, font: bold, color: rgb(0.65, 0.05, 0.05), opacity: 0.22, rotate: degrees(40) });
  });
  return pdf.save();
}
