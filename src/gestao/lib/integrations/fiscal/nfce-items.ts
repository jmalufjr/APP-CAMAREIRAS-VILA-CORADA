/**
 * Itens da nota de consumo (NFC-e) a partir das LINHAS CRUAS da conta: quantidade x preço cobrado em cada
 * lançamento. Só regras puras, sem banco e sem rede.
 *
 * Linhas do mesmo produto só se juntam quando o preço também é o mesmo; preços diferentes viram itens diferentes,
 * para a nota fechar centavo a centavo com o que foi cobrado (vProd = qCom x vUnCom, sem média).
 */
import { createHash } from "node:crypto";
import { gestaoPath } from "@/gestao/lib/base-path";
import { productAwaitingAccountantMessage, productUnlinkedMessage } from "./consumption-note-routing";
import type { AccountantCatalogProduct } from "./nfce-accountant-catalog";
import { nfcePaymentForMethod } from "./nfce/payments";
import type { NfceItemInput, NfcePaymentInput, NfceSealedItem } from "./nfce/types";
import {
  productMapKey,
  type ConsumptionCategory, type NfceBlock, type NfcePreviewItem, type NfceServiceFeeMode, type ProductMapEntry,
} from "./notes-contract";
import { CONSUMPTION_CATEGORY_LABELS, resolveClassification, serviceChargeRowFor } from "./product-map";

export type RawNfceLine = {
  category: ConsumptionCategory;
  /** id do produto no sistema principal (minibar_items / poolbar_items). */
  productId: string;
  /** Nome do produto como está hoje no cardápio. */
  description: string;
  quantity: number;
  /** Preço cobrado naquele lançamento (price_snapshot), em centavos. */
  unitPriceCents: number;
};

export const NFCE_MAX_ITEMS = 990;
const PRODUCTS_PATH = "/fiscal/produtos";

export const formatBrl = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;

/** Texto de produto para a nota: sem caracteres de controle, espaços simples, no máximo 120 caracteres. */
export function nfceItemDescription(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120).trim();
}

/** Código do produto na nota (cProd): estável, derivado da origem e do id do produto; nunca do nome. */
export function nfceItemCode(category: ConsumptionCategory, productId: string): string {
  return `${category === "minibar" ? "FRG" : "BAR"}-${productId.replace(/-/g, "").toUpperCase()}`;
}

/** Junta só linhas de mesmo produto E mesmo preço. Ordem estável: frigobar, depois bar; nome; id; preço. */
export function groupNfceLines(lines: readonly RawNfceLine[]): Omit<NfcePreviewItem, "classification" | "blocks">[] {
  const groups = new Map<string, { category: ConsumptionCategory; productId: string; description: string; quantity: number; unitPriceCents: number }>();
  for (const line of lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || !Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0)
      throw new Error("NFCE_LINE_INVALID");
    const productId = line.productId.toLowerCase();
    const key = `${line.category}:${productId}:${line.unitPriceCents}`;
    const group = groups.get(key) ?? { category: line.category, productId, description: nfceItemDescription(line.description), quantity: 0, unitPriceCents: line.unitPriceCents };
    group.quantity += line.quantity;
    groups.set(key, group);
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...groups.values()]
    .sort((a, b) => order(a.category, b.category) || order(a.description, b.description) || order(a.productId, b.productId) || a.unitPriceCents - b.unitPriceCents)
    .map((group, index) => ({ lineNumber: index + 1, ...group, totalCents: group.quantity * group.unitPriceCents }));
}

/**
 * Separa as linhas de valor zero (cortesia) das cobradas. A nota não aceita item sem valor, então a cortesia fica
 * de fora e a nota sai com os demais, renumerados. A soma não muda: linha de valor zero não soma nada.
 */
export function splitCourtesyItems(grouped: readonly Omit<NfcePreviewItem, "classification" | "blocks">[]) {
  const charged = grouped.filter(item => item.unitPriceCents > 0).map((item, index) => ({ ...item, lineNumber: index + 1 }));
  const courtesy = grouped.filter(item => item.unitPriceCents === 0).map(item => ({ description: item.description || "sem nome", quantity: item.quantity }));
  return { charged, courtesy };
}

/** Conta (ou lançamento) só com serviço (taxa de rolha): não há mercadoria para a nota de consumo. */
export const SERVICE_CHARGE_ONLY_MESSAGE = "Esta conta só tem taxa de rolha (serviço); não há mercadoria para nota de consumo.";

type GroupedNfceItem = Omit<NfcePreviewItem, "classification" | "blocks">;
/**
 * Separa os itens de SERVIÇO (vínculo aprovado numa linha "service_charge" da tabela atual, ex.: taxa de rolha) das
 * mercadorias. Serviço nunca é item da NFC-e: o valor dele soma na taxa de serviço (serviceChargeCents) e segue a
 * mesma regra da taxa de 10% (fora da nota ou em outras despesas). As mercadorias são renumeradas a partir de 1.
 */
