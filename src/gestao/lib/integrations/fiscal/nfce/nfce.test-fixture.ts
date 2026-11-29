import { SYNTHETIC_CNPJ, syntheticCertificate } from "../certificate.test-fixture";
import type { NfceBuildInput, NfceCertificate, NfceEmitter, NfceItemInput } from "./types";

/** Tudo sintético: empresa, endereço, inscrição, CSC, CPF e produtos não pertencem a ninguém. */
export const NFE = "http://www.portalfiscal.inf.br/nfe";
export const SYNTHETIC_CSC = "12345678-1234-1234-1234-123456789abc";
/** CPF de exemplo clássico da explicação do dígito verificador (111.444.777-35); não identifica ninguém. */
export const SYNTHETIC_CPF = "11144477735";
export const URL_QR = "https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx";
export const URL_CHAVE = "www.set.rn.gov.br/nfce/consulta";

export const syntheticEmitter: NfceEmitter = {
  cnpj: SYNTHETIC_CNPJ, xNome: "EMPRESA SINTETICA DE HOSPEDAGEM LTDA", xFant: "Pousada Sintética", xLgr: "Rua das Gaivotas", nro: "100",
  xBairro: "Centro", cMun: "2414209", xMun: "TIBAU DO SUL", UF: "RN", CEP: "59178000", IE: "200000001", CRT: "1",
};

/** Um item de cada grupo tributário do catálogo contábil: ICMSSN500 + PISNT e ICMSSN102 + PISOutr. */
export const waterItem: NfceItemInput = {
  code: "MB-AGUA", description: "Água mineral sem gás 500 ml", ncm: "22011000", cest: "0300504", cfop: "5405", unit: "UN",
  quantity: 2, unitPriceCents: 500, totalCents: 1000, icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04",
};
export const drinkItem: NfceItemInput = {
  code: "PB-CAIPIRINHA", description: "Caipirinha de limão", ncm: "22089000", cest: "0200400", cfop: "5101", unit: "COPO",
  quantity: 3, unitPriceCents: 2890, totalCents: 8670, icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49",
};
export const snackItem: NfceItemInput = {
  code: "PB-ISCA", description: "Isca de peixe", ncm: "16041900", cest: null, cfop: "5101", unit: "PORC",
  quantity: 1, unitPriceCents: 6500, totalCents: 6500, icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49",
};

export function buildInput(overrides: Partial<NfceBuildInput> = {}): NfceBuildInput {
  return {
    environment: "homologation", emitter: syntheticEmitter, series: 1, number: 7, issuedAt: new Date("2026-11-29T15:00:00Z"), cNF: "48291735",
    items: [waterItem, drinkItem, snackItem], payments: [{ tPag: "17", amountCents: 16170, tpIntegra: "2" }],
    qr: { version: "3", urlQr: URL_QR }, urlChave: URL_CHAVE, ...overrides,
  };
}

/** Certificado autoassinado gerado na hora, com o CNPJ sintético no titular. */
export function syntheticNfceCertificate(cnpj: string = SYNTHETIC_CNPJ): NfceCertificate {
  const generated = syntheticCertificate(cnpj);
  return { pfx: Buffer.from(generated.base64, "base64"), passphrase: generated.passphrase, cnpj };
}

export const soap = (body: string) => `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><soap:Body><nfeResultMsg xmlns="${NFE}/wsdl/NFeAutorizacao4">${body}</nfeResultMsg></soap:Body></soap:Envelope>`;

export type ProtOptions = { accessKey: string; tpAmb?: string; cStat?: string; xMotivo?: string; nProt?: string | null; digVal?: string | null; dhRecbto?: string };
export function protNFe(options: ProtOptions): string {
  const { accessKey, tpAmb = "2", cStat = "100", xMotivo = "Autorizado o uso da NF-e", nProt = "324260000000123", digVal = null, dhRecbto = "2026-11-29T12:00:04-03:00" } = options;
  return `<protNFe versao="4.00"><infProt><tpAmb>${tpAmb}</tpAmb><verAplic>SVRSnfce202611081030</verAplic><chNFe>${accessKey}</chNFe><dhRecbto>${dhRecbto}</dhRecbto>`
    + `${nProt ? `<nProt>${nProt}</nProt>` : ""}${digVal ? `<digVal>${digVal}</digVal>` : ""}<cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo></infProt></protNFe>`;
}

