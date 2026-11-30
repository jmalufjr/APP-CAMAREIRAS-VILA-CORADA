/**
 * Cupons de compra (NFC-e, modelo 65) que a pousada RECEBEU de outras lojas.
 *
 * Fato que não muda: a SEFAZ não distribui NFC-e para o CNPJ de quem comprou, então não há o que buscar lá.
 * O que existe de verdade é o que alguém lançou no módulo de compras do sistema principal: o link do QR code
 * do cupom ou a chave de 44 números, gravados junto da compra. Este arquivo tem só as regras puras para
 * reconhecer esses cupons (sem banco, sem servidor): serve ao leitor (purchase-coupons.server.ts), à tela e aos testes.
 */
import { isValidCpf, onlyDigits } from "./tax-id";

/** Tela do sistema principal onde se lança uma compra (fora da área de gestão, por isso sem o prefixo /gestao). */
export const PURCHASE_ENTRY_PATH = "/contabil/compras/nova";

export type PurchaseDocumentKind = "nfce" | "nfe" | "other";

export type PurchaseDocumentRef = {
  /** "nfce" = cupom (modelo 65); "nfe" = nota de compra (modelo 55); "other" = não deu para reconhecer. */
  kind: PurchaseDocumentKind;
  /** Chave de 44 números, quando ela aparece inteira e o dígito de conferência fecha. */
  accessKey: string | null;
  number: string | null;
  series: string | null;
  /** CNPJ de quem emitiu, tirado da chave. */
  issuerDocument: string | null;
  /** Endereço de consulta do cupom, só quando é de um portal do governo (.gov.br). */
  consultUrl: string | null;
};

const UF_CODES = new Set([11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 35, 41, 42, 43, 50, 51, 52, 53]);

/** Chave de documento fiscal eletrônico: 44 dígitos, estado e mês plausíveis e dígito de conferência (módulo 11) certo. */
export function isValidAccessKey(key: string): boolean {
  if (!/^\d{44}$/.test(key)) return false;
  const month = Number(key.slice(4, 6));
  if (!UF_CODES.has(Number(key.slice(0, 2))) || month < 1 || month > 12) return false;
  let weight = 2;
  let sum = 0;
  for (let index = 42; index >= 0; index -= 1) {
    sum += Number(key[index]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = sum % 11;
  return (rest < 2 ? 0 : 11 - rest) === Number(key[43]);
}

/**
 * Procura uma chave válida num texto livre: dentro do link do QR code ("...?p=<chave>|2|1|...") ou digitada,
 * inteira ou em blocos separados por espaço, ponto ou traço (como vem impressa no cupom).
 */
export function findAccessKey(text: string | null | undefined): string | null {
  if (!text || text.length > 4000) return null;
  for (const match of text.matchAll(/(?<!\d)(?:\d[ .-]?){43}\d(?!\d)/g)) {
    const digits = match[0].replace(/\D/g, "");
    if (isValidAccessKey(digits)) return digits;
  }
  return null;
}

/** Primeiro endereço de portal do governo (http ou https, terminado em .gov.br) encontrado no texto. */
function findGovernmentUrl(text: string | null | undefined): URL | null {
  if (!text || text.length > 4000) return null;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    try {
      const url = new URL(match[0]);
      if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && /\.gov\.br$/i.test(url.hostname)) return url;
    } catch {
      // Texto que parece endereço mas não é: segue para o próximo.
    }
  }
  return null;
}

/**
 * Diz que documento é, a partir do que foi gravado na compra (link, número do documento, observações).
 * O modelo vem da própria chave (posições 21 e 22): 65 é cupom, 55 é nota de compra. Sem chave, só é cupom
 * quando o link é de uma página de consulta de NFC-e de um portal do governo.
 */
export function readPurchaseDocument(texts: readonly (string | null | undefined)[]): PurchaseDocumentRef {
  let accessKey: string | null = null;
  let url: URL | null = null;
  for (const text of texts) {
    accessKey ??= findAccessKey(text);
    url ??= findGovernmentUrl(text);
  }
  const consultUrl = url ? url.toString() : null;
  if (!accessKey) {
    const looksLikeCoupon = !!url && /nfc-?e/i.test(`${url.hostname}${url.pathname}`);
    return { kind: looksLikeCoupon ? "nfce" : "other", accessKey: null, number: null, series: null, issuerDocument: null, consultUrl };
  }
  const model = accessKey.slice(20, 22);
  return {
    kind: model === "65" ? "nfce" : model === "55" ? "nfe" : "other",
    accessKey,
    number: String(Number(accessKey.slice(25, 34))),
    series: String(Number(accessKey.slice(22, 25))),
    issuerDocument: accessKey.slice(6, 20),
    consultUrl,
  };
}

/** De qual cadastro do sistema principal veio o lançamento: o antigo (expenses) ou o atual (purchases). */
export type PurchaseCouponOrigin = "expense" | "purchase";

