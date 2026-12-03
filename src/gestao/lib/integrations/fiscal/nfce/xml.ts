import type { BuildNfceXml, NfceBuildInput, NfceEmitter, NfceItemInput, NfcePaymentInput } from "./types";
import { buildAccessKey, isAcceptableCNF, randomCNF } from "./access-key";
import { NFCE_CARD_GROUP_TPAG, NFCE_SUPPORTED_TPAG } from "./payments";
import { buildQrCodeUrl } from "./qr";
import { NFE_NS, brasiliaIso, centsToDecimal, escapeXml, fiscalText, isValidCnpjDigits, isValidCpf, lineTotalCents, onlyDigits, quantityToDecimal } from "./text";

/** Textos oficiais do ambiente de homologação (MOC NF-e 4.00). */
export const HOMOLOGATION_ITEM_TEXT = "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
export const HOMOLOGATION_RECIPIENT_TEXT = "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
export const NFCE_DEFAULT_SOFTWARE_VERSION = "VilaCorada-Gestao-1";
export const NFCE_MAX_ITEMS = 990;

/** CSOSN que cabem no grupo ICMSSN102 (só origem e CSOSN). */
const ICMSSN102_CSOSN = new Set(["102", "103", "300", "400"]);
const PIS_COFINS_NT = new Set(["04", "05", "06", "07", "08", "09"]);
const PIS_COFINS_OUTR_ZERO = new Set(["49", "99"]);

const tag = (name: string, value: string) => `<${name}>${escapeXml(value)}</${name}>`;

/**
 * Problemas do cadastro do emitente (FISCAL_NFCE_EMITTER_JSON + FISCAL_CNPJ), em português simples.
 * Lista vazia = pronto para emitir. Este emissor só fala com o autorizador do RN (SVRS).
 */
export function nfceEmitterProblems(emitter: Partial<Record<keyof NfceEmitter, unknown>> | null | undefined): string[] {
  const problems: string[] = [];
  const text = (key: keyof NfceEmitter) => (typeof emitter?.[key] === "string" ? (emitter[key] as string) : "");
  const required = (key: keyof NfceEmitter, label: string, max: number) => {
    const clean = fiscalText(text(key), 1000);
    if (!clean || clean.length > max) problems.push(`${label}: preencha com até ${max} caracteres.`);
  };
  if (!emitter || typeof emitter !== "object") return ["Os dados da empresa para a nota de consumo não foram informados."];
  if (!isValidCnpjDigits(text("cnpj"))) problems.push("CNPJ da empresa: informe os 14 números, sem pontos.");
  required("xNome", "Razão social (xNome)", 60);
  required("xFant", "Nome fantasia (xFant)", 60);
  required("xLgr", "Rua ou avenida (xLgr)", 60);
  required("nro", "Número do endereço (nro)", 60);
  required("xBairro", "Bairro (xBairro)", 60);
  required("xMun", "Cidade (xMun)", 60);
  if (!/^24\d{5}$/.test(text("cMun"))) problems.push("Código da cidade (cMun): informe os 7 números do IBGE de uma cidade do Rio Grande do Norte.");
  if (text("UF") !== "RN") problems.push("Estado (UF): este sistema só emite nota de consumo pelo Rio Grande do Norte (RN).");
  if (!/^\d{8}$/.test(text("CEP"))) problems.push("CEP: informe os 8 números, sem traço.");
  if (!/^\d{2,14}$/.test(text("IE"))) problems.push("Inscrição estadual (IE): informe só os números.");
  if (!["1", "4"].includes(text("CRT"))) problems.push("Regime tributário (CRT): este sistema só emite pelo Simples Nacional (1) ou MEI (4).");
  if (emitter.fone !== undefined && emitter.fone !== null && emitter.fone !== "" && !/^\d{6,14}$/.test(text("fone"))) problems.push("Telefone (fone): informe só os números, com DDD.");
  return problems;
}

function emitterXml(emitter: NfceEmitter): string {
  if (nfceEmitterProblems(emitter).length) throw new Error("NFCE_EMITTER_INVALID");
  return `<emit>${tag("CNPJ", emitter.cnpj)}${tag("xNome", fiscalText(emitter.xNome, 60))}${tag("xFant", fiscalText(emitter.xFant, 60))}`
    + `<enderEmit>${tag("xLgr", fiscalText(emitter.xLgr, 60))}${tag("nro", fiscalText(emitter.nro, 60))}${tag("xBairro", fiscalText(emitter.xBairro, 60))}`
    + `${tag("cMun", emitter.cMun)}${tag("xMun", fiscalText(emitter.xMun, 60))}${tag("UF", emitter.UF)}${tag("CEP", emitter.CEP)}<cPais>1058</cPais><xPais>BRASIL</xPais>`
    + `${emitter.fone ? tag("fone", emitter.fone) : ""}</enderEmit>${tag("IE", emitter.IE)}${tag("CRT", emitter.CRT)}</emit>`;
}

