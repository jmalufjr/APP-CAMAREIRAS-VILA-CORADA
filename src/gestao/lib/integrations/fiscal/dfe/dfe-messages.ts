import type { DfeSource } from "../notes-contract";
import { descendant, descendants, parseXml, text } from "./dfe-xml";

/**
 * Mensagens da Distribuição DFe (NF-e: NT 2014.002, versão 1.01; CT-e: NT 2015.002, versão 1.00).
 * Só produção (tpAmb 1). cUFAutor 24 = Rio Grande do Norte, a UF da empresa.
 */

export const DFE_TP_AMB = "1";
export const DFE_UF_AUTOR = "24";
const NAMESPACE: Record<DfeSource, string> = {
  nfe: "http://www.portalfiscal.inf.br/nfe",
  cte: "http://www.portalfiscal.inf.br/cte",
};
const VERSION: Record<DfeSource, string> = { nfe: "1.01", cte: "1.00" };
const ZERO_NSU = "000000000000000";

export type DfeQuery =
  /** Lote de até 50 documentos depois do NSU informado. */
  | { kind: "distNSU"; ultNsu: string }
  /** Um documento pelo NSU exato (preenche lacuna). */
  | { kind: "consNSU"; nsu: string }
  /** Uma NF-e pela chave de acesso (só NF-e; o CT-e não tem esta consulta). */
  | { kind: "consChNFe"; accessKey: string };

export type DfeZippedDocument = { nsu: string; schema: string; base64: string };
export type DfeDistributionResponse = {
  /** cStat da SEFAZ: 138 = há documentos, 137 = nenhum, 656 = consumo indevido. */
  statusCode: string;
  /** xMotivo, só para registro interno; nunca vai para a tela. */
  reason: string | null;
  ultNsu: string | null;
  maxNsu: string | null;
  documents: DfeZippedDocument[];
};

function nsu15(value: string): string {
  if (!/^\d{1,15}$/.test(value)) throw new Error("DFE_NSU_INVALID");
  return value.padStart(15, "0");
}

export function distributionMessage(source: DfeSource, companyCnpj: string, query: DfeQuery): string {
  if (source !== "nfe" && source !== "cte") throw new Error("DFE_SOURCE_INVALID");
  if (!/^\d{14}$/.test(companyCnpj)) throw new Error("DFE_COMPANY_INVALID");
  let request: string;
  if (query.kind === "distNSU") request = `<distNSU><ultNSU>${nsu15(query.ultNsu)}</ultNSU></distNSU>`;
  else if (query.kind === "consNSU") request = `<consNSU><NSU>${nsu15(query.nsu)}</NSU></consNSU>`;
  else if (query.kind === "consChNFe") {
    if (source !== "nfe") throw new Error("DFE_QUERY_UNSUPPORTED");
    if (!/^\d{44}$/.test(query.accessKey)) throw new Error("DFE_ACCESS_KEY_INVALID");
    request = `<consChNFe><chNFe>${query.accessKey}</chNFe></consChNFe>`;
  } else throw new Error("DFE_QUERY_INVALID");
  return `<distDFeInt xmlns="${NAMESPACE[source]}" versao="${VERSION[source]}"><tpAmb>${DFE_TP_AMB}</tpAmb>`
    + `<cUFAutor>${DFE_UF_AUTOR}</cUFAutor><CNPJ>${companyCnpj}</CNPJ>${request}</distDFeInt>`;
}

const optionalNsu = (value: string | null) => value && /^\d{1,15}$/.test(value) ? value.padStart(15, "0") : null;

/** Lê retDistDFeInt de dentro do envelope SOAP. Não abre os documentos: isso é do parser de docZip. */
export function parseDistributionResponse(soapXml: string): DfeDistributionResponse {
  const document = parseXml(soapXml, "DFE_RESPONSE_INVALID", 16 * 1024 * 1024);
  const result = descendant(document, "retDistDFeInt");
  if (!result) throw new Error(descendant(document, "Fault") ? "DFE_SOAP_FAULT" : "DFE_RESPONSE_INVALID");
  const statusCode = text(descendant(result, "cStat")) ?? "";
  if (!/^\d{3,4}$/.test(statusCode)) throw new Error("DFE_RESPONSE_INVALID");
  if (text(descendant(result, "tpAmb")) === "2") throw new Error("DFE_ENVIRONMENT_MISMATCH");
  const documents: DfeZippedDocument[] = [];
  for (const zip of descendants(result, "docZip")) {
    const nsu = optionalNsu(zip.getAttribute("NSU"));
    // Sem NSU não há onde guardar: a resposta inteira é recusada e o cursor não anda.
    if (!nsu) throw new Error("DFE_RESPONSE_INVALID");
    documents.push({
      nsu,
      schema: (zip.getAttribute("schema") ?? "").replace(/[^\w.-]/g, "").slice(0, 80) || "desconhecido",
      base64: (zip.textContent ?? "").replace(/\s+/g, ""),
    });
  }
  return {
    statusCode,
    reason: text(descendant(result, "xMotivo"))?.slice(0, 200) ?? null,
    ultNsu: optionalNsu(text(descendant(result, "ultNSU"))),
    maxNsu: optionalNsu(text(descendant(result, "maxNSU"))),
    documents,
  };
}

export function isZeroNsu(nsu: string | null | undefined): boolean {
  return !nsu || nsu === ZERO_NSU;
}