export type PurchaseCouponSourceRow = {
  origin: PurchaseCouponOrigin;
  id: string;
  /** Data da compra, AAAA-MM-DD. */
  date: string;
  supplierName: string | null;
  supplierDocument: string | null;
  documentNumber: string | null;
  /** Valor total em reais, como vem do banco (número ou texto). */
  totalAmount: number | string | null;
  /** Link gravado no campo próprio do lançamento antigo. */
  link: string | null;
  notes: string | null;
};

export type PurchaseCoupon = {
  /** Único na lista: origem + id do lançamento. */
  id: string;
  origin: PurchaseCouponOrigin;
  recordId: string;
  /** Data da compra, AAAA-MM-DD. */
  date: string;
  supplierName: string | null;
  /** CNPJ ou CPF do fornecedor: do cadastro dele ou, na falta, o CNPJ de dentro da chave. */
  supplierDocument: string | null;
  number: string | null;
  series: string | null;
  amountCents: number | null;
  accessKey: string | null;
  consultUrl: string | null;
  /** Caminho do lançamento no sistema principal (sem o prefixo /gestao). */
  entryPath: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function amountCents(value: number | string | null): number | null {
  if (value === null || value === "") return null;
  const amount = Number(value);
  const cents = Math.round(amount * 100);
  return Number.isFinite(amount) && amount >= 0 && Number.isSafeInteger(cents) ? cents : null;
}

function shortText(value: string | null, maximum: number): string | null {
  const clean = (value ?? "").replace(/\s+/g, " ").trim();
  return clean && clean.length <= maximum ? clean : null;
}

/** Onde o lançamento abre no sistema principal: o antigo tem tela própria; o atual fica no relatório do mês. */
export function purchaseEntryPath(origin: PurchaseCouponOrigin, id: string, date: string): string {
  return origin === "expense" ? `/historico/compras/${id}/editar` : `/contabil/compras/relatorio?mes=${date.slice(0, 7)}`;
}

/** Transforma um lançamento em cupom. Devolve null quando o lançamento não é de um cupom (ou está fora do formato). */
export function couponFromPurchaseRow(row: PurchaseCouponSourceRow): PurchaseCoupon | null {
  if (!UUID.test(row.id) || !DAY.test(row.date)) return null;
  const reference = readPurchaseDocument([row.link, row.documentNumber, row.notes]);
  if (reference.kind !== "nfce") return null;
  const recordId = row.id.toLowerCase();
  return {
    id: `${row.origin}:${recordId}`,
    origin: row.origin,
    recordId,
    date: row.date,
    supplierName: shortText(row.supplierName, 160),
    supplierDocument: (row.supplierDocument ?? "").replace(/\D/g, "") || reference.issuerDocument,
    // Com a chave, o número é o dela; sem chave, vale o número digitado no lançamento (se for curto).
    number: reference.number ?? shortText(row.documentNumber, 20),
    series: reference.series,
    amountCents: amountCents(row.totalAmount),
    accessKey: reference.accessKey,
    consultUrl: reference.consultUrl,
    entryPath: purchaseEntryPath(row.origin, recordId, row.date),
  };
}

/** Junta as duas origens: o mesmo cupom (mesma chave) aparece uma vez só; do mais recente para o mais antigo. */
export function mergePurchaseCoupons(coupons: readonly PurchaseCoupon[]): PurchaseCoupon[] {
  const seen = new Set<string>();
  return [...coupons]
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .filter(coupon => {
      const key = coupon.accessKey ?? coupon.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

const plain = (value: string | null | undefined) => (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Busca por fornecedor (sem acento) ou, com três dígitos ou mais, por CNPJ, número ou chave do cupom.
 * CPF nunca entra na busca: a busca vai no endereço da página (formulário GET), e o documento de fornecedor pessoa
 * física é CPF. Por isso só o CNPJ (14 números) do fornecedor é comparado, e uma busca que é um CPF válido não
 * compara números com nada: buscar um CPF pelo endereço nunca devolve cupom.
 */
export function filterPurchaseCoupons(coupons: readonly PurchaseCoupon[], search: string | null | undefined): PurchaseCoupon[] {
  const text = plain(search);
  if (!text) return [...coupons];
  const digits = text.replace(/\D/g, "");
  const byDigits = digits.length >= 3 && !(digits.length === 11 && isValidCpf(digits));
  const cnpjOf = (coupon: PurchaseCoupon) => { const value = onlyDigits(coupon.supplierDocument); return value.length === 14 ? value : ""; };
  return coupons.filter(coupon => plain(coupon.supplierName).includes(text)
    || (byDigits && (cnpjOf(coupon).includes(digits) || (coupon.number ?? "").includes(digits) || (coupon.accessKey ?? "").includes(digits))));
}

export function purchaseCouponTotals(coupons: readonly PurchaseCoupon[]): { count: number; amountCents: number } {
  return { count: coupons.length, amountCents: coupons.reduce((sum, coupon) => sum + (coupon.amountCents ?? 0), 0) };
}