function icmsXml(item: NfceItemInput): string {
  if (!/^[0-8]$/.test(item.icmsOrigin)) throw new Error("NFCE_ITEM_ICMS_ORIGIN_INVALID");
  const body = `<orig>${item.icmsOrigin}</orig><CSOSN>${item.csosn}</CSOSN>`;
  if (ICMSSN102_CSOSN.has(item.csosn)) return `<ICMS><ICMSSN102>${body}</ICMSSN102></ICMS>`;
  if (item.csosn === "500") return `<ICMS><ICMSSN500>${body}</ICMSSN500></ICMS>`;
  // 101, 201, 202 e 900 pedem alíquota e base que o catálogo contábil não traz.
  throw new Error("NFCE_ITEM_CSOSN_UNSUPPORTED");
}

function contributionXml(kind: "PIS" | "COFINS", cst: string): string {
  if (PIS_COFINS_NT.has(cst)) return `<${kind}><${kind}NT><CST>${cst}</CST></${kind}NT></${kind}>`;
  if (PIS_COFINS_OUTR_ZERO.has(cst)) return `<${kind}><${kind}Outr><CST>${cst}</CST><vBC>0.00</vBC><p${kind}>0.00</p${kind}><v${kind}>0.00</v${kind}></${kind}Outr></${kind}>`;
  // Qualquer outro CST tem imposto a calcular: sem alíquota aprovada pela contabilidade, não se emite.
  throw new Error(`NFCE_ITEM_${kind}_CST_UNSUPPORTED`);
}

function itemXml(item: NfceItemInput, index: number, homologation: boolean): { xml: string; totalCents: number; otherCents: number } {
  const code = fiscalText(item.code ?? "", 60);
  const realDescription = fiscalText(item.description ?? "", 120);
  const description = index === 0 && homologation ? HOMOLOGATION_ITEM_TEXT : realDescription;
  const unit = fiscalText(item.unit ?? "", 6);
  if (!code || /\s/.test(code)) throw new Error("NFCE_ITEM_CODE_INVALID");
  if (!realDescription) throw new Error("NFCE_ITEM_DESCRIPTION_INVALID");
  if (!unit) throw new Error("NFCE_ITEM_UNIT_INVALID");
  if (!/^\d{8}$/.test(item.ncm)) throw new Error("NFCE_ITEM_NCM_INVALID");
  if (item.cest !== null && item.cest !== "" && !/^\d{7}$/.test(item.cest)) throw new Error("NFCE_ITEM_CEST_INVALID");
  if (item.csosn === "500" && !item.cest) throw new Error("NFCE_ITEM_CEST_REQUIRED");
  if (!/^5\d{3}$/.test(item.cfop)) throw new Error("NFCE_ITEM_CFOP_INVALID");
  const totalCents = lineTotalCents(item.quantity, item.unitPriceCents);
  if (item.totalCents !== totalCents || totalCents < 1) throw new Error("NFCE_ITEM_TOTAL_INVALID");
  const otherCents = item.otherCents ?? 0;
  if (!Number.isSafeInteger(otherCents) || otherCents < 0) throw new Error("NFCE_ITEM_OTHER_INVALID");
  const quantity = quantityToDecimal(item.quantity);
  const unitPrice = centsToDecimal(item.unitPriceCents);
  const xml = `<det nItem="${index + 1}"><prod>${tag("cProd", code)}<cEAN>SEM GTIN</cEAN>${tag("xProd", description)}<NCM>${item.ncm}</NCM>`
    + `${item.cest ? `<CEST>${item.cest}</CEST>` : ""}<CFOP>${item.cfop}</CFOP>${tag("uCom", unit)}<qCom>${quantity}</qCom><vUnCom>${unitPrice}</vUnCom>`
    + `<vProd>${centsToDecimal(totalCents)}</vProd><cEANTrib>SEM GTIN</cEANTrib>${tag("uTrib", unit)}<qTrib>${quantity}</qTrib><vUnTrib>${unitPrice}</vUnTrib>`
    + `${otherCents > 0 ? `<vOutro>${centsToDecimal(otherCents)}</vOutro>` : ""}<indTot>1</indTot></prod>`
    + `<imposto>${icmsXml(item)}${contributionXml("PIS", item.pisCst)}${contributionXml("COFINS", item.cofinsCst)}</imposto></det>`;
  return { xml, totalCents, otherCents };
}

