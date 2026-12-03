import "server-only";
import { PDFDocument, StandardFonts, degrees, rgb, type Color, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import type { DanfeNfceData, RenderDanfeNfcePdf } from "./types";
import { formatAccessKey, isValidAccessKey } from "./access-key";
import { parseDanfeNfce } from "./danfe-data";
import { embedBrandLogo } from "../brand-logo.server";

/**
 * DANFE NFC-e em PDF, no formato de bobina de 80 mm com altura sob medida (uma página só, do tamanho do conteúdo).
 * É o formato do manual nacional do DANFE NFC-e: sai certo em impressora térmica, cabe inteiro na tela do celular
 * e, numa impressora comum, basta imprimir em "tamanho real". Tudo em memória; nada é buscado na rede.
 * Blocos, na ordem do manual: emitente, título, itens, totais e pagamento, consulta pela chave, consumidor,
 * identificação e protocolo, QR Code.
 */
const MM = 72 / 25.4;
const PAGE_WIDTH = 80 * MM;
const MARGIN = 4.5 * MM;
const CONTENT = PAGE_WIDTH - 2 * MARGIN;
const QR_SIZE = 38 * MM;
const BLACK = rgb(0, 0, 0);
const GRAY = rgb(0.38, 0.38, 0.38);
const RULE = rgb(0.6, 0.6, 0.6);
const RED = rgb(0.65, 0.11, 0.11);
const WHITE = rgb(1, 1, 1);

const money = (cents: number) => {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("NFCE_DANFE_INVALID");
  return `${String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(cents % 100).padStart(2, "0")}`;
};
const quantityText = (quantity: number) => (Math.round(quantity * 10_000) / 10_000).toFixed(4).replace(/\.?0+$/, "").replace(".", ",");
const cnpjText = (value: string) => value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const cpfText = (value: string) => value.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
const cepText = (value: string) => value.replace(/^(\d{5})(\d{3})$/, "$1-$2");
const phoneText = (value: string) => value.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");

/** "2026-11-29T12:00:00-03:00" -> "29/11/2026 12:00:00", no horário que a própria nota traz (Brasília). */
function dateTimeText(iso: string | null): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(iso ?? "");
  return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}:${match[6]}` : "";
}

type Align = "left" | "center" | "right";
type TextStyle = { font: PDFFont; size: number; color?: Color; align?: Align; maxLines?: number };
type Operation = (page: PDFPage, height: number) => void;

/** Página em construção: as operações guardam a posição a partir do topo e só são desenhadas quando a altura é conhecida. */
class Roll {
  y = MARGIN;
  private readonly operations: Operation[] = [];
  private readonly glyphs: Set<number>;

  constructor(reference: PDFFont) {
    this.glyphs = new Set(reference.getCharacterSet());
  }

  /** Só o que a fonte padrão sabe desenhar; o resto vira "?" em vez de derrubar o PDF. */
  clean(text: string): string {
    let out = "";
    for (const char of text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()) out += this.glyphs.has(char.codePointAt(0)!) ? char : "?";
    return out;
  }

  wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const lines: string[] = [];
    let line = "";
    for (const word of this.clean(text).split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (line && font.widthOfTextAtSize(line + char, size) > width) { lines.push(line); line = ""; }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  private put(line: string, style: TextStyle, x: number, width: number, top: number) {
    const lineWidth = style.font.widthOfTextAtSize(line, style.size);
    const offset = style.align === "center" ? (width - lineWidth) / 2 : style.align === "right" ? width - lineWidth : 0;
    this.operations.push((page, height) => page.drawText(line, { x: x + offset, y: height - top - style.size * 0.82, size: style.size, font: style.font, color: style.color ?? BLACK }));
  }

  /** Texto com quebra automática; devolve quantas linhas ocupou. */
  text(value: string, style: TextStyle, x = MARGIN, width = CONTENT): number {
    let lines = this.wrap(value, style.font, style.size, width);
    if (style.maxLines && lines.length > style.maxLines) {
      lines = lines.slice(0, style.maxLines);
      let last = lines[style.maxLines - 1];
      while (last && style.font.widthOfTextAtSize(`${last}...`, style.size) > width) last = last.slice(0, -1);
      lines[style.maxLines - 1] = `${last}...`;
    }
    for (const line of lines) {
      this.put(line, style, x, width, this.y);
      this.y += style.size * 1.28;
    }
    return lines.length;
  }

  /** Rótulo à esquerda (pode quebrar) e valor à direita, na mesma linha de base. */
  pair(left: string, right: string, leftStyle: TextStyle, rightStyle: TextStyle = leftStyle) {
    const value = this.clean(right);
    const valueWidth = rightStyle.font.widthOfTextAtSize(value, rightStyle.size);
    const top = this.y;
    if (value) this.put(value, { ...rightStyle, align: "right" }, MARGIN, CONTENT, top + Math.max(0, leftStyle.size - rightStyle.size) * 0.82);
    const lines = this.text(left, leftStyle, MARGIN, CONTENT - valueWidth - 6);
    if (!lines) this.y += rightStyle.size * 1.28;
    this.y = Math.max(this.y, top + rightStyle.size * 1.28);
  }

  space(points: number) { this.y += points; }

  rule() {
    this.y += 3;
    const top = this.y;
    this.operations.push((page, height) => page.drawLine({ start: { x: MARGIN, y: height - top }, end: { x: PAGE_WIDTH - MARGIN, y: height - top }, thickness: 0.5, color: RULE }));
    this.y += 4;
  }

  /** Faixa de aviso: contorno vermelho (homologação) ou fundo vermelho (cancelada). */
  band(lines: string[], font: PDFFont, filled: boolean) {
    const size = 8;
    const top = this.y;
    const boxHeight = lines.length * size * 1.3 + 7;
    this.operations.push((page, height) => page.drawRectangle({ x: MARGIN, y: height - top - boxHeight, width: CONTENT, height: boxHeight,
      borderColor: RED, borderWidth: 0.9, ...(filled ? { color: RED } : {}) }));
    this.y += 4.5;
    for (const line of lines) {
      this.put(this.clean(line), { font, size, color: filled ? WHITE : RED, align: "center" }, MARGIN, CONTENT, this.y);
      this.y += size * 1.3;
    }
    this.y = top + boxHeight + 3;
  }

  /** QR Code em vetor (nítido em qualquer ampliação), centralizado, com a margem branca que a leitura exige. */
  qrCode(text: string) {
    const modules = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
    const cell = QR_SIZE / modules.size;
    this.y += cell * 2;
    const top = this.y;
    const left = (PAGE_WIDTH - QR_SIZE) / 2;
    this.operations.push((page, height) => {
      for (let row = 0; row < modules.size; row += 1) {
        let column = 0;
        while (column < modules.size) {
          if (!modules.data[row * modules.size + column]) { column += 1; continue; }
          let run = 1;
          while (column + run < modules.size && modules.data[row * modules.size + column + run]) run += 1;
          // 0,03 pt de sobreposição evita fio branco entre módulos vizinhos em alguns leitores de PDF.
          page.drawRectangle({ x: left + column * cell, y: height - top - (row + 1) * cell, width: run * cell + 0.03, height: cell + 0.03, color: BLACK });
          column += run;
        }
      }
    });
    this.y += QR_SIZE + cell * 2;
  }

  overlay(operation: Operation) { this.operations.push(operation); }

  finish(document: PDFDocument): PDFPage {
    const height = this.y + MARGIN;
    const page = document.addPage([PAGE_WIDTH, height]);
    for (const operation of this.operations) operation(page, height);
    return page;
  }
}

const LOGO_HEIGHT = 17 * MM;
/**
 * Logomarca da pousada no topo do cupom, centralizada, acima do nome fantasia. Entra como mais um bloco da bobina:
 * a altura da página e tudo o que vem abaixo acompanham. Se a imagem não carregar, o cupom sai sem ela.
 */
async function drawBrandLogo(pdf: PDFDocument, roll: Roll) {
  try {
    const logo = await embedBrandLogo(pdf, "mono");
    if (!logo) return;
    const size = logo.scaleToFit(CONTENT, LOGO_HEIGHT);
    const top = roll.y;
    roll.overlay((page, height) => page.drawImage(logo, { x: (PAGE_WIDTH - size.width) / 2, y: height - top - size.height, width: size.width, height: size.height }));
    roll.space(size.height + 2 * MM);
  } catch {
    // Sem logomarca; o DANFE continua completo.
  }
}

/** Monta o PDF a partir dos dados já extraídos. */
async function render(data: DanfeNfceData): Promise<Uint8Array> {
  if (!isValidAccessKey(data.accessKey) || !data.items.length || !data.payments.length || !/^https?:\/\/\S+$/.test(data.qrCodeUrl)) throw new Error("NFCE_DANFE_INVALID");
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const roll = new Roll(normal);
  const emitter = data.emitter;
  const homologation = data.environment === "homologation";
  const numberText = String(data.number).padStart(9, "0");
  const seriesText = String(data.series).padStart(3, "0");
  pdf.setTitle(`NFC-e ${numberText} - série ${seriesText}`);
  pdf.setSubject(`Chave de acesso ${data.accessKey}`);
  pdf.setKeywords([data.accessKey]);
  pdf.setAuthor(roll.clean(emitter.xFant || emitter.xNome));
  pdf.setCreator("Gestão - DANFE NFC-e");
  pdf.setProducer("Gestão - DANFE NFC-e");

  // I. Emitente
  await drawBrandLogo(pdf, roll);
  const tradeName = emitter.xFant && emitter.xFant !== emitter.xNome ? emitter.xFant : "";
  roll.text(tradeName || emitter.xNome, { font: bold, size: 10.5, align: "center" });
  if (tradeName) roll.text(emitter.xNome, { font: normal, size: 7.5, align: "center" });
  roll.space(1.5);
  roll.text(`CNPJ ${cnpjText(emitter.cnpj)}${emitter.IE ? ` · IE ${emitter.IE}` : ""}`, { font: normal, size: 7.5, align: "center" });
  roll.text(`${emitter.xLgr}, ${emitter.nro} - ${emitter.xBairro}`, { font: normal, size: 7, align: "center", color: GRAY });
  roll.text(`${emitter.xMun} - ${emitter.UF}${emitter.CEP ? ` · CEP ${cepText(emitter.CEP)}` : ""}`, { font: normal, size: 7, align: "center", color: GRAY });
  if (emitter.fone) roll.text(`Telefone ${phoneText(emitter.fone)}`, { font: normal, size: 7, align: "center", color: GRAY });

  // II. Título
  roll.rule();
  roll.text("DANFE NFC-e", { font: bold, size: 10, align: "center" });
  roll.text("Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica", { font: normal, size: 6.6, align: "center" });
  roll.space(3);
  if (data.cancelled) roll.band(["NFC-e CANCELADA", "SEM VALOR FISCAL"], bold, true);
  if (homologation) roll.band(["EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO", "SEM VALOR FISCAL"], bold, false);
  if (!data.protocol && !data.cancelled) roll.band(["NOTA AINDA NÃO AUTORIZADA", "SEM VALOR FISCAL"], bold, false);

  // III. Itens
  roll.rule();
  roll.text("ITEM · DESCRIÇÃO", { font: bold, size: 6.3, color: GRAY });
  roll.pair("QTDE · UN x VL. UNIT. R$", "VL. TOTAL R$", { font: bold, size: 6.3, color: GRAY });
  roll.space(2);
  for (const item of data.items) {
    roll.text(`${String(item.lineNumber).padStart(3, "0")}  ${item.description}`, { font: bold, size: 7.6, maxLines: 4 });
    // Mesmo desenho para todo item: quantidade, unidade e preço unitário numa linha só, total à direita;
    // o código do produto (às vezes longo) vai numa linha própria, para nunca quebrar a linha de valores.
    roll.pair(`${quantityText(item.quantity)} ${item.unit.trim().toUpperCase()} x ${money(item.unitPriceCents)}`, money(item.totalCents), { font: normal, size: 7.4 }, { font: bold, size: 7.6 });
    roll.text(`Cód. ${item.code}`, { font: normal, size: 6.2, color: GRAY, maxLines: 1 });
    roll.space(2.2);
  }

  // IV. Totais e pagamento
  roll.rule();
  const line = { font: normal, size: 7.6 };
  roll.pair("Qtde. total de itens", String(data.items.length), line);
  roll.pair("Valor total R$", money(data.productsCents), line);
  if (data.discountCents > 0) roll.pair("Desconto R$", money(data.discountCents), line);
  // Na NFC-e da pousada, "outras despesas" (vOutro) é só a taxa de serviço do bar: o cupom diz isso com todas as letras.
  if (data.otherCents > 0) roll.pair("Taxa de serviço 10% (bar) R$", money(data.otherCents), line);
  roll.space(1.5);
  roll.pair("VALOR A PAGAR R$", money(data.totalCents), { font: bold, size: 10 });
  roll.space(3);
  roll.pair("FORMA DE PAGAMENTO", "VALOR PAGO R$", { font: bold, size: 6.3, color: GRAY });
  roll.space(1);
  for (const payment of data.payments) roll.pair(payment.label, money(payment.amountCents), line);
  if (data.changeCents > 0) roll.pair("Troco R$", money(data.changeCents), line);

  // V. Consulta pela chave
  roll.rule();
  roll.text("Consulte pela Chave de Acesso em", { font: normal, size: 7, align: "center" });
  roll.text(data.urlChave, { font: bold, size: 7.4, align: "center" });
  roll.space(2);
  const groups = formatAccessKey(data.accessKey).split(" ");
  roll.text(groups.slice(0, 6).join(" "), { font: bold, size: 8.6, align: "center" });
  roll.text(groups.slice(6).join(" "), { font: bold, size: 8.6, align: "center" });

  // VI. Consumidor
  roll.rule();
  // CPF ou CNPJ de quem pediu o documento na nota e, quando informado, o nome logo abaixo.
  const consumerLine = data.consumerCnpj ? `CONSUMIDOR - CNPJ ${cnpjText(data.consumerCnpj)}`
    : data.consumerCpf ? `CONSUMIDOR - CPF ${cpfText(data.consumerCpf)}` : "CONSUMIDOR NÃO IDENTIFICADO";
  roll.text(consumerLine, { font: bold, size: 7.6, align: "center" });
  if (data.consumerName && (data.consumerCnpj || data.consumerCpf)) roll.text(data.consumerName, { font: normal, size: 7.4, align: "center", maxLines: 2 });

  // VII. Identificação e protocolo
  roll.rule();
  roll.text(`NFC-e nº ${numberText} · Série ${seriesText}`, { font: bold, size: 8, align: "center" });
  roll.text(`Emissão ${dateTimeText(data.issuedAt)}`, { font: normal, size: 7.4, align: "center" });
  if (data.protocol) {
    roll.space(1.5);
    roll.text(`Protocolo de autorização ${data.protocol}`, { font: bold, size: 7.4, align: "center" });
    const authorizedAt = dateTimeText(data.authorizedAt);
    if (authorizedAt) roll.text(`Data de autorização ${authorizedAt}`, { font: normal, size: 7.4, align: "center" });
  }

  // VIII. QR Code
  roll.space(3);
  roll.qrCode(data.qrCodeUrl);
  roll.text("Aponte a câmera do celular para conferir esta nota na SEFAZ.", { font: normal, size: 6.3, align: "center", color: GRAY });
  if (data.additionalInfo) {
    roll.rule();
    roll.text(data.additionalInfo, { font: normal, size: 6.8, align: "center", maxLines: 8 });
  }
  if (homologation) { roll.space(4); roll.band(["SEM VALOR FISCAL"], bold, false); }
  if (data.cancelled) {
    roll.overlay((page, height) => page.drawText("CANCELADA", { x: PAGE_WIDTH / 2 - 62, y: height / 2 - 96, size: 34, font: bold, color: RED, opacity: 0.16, rotate: degrees(55) }));
  }

  roll.finish(pdf);
  return pdf.save();
}

/** Aceita o nfeProc (ou a NFe assinada) em texto, ou os dados já extraídos por parseDanfeNfce. */
export const renderDanfeNfcePdf: RenderDanfeNfcePdf = async (source, options) => {
  const data = typeof source === "string" ? parseDanfeNfce(source, options) : source;
  if (!data || typeof data !== "object") throw new Error("NFCE_DANFE_INVALID");
  return render(options?.cancelled === undefined ? data : { ...data, cancelled: options.cancelled === true });
};
