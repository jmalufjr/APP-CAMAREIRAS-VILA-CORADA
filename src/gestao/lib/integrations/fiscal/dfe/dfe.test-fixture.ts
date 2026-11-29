import { gzipSync } from "node:zlib";
import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ } from "../certificate.test-fixture";

/** XMLs sintéticos da Distribuição DFe. Nenhum CNPJ, nome, chave ou valor aqui pertence a alguém de verdade. */

export const COMPANY = SYNTHETIC_CNPJ;
export const SUPPLIER = OTHER_SYNTHETIC_CNPJ;
export const CARRIER = "11555666000122";
const NFE = "http://www.portalfiscal.inf.br/nfe";
const CTE = "http://www.portalfiscal.inf.br/cte";

/** Chave de 44 dígitos no formato oficial (UF 24, mês 11/2026). O dígito final não é conferido pela coleta. */
export function accessKey(model: "55" | "57" | "67", number: number, issuer = SUPPLIER, series = 1): string {
  return `242611${issuer}${model}${String(series).padStart(3, "0")}${String(number).padStart(9, "0")}1${String(number).padStart(8, "0")}0`;
}
export const nsu = (value: number) => String(value).padStart(15, "0");
export const zip = (xml: string) => gzipSync(Buffer.from(xml, "utf8")).toString("base64");

export function resNFe(key: string, options: { situation?: string; amount?: string; issuedAt?: string } = {}): string {
  return `<resNFe xmlns="${NFE}" versao="1.01"><chNFe>${key}</chNFe><CNPJ>${SUPPLIER}</CNPJ><xNome>FORNECEDOR SINTETICO LTDA</xNome>`
    + `<IE>123456789</IE><dhEmi>${options.issuedAt ?? "2026-11-20T10:15:00-03:00"}</dhEmi><tpNF>1</tpNF><vNF>${options.amount ?? "1234.56"}</vNF>`
    + `<digVal>AAAA</digVal><dhRecbto>2026-11-20T10:16:00-03:00</dhRecbto><nProt>124260000000001</nProt><cSitNFe>${options.situation ?? "1"}</cSitNFe></resNFe>`;
}