function paymentXml(payment: NfcePaymentInput): string {
  if (!NFCE_SUPPORTED_TPAG.has(payment.tPag)) throw new Error("NFCE_PAYMENT_TYPE_UNSUPPORTED");
  if (!Number.isSafeInteger(payment.amountCents) || payment.amountCents < 1) throw new Error("NFCE_PAYMENT_AMOUNT_INVALID");
  let card = "";
  if (NFCE_CARD_GROUP_TPAG.has(payment.tPag)) {
    // tpIntegra=1 (integrado) exigiria CNPJ da credenciadora e código de autorização, que este sistema não tem.
    if (payment.tpIntegra !== undefined && payment.tpIntegra !== "2") throw new Error("NFCE_PAYMENT_INTEGRATION_UNSUPPORTED");
    card = "<card><tpIntegra>2</tpIntegra></card>";
  }
  return `<detPag><tPag>${payment.tPag}</tPag><vPag>${centsToDecimal(payment.amountCents)}</vPag>${card}</detPag>`;
}

/**
 * <dest> da NFC-e: o cliente que pediu CPF ou CNPJ na nota. Sem documento, não existe <dest> (nota sem identificação).
 * Ordem do leiaute NF-e 4.00: CNPJ ou CPF, xNome, indIEDest. indIEDest=9 = não contribuinte, o único valor que a
 * NFC-e aceita, também para empresa. xNome é opcional com CPF e obrigatório com CNPJ (nota para empresa sem a razão
 * social não é montada). Em homologação o nome é sempre o texto oficial do ambiente de teste.
 */
function recipientXml(input: Pick<NfceBuildInput, "consumerCpf" | "consumerDocument" | "consumerName" | "consumerEmail">, homologation: boolean): string {
  const blank = (value: unknown) => value === undefined || value === null || value === "";
  const cpf = blank(input.consumerCpf) ? null : onlyDigits(input.consumerCpf);
  if (cpf !== null && !isValidCpf(cpf)) throw new Error("NFCE_CONSUMER_CPF_INVALID");
  const informed = blank(input.consumerDocument) ? null : onlyDigits(input.consumerDocument);
  if (informed !== null && !isValidCpf(informed) && !isValidCnpjDigits(informed)) throw new Error("NFCE_CONSUMER_DOCUMENT_INVALID");
  // Os dois campos juntos só valem quando dizem o mesmo documento: na dúvida de qual usar, nada é montado.
  if (cpf !== null && informed !== null && cpf !== informed) throw new Error("NFCE_CONSUMER_DOCUMENT_INVALID");
  const document = informed ?? cpf;
  let name = "";
  if (!blank(input.consumerName)) {
    if (typeof input.consumerName !== "string") throw new Error("NFCE_CONSUMER_NAME_INVALID");
    name = fiscalText(input.consumerName, 1000);
    // xNome tem de 2 a 60 caracteres; nome maior é recusado (nunca cortado em silêncio) e nome sem documento não existe no leiaute.
    if (name.length < 2 || name.length > 60 || document === null) throw new Error("NFCE_CONSUMER_NAME_INVALID");
  }
  let email = "";
  if (!blank(input.consumerEmail)) {
    if (typeof input.consumerEmail !== "string") throw new Error("NFCE_CONSUMER_EMAIL_INVALID");
    email = input.consumerEmail.trim();
    // email (TString 1-60 no leiaute): sem espaço, com @ e ponto, e só junto com o documento.
    if (email.length > 60 || !/^[^\s@<>&"']+@[^\s@<>&"']+\.[^\s@<>&"']+$/.test(email) || document === null) throw new Error("NFCE_CONSUMER_EMAIL_INVALID");
  }
  if (document === null) return "";
  const xNome = homologation ? HOMOLOGATION_RECIPIENT_TEXT : name;
  if (document.length === 14 && !xNome) throw new Error("NFCE_CONSUMER_NAME_REQUIRED");
  // Ordem do leiaute: ... indIEDest, IE, ISUF, IM, email. O e-mail é o último filho de <dest>.
  return `<dest>${document.length === 14 ? `<CNPJ>${document}</CNPJ>` : `<CPF>${document}</CPF>`}${xNome ? tag("xNome", xNome) : ""}<indIEDest>9</indIEDest>${email ? tag("email", email) : ""}</dest>`;
}

function additionalInfoXml(value: string | null | undefined): string {
  if (value === undefined || value === null || value === "") return "";
  const text = fiscalText(value, 500);
  // Trava contra dado pessoal: e-mail ou número longo (CPF, telefone, cartão) não entram na nota.
  if (!text || /@/.test(text) || /\d{11,}/.test(text.replace(/[.\-/ ]/g, ""))) throw new Error("NFCE_ADDITIONAL_INFO_INVALID");
  return `<infAdic>${tag("infCpl", text)}</infAdic>`;
}

