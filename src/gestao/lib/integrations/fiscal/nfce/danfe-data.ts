import type { DanfeNfceData, DanfeNfceItem, DanfeNfcePayment, ParseDanfeNfce } from "./types";
import { isValidAccessKey } from "./access-key";
import { at, childElements, onlyChild, parseXml, textAt } from "./dom";
import { nfcePaymentLabel } from "./payments";
import { NFE_NS, decimalToCents } from "./text";
import { HOMOLOGATION_RECIPIENT_TEXT } from "./xml";

const fail = (): never => { throw new Error("NFCE_DANFE_INVALID"); };

function cents(value: string, required = true): number {
  if (!value && !required) return 0;
  const exact = decimalToCents(value);
  if (exact !== null) return exact;
  // vUnCom aceita até 10 casas; para impressão basta o centavo mais próximo.
  const number = Number(value);
  return /^\d{1,13}(\.\d{1,10})?$/.test(value) && Number.isFinite(number) ? Math.round(number * 100) : fail();
}

/**
 * Dados do DANFE tirados SOMENTE do XML guardado: o nfeProc (NFe + protNFe) ou, na falta dele, a NFe assinada.
 * Sem protocolo de autorização válido para a mesma chave, `protocol` fica null e o DANFE avisa que não vale como nota.
 */
export const parseDanfeNfce: ParseDanfeNfce = (nfeProcXml, options): DanfeNfceData => {
  const root = parseXml(nfeProcXml)?.documentElement;
  if (!root || root.namespaceURI !== NFE_NS || (root.localName !== "nfeProc" && root.localName !== "NFe")) return fail();
  const nfe = root.localName === "nfeProc" ? onlyChild(root, "NFe") : root;
  const info = onlyChild(nfe, "infNFe");
  if (!nfe || !info) return fail();
  const accessKey = (info.getAttribute("Id") ?? "").replace(/^NFe/, "");
  const tpAmb = textAt(info, "ide/tpAmb");
  const series = Number(textAt(info, "ide/serie"));
  const number = Number(textAt(info, "ide/nNF"));
  if (!isValidAccessKey(accessKey) || textAt(info, "ide/mod") !== "65" || !["1", "2"].includes(tpAmb)
    || !/^\d{1,3}$/.test(textAt(info, "ide/serie")) || !/^\d{1,9}$/.test(textAt(info, "ide/nNF")) || number < 1 || !textAt(info, "ide/dhEmi")) return fail();

  const emit = onlyChild(info, "emit");
  const address = onlyChild(emit, "enderEmit");
  if (!emit || !address || !/^\d{14}$/.test(textAt(emit, "CNPJ")) || !textAt(emit, "xNome")) return fail();
  const fone = textAt(address, "fone");

  const details = childElements(info, "det");
  if (!details.length) return fail();
  const items: DanfeNfceItem[] = details.map((detail, index) => {
    const product = onlyChild(detail, "prod");
    const quantity = Number(textAt(product, "qCom"));
    if (!product || !textAt(product, "xProd") || !Number.isFinite(quantity) || quantity <= 0) return fail();
    return {
      lineNumber: Number(detail.getAttribute("nItem")) || index + 1, code: textAt(product, "cProd"), description: textAt(product, "xProd"), quantity,
      unit: textAt(product, "uCom"), unitPriceCents: cents(textAt(product, "vUnCom")), totalCents: cents(textAt(product, "vProd")),
    };
  });

  const totals = at(info, "total/ICMSTot");
  if (!totals) return fail();
  const payment = onlyChild(info, "pag");
  const payments: DanfeNfcePayment[] = payment ? childElements(payment, "detPag").map(entry => {
    const tPag = textAt(entry, "tPag");
    return { tPag, label: nfcePaymentLabel(tPag), amountCents: cents(textAt(entry, "vPag")) };
  }) : [];
  if (!payments.length) return fail();

  const supplement = onlyChild(nfe, "infNFeSupl");
  const qrCodeUrl = textAt(supplement, "qrCode");
  const urlChave = textAt(supplement, "urlChave");
  if (!/^https?:\/\/\S+$/.test(qrCodeUrl) || !urlChave) return fail();

  // O protocolo só vale se for desta chave e disser "autorizado" (100 ou 150).
  const protocolInfo = root.localName === "nfeProc" ? at(root, "protNFe/infProt") : null;
  const authorized = !!protocolInfo && textAt(protocolInfo, "chNFe") === accessKey && ["100", "150"].includes(textAt(protocolInfo, "cStat")) && /^\d{15}$/.test(textAt(protocolInfo, "nProt"));
  const consumerCpf = textAt(info, "dest/CPF");
  const consumerCnpj = textAt(info, "dest/CNPJ");
  // Em nota de teste o xNome é o texto oficial do ambiente de teste, que não é nome de ninguém.
  const consumerName = textAt(info, "dest/xNome");
  const identified = /^\d{11}$/.test(consumerCpf) || /^\d{14}$/.test(consumerCnpj);
  const additionalInfo = textAt(info, "infAdic/infCpl");

  return {
    environment: tpAmb === "1" ? "production" : "homologation",
    emitter: {
      cnpj: textAt(emit, "CNPJ"), xNome: textAt(emit, "xNome"), xFant: textAt(emit, "xFant"), xLgr: textAt(address, "xLgr"), nro: textAt(address, "nro"),
      xBairro: textAt(address, "xBairro"), cMun: textAt(address, "cMun"), xMun: textAt(address, "xMun"), UF: textAt(address, "UF"), CEP: textAt(address, "CEP"),
      IE: textAt(emit, "IE"), CRT: textAt(emit, "CRT"), ...(fone ? { fone } : {}),
    },
    series, number, accessKey, issuedAt: textAt(info, "ide/dhEmi"), items,
    productsCents: cents(textAt(totals, "vProd")), otherCents: cents(textAt(totals, "vOutro"), false), discountCents: cents(textAt(totals, "vDesc"), false),
    totalCents: cents(textAt(totals, "vNF")), payments, changeCents: cents(textAt(payment, "vTroco"), false),
    consumerCpf: /^\d{11}$/.test(consumerCpf) ? consumerCpf : null,
    consumerCnpj: /^\d{14}$/.test(consumerCnpj) ? consumerCnpj : null,
    consumerName: identified && consumerName && consumerName !== HOMOLOGATION_RECIPIENT_TEXT ? consumerName : null,
    protocol: authorized ? textAt(protocolInfo, "nProt") : null, authorizedAt: authorized ? textAt(protocolInfo, "dhRecbto") || null : null,
    qrCodeUrl, urlChave, cancelled: options?.cancelled === true, additionalInfo: additionalInfo || null,
  };
};