export function splitServiceChargeItems<T extends GroupedNfceItem>(items: readonly T[], links: ReadonlyMap<string, ProductMapEntry>,
  catalog?: readonly AccountantCatalogProduct[]) {
  const isService = (item: T) => {
    const link = links.get(productMapKey(item.category, item.productId));
    return !!link && link.status === "approved" && serviceChargeRowFor(item.category, link, catalog) !== null;
  };
  const goods = items.filter(item => !isService(item)).map((item, index) => ({ ...item, lineNumber: index + 1 }));
  const serviceCharges = items.filter(isService).map(item => ({ description: item.description || "sem nome", quantity: item.quantity, totalCents: item.totalCents }));
  return { goods, serviceCharges, serviceChargeCents: serviceCharges.reduce((sum, item) => sum + item.totalCents, 0) };
}

/**
 * A conta (ou cobrança) só tem SERVIÇO cobrado (ex.: só taxa de rolha) e nenhuma mercadoria: nunca terá nota de
 * consumo. Linhas de valor zero (cortesia) não contam. Sem linha cobrada, false.
 */
export function onlyServiceChargeLines(lines: readonly { category: ConsumptionCategory; productId: string; totalCents: number }[],
  links: ReadonlyMap<string, ProductMapEntry>, catalog?: readonly AccountantCatalogProduct[]): boolean {
  const charged = lines.filter(line => line.totalCents > 0);
  return charged.length > 0 && charged.every(line => {
    const link = links.get(productMapKey(line.category, line.productId.toLowerCase()));
    return !!link && link.status === "approved" && serviceChargeRowFor(line.category, link, catalog) !== null;
  });
}

/** Classificação fiscal de um item pelo vínculo APROVADO do produto; sem vínculo válido, o item bloqueia a nota. */
export function classifyNfceItem(item: Omit<NfcePreviewItem, "classification" | "blocks">, links: ReadonlyMap<string, ProductMapEntry>,
  catalog?: readonly AccountantCatalogProduct[]): NfcePreviewItem {
  const name = item.description || "sem nome";
  const where = CONSUMPTION_CATEGORY_LABELS[item.category].toLowerCase();
  const block = (code: NfceBlock["code"], message: string): NfceBlock =>
    ({ code, message, productId: item.productId, productName: name, href: gestaoPath(PRODUCTS_PATH) });
  const blocks: NfceBlock[] = [];
  if (!item.description) blocks.push(block("PRODUCT_CLASSIFICATION_INVALID", "Há um produto sem nome na conta. Corrija o nome no cardápio antes de emitir."));
  if (item.unitPriceCents === 0) blocks.push(block("PRODUCT_CLASSIFICATION_INVALID", `O produto "${name}" está na conta com preço zero. A nota não aceita item sem valor.`));
  const link = links.get(productMapKey(item.category, item.productId));
  if (!link || link.status !== "approved") {
    // a) produto sem vínculo aprovado: a frase é a da regra única; o link (href) leva a Fiscal > Produtos.
    blocks.push(block("PRODUCT_UNMAPPED", `${productUnlinkedMessage(name)} (${where}).`));
    return { ...item, classification: null, blocks };
  }
  const resolved = resolveClassification(item.category, item.productId, link, catalog);
  if (resolved.ok) return { ...item, classification: resolved.classification, blocks };
  if (resolved.reason === "pending")
    // b) produto aguardando a contabilidade.
    blocks.push(block("PRODUCT_PENDING_REVIEW", `${productAwaitingAccountantMessage(name)}.`));
  else if (resolved.reason === "service_charge")
    // Não deveria chegar aqui: a prévia separa antes os itens de serviço (splitServiceChargeItems).
    blocks.push(block("PRODUCT_CLASSIFICATION_INVALID", `O produto "${name}" é serviço (${resolved.catalogDescription}) e não entra como item da nota.`));
  else if (resolved.reason === "incomplete")
    blocks.push(block("PRODUCT_CLASSIFICATION_INVALID", `O produto "${name}" está vinculado a "${resolved.catalogDescription}", que está com a classificação fiscal incompleta.`));
  else
    blocks.push(block("PRODUCT_CLASSIFICATION_INVALID", `O vínculo do produto "${name}" (${where}) ficou desatualizado. Refaça o vínculo na tela de Produtos.`));
  return { ...item, classification: null, blocks };
}

/**
 * Rateio da taxa de serviço entre os itens do bar (modo "voutro"), proporcional ao valor de cada um.
 * A soma devolvida é sempre exatamente feeCents; a sobra de centavos vai para os maiores restos.
 */