/** Endereço de consulta por chave (urlChave). O RN só aceitou o valor SEM http(s):// (rejeição 878 com o esquema). */
export function assertUrlChave(urlChave: string): string {
  if (typeof urlChave !== "string" || urlChave.length < 21 || urlChave.length > 85
    || !/^(https?:\/\/)?[A-Za-z0-9.-]+(?::\d{1,5})?(\/[A-Za-z0-9._~\-/]*)?$/.test(urlChave)) throw new Error("NFCE_URL_CHAVE_INVALID");
  return urlChave;
}

/**
 * <NFe> modelo 65, NF-e 4.00, ainda sem infNFeSupl e sem assinatura, numa linha só.
 * A ordem das tags é a do leiaute (e a do XML autorizado em homologação): ide, emit, dest?, det+, total, transp, pag, infAdic?.
 * dest só existe quando o cliente pediu CPF ou CNPJ na nota (ver recipientXml); sem documento, o XML não muda em nada.
 * vProd de cada item = arredondamento de qCom x vUnCom; vNF = soma de vProd + soma de vOutro; a soma dos pagamentos tem de ser vNF.
 */
export const buildNfceXml: BuildNfceXml = input => {
  const homologation = input.environment === "homologation";
  if (!homologation && input.environment !== "production") throw new Error("NFCE_ENVIRONMENT_INVALID");
  if (!Number.isSafeInteger(input.series) || input.series < 0 || input.series > 889) throw new Error("NFCE_SERIES_INVALID");
  if (!Number.isSafeInteger(input.number) || input.number < 1 || input.number > 999_999_999) throw new Error("NFCE_NUMBER_INVALID");
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > NFCE_MAX_ITEMS) throw new Error("NFCE_ITEMS_INVALID");
  if (!Array.isArray(input.payments) || input.payments.length < 1 || input.payments.length > 100) throw new Error("NFCE_PAYMENTS_INVALID");
  assertUrlChave(input.urlChave);
  const emit = emitterXml(input.emitter);
  const cNF = input.cNF ?? randomCNF(input.number);
  if (!isAcceptableCNF(cNF, input.number)) throw new Error("NFCE_CNF_INVALID");
  const softwareVersion = fiscalText(input.softwareVersion ?? NFCE_DEFAULT_SOFTWARE_VERSION, 20);
  if (!softwareVersion) throw new Error("NFCE_SOFTWARE_VERSION_INVALID");
  const cUF = input.emitter.cMun.slice(0, 2);
  const accessKey = buildAccessKey({ cUF, issuedAt: input.issuedAt, cnpj: input.emitter.cnpj, model: "65", series: input.series, number: input.number, tpEmis: "1", cNF });
  // Falha cedo se a configuração do QR Code não serve: o texto em si só entra depois da assinatura (appendSupplement).
  buildQrCodeUrl({ accessKey, environment: input.environment, qr: input.qr });

  const dest = recipientXml(input, homologation);

  const items = input.items.map((item, index) => itemXml(item, index, homologation));
  const productsCents = items.reduce((sum, item) => sum + item.totalCents, 0);
  const otherCents = items.reduce((sum, item) => sum + item.otherCents, 0);
  const totalCents = productsCents + otherCents;
  const paidCents = input.payments.reduce((sum, payment) => sum + payment.amountCents, 0);
  // Sem troco e sem pagamento parcial: o que foi pago na nota é exatamente o valor da nota.
  if (paidCents !== totalCents) throw new Error("NFCE_PAYMENT_TOTAL_INVALID");

  const ide = `<ide><cUF>${cUF}</cUF><cNF>${cNF}</cNF><natOp>VENDA DE MERCADORIA</natOp><mod>65</mod><serie>${input.series}</serie><nNF>${input.number}</nNF>`
    + `<dhEmi>${brasiliaIso(input.issuedAt)}</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>${input.emitter.cMun}</cMunFG><tpImp>4</tpImp><tpEmis>1</tpEmis>`
    + `<cDV>${accessKey[43]}</cDV><tpAmb>${homologation ? "2" : "1"}</tpAmb><finNFe>1</finNFe><indFinal>1</indFinal><indPres>1</indPres><procEmi>0</procEmi>${tag("verProc", softwareVersion)}</ide>`;
  const total = `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet>`
    + `<vProd>${centsToDecimal(productsCents)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS>`
    + `<vOutro>${centsToDecimal(otherCents)}</vOutro><vNF>${centsToDecimal(totalCents)}</vNF></ICMSTot></total>`;
  const xml = `<NFe xmlns="${NFE_NS}"><infNFe versao="4.00" Id="NFe${accessKey}">${ide}${emit}${dest}${items.map(item => item.xml).join("")}${total}`
    + `<transp><modFrete>9</modFrete></transp><pag>${input.payments.map(paymentXml).join("")}</pag>${additionalInfoXml(input.additionalInfo)}</infNFe></NFe>`;
  return { xml, accessKey };
};