/** Resposta síncrona de NFeAutorizacao4 como o SVRS devolve: retEnviNFe (lote) + protNFe (nota). */
export function authorizationResponse(options: { lot?: { cStat: string; xMotivo: string }; tpAmb?: string; prot?: ProtOptions | null }): string {
  const { lot = { cStat: "104", xMotivo: "Lote processado" }, tpAmb = "2", prot = null } = options;
  return soap(`<retEnviNFe xmlns="${NFE}" versao="4.00"><tpAmb>${tpAmb}</tpAmb><verAplic>SVRSnfce202611081030</verAplic><cStat>${lot.cStat}</cStat><xMotivo>${lot.xMotivo}</xMotivo>`
    + `<cUF>24</cUF><dhRecbto>2026-11-29T12:00:04-03:00</dhRecbto>${prot ? protNFe({ tpAmb, ...prot }) : ""}</retEnviNFe>`);
}

export function queryResponse(options: { accessKey?: string | null; tpAmb?: string; cStat: string; xMotivo: string; prot?: ProtOptions | null; extra?: string }): string {
  const { accessKey = null, tpAmb = "2", cStat, xMotivo, prot = null, extra = "" } = options;
  return soap(`<retConsSitNFe xmlns="${NFE}" versao="4.00"><tpAmb>${tpAmb}</tpAmb><verAplic>SVRSnfce202611081030</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><cUF>24</cUF>`
    + `<dhRecbto>2026-11-29T12:10:00-03:00</dhRecbto>${accessKey ? `<chNFe>${accessKey}</chNFe>` : ""}${prot ? protNFe({ tpAmb, ...prot }) : ""}${extra}</retConsSitNFe>`);
}

export function statusResponse(cStat: string, xMotivo: string, tpAmb = "2"): string {
  return soap(`<retConsStatServ xmlns="${NFE}" versao="4.00"><tpAmb>${tpAmb}</tpAmb><verAplic>SVRSnfce202611081030</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><cUF>24</cUF>`
    + `<dhRecbto>2026-11-29T12:00:00-03:00</dhRecbto><tMed>1</tMed></retConsStatServ>`);
}

export function retEvento(options: { accessKey: string; tpAmb?: string; cStat?: string; xMotivo?: string; nProt?: string | null; sequence?: number }): string {
  const { accessKey, tpAmb = "2", cStat = "135", xMotivo = "Evento registrado e vinculado a NF-e", nProt = "324260000000456", sequence = 1 } = options;
  return `<retEvento versao="1.00"><infEvento><tpAmb>${tpAmb}</tpAmb><verAplic>SVRSnfce202611081030</verAplic><cOrgao>24</cOrgao><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo>`
    + `<chNFe>${accessKey}</chNFe><tpEvento>110111</tpEvento><xEvento>Cancelamento registrado</xEvento><nSeqEvento>${sequence}</nSeqEvento>`
    + `<dhRegEvento>2026-11-29T12:20:00-03:00</dhRegEvento>${nProt ? `<nProt>${nProt}</nProt>` : ""}</infEvento></retEvento>`;
}

export function cancelResponse(options: { lot?: { cStat: string; xMotivo: string }; tpAmb?: string; event?: Parameters<typeof retEvento>[0] | null }): string {
  const { lot = { cStat: "128", xMotivo: "Lote de Evento Processado" }, tpAmb = "2", event = null } = options;
  return soap(`<retEnvEvento xmlns="${NFE}" versao="1.00"><idLote>1</idLote><tpAmb>${tpAmb}</tpAmb><verAplic>SVRSnfce202611081030</verAplic><cOrgao>24</cOrgao>`
    + `<cStat>${lot.cStat}</cStat><xMotivo>${lot.xMotivo}</xMotivo>${event ? retEvento({ tpAmb, ...event }) : ""}</retEnvEvento>`);
}