export function allocateServiceFee(items: readonly { category: ConsumptionCategory; totalCents: number }[], feeCents: number): number[] {
  const shares = items.map(() => 0);
  if (feeCents <= 0) return shares;
  let eligible = items.map((item, index) => ({ index, weight: item.category === "pool_bar" ? item.totalCents : 0 })).filter(entry => entry.weight > 0);
  // A taxa só existe sobre o bar; se por algum motivo não houver item de bar, rateia por todos para o total fechar.
  if (!eligible.length) eligible = items.map((item, index) => ({ index, weight: item.totalCents })).filter(entry => entry.weight > 0);
  const totalWeight = eligible.reduce((sum, entry) => sum + entry.weight, 0);
  if (!totalWeight) throw new Error("NFCE_FEE_UNALLOCATABLE");
  let assigned = 0;
  const remainders = eligible.map(entry => {
    const exact = feeCents * entry.weight;
    shares[entry.index] = Math.floor(exact / totalWeight);
    assigned += shares[entry.index];
    return { index: entry.index, remainder: exact % totalWeight };
  }).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let extra = 0; extra < feeCents - assigned; extra += 1) shares[remainders[extra % remainders.length].index] += 1;
  return shares;
}

/**
 * Forma de pagamento da conta -> meio de pagamento da nota. O mapa é o do núcleo da NFC-e (./nfce/payments), para
 * a prévia, o hash e o XML usarem sempre o mesmo código. Forma desconhecida não vira nota.
 */
export function nfcePayment(method: string | null): { method: string | null; label: string; tPag: string | null; tpIntegra?: "2" } {
  const known = nfcePaymentForMethod(method);
  if (!known) return { method, label: method ? "Forma de pagamento não reconhecida" : "Forma de pagamento não registrada", tPag: null };
  return { method, ...known };
}
export function nfcePaymentInputs(payment: ReturnType<typeof nfcePayment>, amountCents: number): NfcePaymentInput[] {
  if (!payment.tPag) throw new Error("NFCE_PAYMENT_UNSUPPORTED");
  return [{ tPag: payment.tPag, amountCents, ...(payment.tpIntegra ? { tpIntegra: payment.tpIntegra } : {}) }];
}

/** Itens prontos (todos classificados) no formato guardado cifrado e no formato do núcleo da NFC-e. */
export function sealedNfceItems(items: readonly NfcePreviewItem[], serviceFeeMode: NfceServiceFeeMode, serviceFeeCents: number): NfceSealedItem[] {
  const shares = serviceFeeMode === "voutro" ? allocateServiceFee(items, serviceFeeCents) : items.map(() => 0);
  return items.map((item, index) => {
    if (!item.classification) throw new Error("NFCE_ITEM_UNCLASSIFIED");
    const { catalogDescription: _catalogDescription, ...fiscal } = item.classification;
    void _catalogDescription;
    return { lineNumber: item.lineNumber, category: item.category, productId: item.productId, description: item.description,
      quantity: item.quantity, unitPriceCents: item.unitPriceCents, totalCents: item.totalCents, ...fiscal,
      ...(shares[index] > 0 ? { otherCents: shares[index] } : {}) };
  });
}
export function nfceItemInputs(items: readonly NfceSealedItem[]): NfceItemInput[] {
  return items.map(item => ({
    code: nfceItemCode(item.category, item.productId), description: item.description, ncm: item.ncm, cest: item.cest, cfop: item.cfop,
    unit: item.unit, quantity: item.quantity, unitPriceCents: item.unitPriceCents, totalCents: item.totalCents,
    icmsOrigin: item.icmsOrigin, csosn: item.csosn, pisCst: item.pisCst, cofinsCst: item.cofinsCst,
    ...(item.otherCents ? { otherCents: item.otherCents } : {}),
  }));
}

/**
 * Impressão digital do que vai na nota: itens (com a classificação fiscal), taxa de serviço, valor e meio de
 * pagamento. Não entra o CPF do consumidor. Mudou qualquer coisa que a pessoa viu na conferência, muda o hash.
 */
export function nfceItemsHash(input: { accountId: string; items: readonly NfcePreviewItem[]; serviceFeeMode: NfceServiceFeeMode;
  serviceFeeCents: number; amountCents: number; tPag: string | null }): string {
  const canonical = {
    account: input.accountId.toLowerCase(),
    items: input.items.map(item => [item.category, item.productId, item.description, item.quantity, item.unitPriceCents, item.totalCents,
      item.classification ? [item.classification.catalogVersion, item.classification.catalogSourceRow, item.classification.unit,
        item.classification.ncm, item.classification.cest, item.classification.cfop, item.classification.icmsOrigin,
        item.classification.csosn, item.classification.pisCst, item.classification.cofinsCst] : null]),
    fee: [input.serviceFeeMode, input.serviceFeeCents], amount: input.amountCents, payment: input.tPag,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