export function procNFe(key: string, options: { protocolStatus?: string; recipient?: string; carrier?: string; items?: number } = {}): string {
  const items = Array.from({ length: options.items ?? 2 }, (_, index) =>
    `<det nItem="${index + 1}"><prod><cProd>P${index + 1}</cProd><cEAN>SEM GTIN</cEAN><xProd>PRODUTO SINTETICO ${index + 1} ÁGUA</xProd><NCM>22011000</NCM>`
    + `<CFOP>5102</CFOP><uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>10.5000000000</vUnCom><vProd>21.00</vProd></prod><imposto/></det>`).join("");
  return `<nfeProc xmlns="${NFE}" versao="4.00"><NFe><infNFe Id="NFe${key}" versao="4.00">`
    + `<ide><cUF>24</cUF><natOp>VENDA DE MERCADORIA</natOp><mod>55</mod><serie>${Number(key.slice(22, 25))}</serie><nNF>${Number(key.slice(25, 34))}</nNF>`
    + `<dhEmi>2026-11-21T08:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>`
    + `<emit><CNPJ>${SUPPLIER}</CNPJ><xNome>FORNECEDOR SINTETICO LTDA</xNome><enderEmit><xLgr>RUA UM</xLgr><nro>10</nro><xBairro>CENTRO</xBairro>`
    + `<xMun>NATAL</xMun><UF>RN</UF><CEP>59000000</CEP></enderEmit><IE>123456789</IE></emit>`
    + `<dest><CNPJ>${options.recipient ?? COMPANY}</CNPJ><xNome>EMPRESA SINTETICA</xNome><enderDest><xLgr>RUA DOIS</xLgr><nro>20</nro><xBairro>PRAIA</xBairro>`
    + `<xMun>PARNAMIRIM</xMun><UF>RN</UF><CEP>59140000</CEP></enderDest></dest>`
    + items
    + `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vST>0.00</vST><vProd>42.00</vProd><vFrete>5.00</vFrete><vSeg>0.00</vSeg>`
    + `<vDesc>1.00</vDesc><vIPI>0.00</vIPI><vOutro>0.00</vOutro><vNF>46.00</vNF></ICMSTot></total>`
    + `<transp><modFrete>0</modFrete>${options.carrier ? `<transporta><CNPJ>${options.carrier}</CNPJ><xNome>TRANSPORTE SINTETICO</xNome></transporta>` : ""}</transp>`
    + `<cobr><dup><nDup>001</nDup><dVenc>2026-12-21</dVenc><vDup>46.00</vDup></dup></cobr>`
    + `<infAdic><infCpl>PEDIDO SINTETICO 77</infCpl></infAdic></infNFe></NFe>`
    + `<protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${key}</chNFe><dhRecbto>2026-11-21T08:01:00-03:00</dhRecbto>`
    + `<nProt>124260000000002</nProt><cStat>${options.protocolStatus ?? "100"}</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;
}

export function resEvento(key: string, type = "110111", description = "Cancelamento"): string {
  return `<resEvento xmlns="${NFE}" versao="1.01"><cOrgao>24</cOrgao><CNPJ>${SUPPLIER}</CNPJ><chNFe>${key}</chNFe>`
    + `<dhEvento>2026-11-22T09:00:00-03:00</dhEvento><tpEvento>${type}</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>${description}</xEvento>`
    + `<dhRecbto>2026-11-22T09:00:05-03:00</dhRecbto><nProt>124260000000003</nProt></resEvento>`;
}

export function procEventoNFe(key: string, type = "110111", description = "Cancelamento", answerStatus = "135"): string {
  return `<procEventoNFe xmlns="${NFE}" versao="1.00"><evento versao="1.00"><infEvento Id="ID${type}${key}01"><cOrgao>24</cOrgao><tpAmb>1</tpAmb>`
    + `<CNPJ>${SUPPLIER}</CNPJ><chNFe>${key}</chNFe><dhEvento>2026-11-22T09:00:00-03:00</dhEvento><tpEvento>${type}</tpEvento><nSeqEvento>1</nSeqEvento>`
    + `<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>${description}</descEvento><nProt>124260000000002</nProt><xJust>ERRO SINTETICO NA EMISSAO</xJust></detEvento>`
    + `</infEvento></evento><retEvento versao="1.00"><infEvento><tpAmb>1</tpAmb><cOrgao>24</cOrgao><cStat>${answerStatus}</cStat>`
    + `<xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${key}</chNFe><tpEvento>${type}</tpEvento><xEvento>${description}</xEvento>`
    + `<nSeqEvento>1</nSeqEvento><dhRegEvento>2026-11-22T09:00:05-03:00</dhRegEvento><nProt>124260000000004</nProt></infEvento></retEvento></procEventoNFe>`;
}

/** CT-e modelo 57: o tomador é apontado por toma3 (0 remetente, 1 expedidor, 2 recebedor, 3 destinatário) ou vem em toma4. */
export function procCTe(key: string, options: { taker?: "0" | "3" | "4"; sender?: string; recipient?: string; other?: string; protocolStatus?: string } = {}): string {
  const taker = options.taker ?? "3";
  const takerXml = taker === "4"
    ? `<toma4><toma>4</toma><CNPJ>${options.other ?? COMPANY}</CNPJ><xNome>PAGADOR SINTETICO</xNome></toma4>`
    : `<toma3><toma>${taker}</toma></toma3>`;
  return `<cteProc xmlns="${CTE}" versao="4.00"><CTe><infCte Id="CTe${key}" versao="4.00">`
    + `<ide><cUF>24</cUF><CFOP>5353</CFOP><natOp>PRESTACAO DE SERVICO DE TRANSPORTE</natOp><mod>57</mod><serie>${Number(key.slice(22, 25))}</serie>`
    + `<nCT>${Number(key.slice(25, 34))}</nCT><dhEmi>2026-11-23T14:30:00-03:00</dhEmi><modal>01</modal>${takerXml}</ide>`
    + `<emit><CNPJ>${CARRIER}</CNPJ><xNome>TRANSPORTE SINTETICO LTDA</xNome></emit>`
    + `<rem><CNPJ>${options.sender ?? SUPPLIER}</CNPJ><xNome>FORNECEDOR SINTETICO LTDA</xNome></rem>`
    + `<dest><CNPJ>${options.recipient ?? COMPANY}</CNPJ><xNome>EMPRESA SINTETICA</xNome></dest>`
    + `<vPrest><vTPrest>89.90</vTPrest><vRec>89.90</vRec><Comp><xNome>FRETE</xNome><vComp>89.90</vComp></Comp></vPrest>`
    + `<infCTeNorm><infCarga><vCarga>46.00</vCarga></infCarga></infCTeNorm></infCte></CTe>`
    + `<protCTe versao="4.00"><infProt><tpAmb>1</tpAmb><chCTe>${key}</chCTe><nProt>124260000000005</nProt><cStat>${options.protocolStatus ?? "100"}</cStat></infProt></protCTe></cteProc>`;
}

/** CT-e OS (modelo 67): o tomador vem no grupo "toma", filho direto de infCte. */
export function procCTeOS(key: string, taker = COMPANY): string {
  return `<cteOSProc xmlns="${CTE}" versao="4.00"><CTeOS versao="4.00"><infCte Id="CTe${key}" versao="4.00">`
    + `<ide><cUF>24</cUF><mod>67</mod><serie>${Number(key.slice(22, 25))}</serie><nCT>${Number(key.slice(25, 34))}</nCT><dhEmi>2026-11-24T07:00:00-03:00</dhEmi></ide>`
    + `<emit><CNPJ>${CARRIER}</CNPJ><xNome>TRANSPORTE SINTETICO LTDA</xNome></emit>`
    + `<toma><CNPJ>${taker}</CNPJ><xNome>EMPRESA SINTETICA</xNome></toma>`
    + `<vPrest><vTPrest>150.00</vTPrest><vRec>150.00</vRec></vPrest></infCte></CTeOS>`
    + `<protCTe versao="4.00"><infProt><tpAmb>1</tpAmb><chCTe>${key}</chCTe><nProt>124260000000006</nProt><cStat>100</cStat></infProt></protCTe></cteOSProc>`;
}

export function procEventoCTe(key: string, type = "110111", description = "Cancelamento", answerStatus = "135"): string {
  const group = type === "110111" ? "evCancCTe" : "evPrestDesacordo";
  return `<procEventoCTe xmlns="${CTE}" versao="4.00"><eventoCTe versao="4.00"><infEvento Id="ID${type}${key}001"><cOrgao>24</cOrgao><tpAmb>1</tpAmb>`
    + `<CNPJ>${CARRIER}</CNPJ><chCTe>${key}</chCTe><dhEvento>2026-11-25T11:00:00-03:00</dhEvento><tpEvento>${type}</tpEvento><nSeqEvento>1</nSeqEvento>`
    + `<detEvento versaoEvento="4.00"><${group}><descEvento>${description}</descEvento></${group}></detEvento></infEvento></eventoCTe>`
    + `<retEventoCTe versao="4.00"><infEvento><tpAmb>1</tpAmb><cStat>${answerStatus}</cStat><xMotivo>Evento registrado</xMotivo><chCTe>${key}</chCTe>`
    + `<tpEvento>${type}</tpEvento><xEvento>${description}</xEvento><nProt>124260000000007</nProt></infEvento></retEventoCTe></procEventoCTe>`;
}

export type FixtureDocument = { nsu: number; schema: string; xml: string };

/** Envelope SOAP de resposta da distribuição, como a SEFAZ devolve. */
export function distributionSoap(source: "nfe" | "cte", answer: { status: string; ult?: number; max?: number; reason?: string; documents?: FixtureDocument[] }): string {
  const namespace = source === "nfe" ? NFE : CTE;
  const operation = source === "nfe" ? "nfeDistDFeInteresse" : "cteDistDFeInteresse";
  const documents = answer.documents?.length
    ? `<loteDistDFeInt>${answer.documents.map(document => `<docZip NSU="${nsu(document.nsu)}" schema="${document.schema}">${zip(document.xml)}</docZip>`).join("")}</loteDistDFeInt>`
    : "";
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>`
    + `<${operation}Response xmlns="http://www.portalfiscal.inf.br/${source}/wsdl/${source === "nfe" ? "NFeDistribuicaoDFe" : "CTeDistribuicaoDFe"}"><${operation}Result>`
    + `<retDistDFeInt xmlns="${namespace}" versao="${source === "nfe" ? "1.01" : "1.00"}"><tpAmb>1</tpAmb><verAplic>1.0</verAplic><cStat>${answer.status}</cStat>`
    + `<xMotivo>${answer.reason ?? "Resposta sintetica"}</xMotivo><dhResp>2026-11-29T10:00:00-03:00</dhResp>`
    + `<ultNSU>${nsu(answer.ult ?? 0)}</ultNSU><maxNSU>${nsu(answer.max ?? 0)}</maxNSU>${documents}</retDistDFeInt>`
    + `</${operation}Result></${operation}Response></soap:Body></soap:Envelope>`;
}
