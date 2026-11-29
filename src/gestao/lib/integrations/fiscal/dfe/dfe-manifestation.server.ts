import "server-only";

import { SignedXml } from "xml-crypto";
import type { DfeCredential } from "./dfe-certificate.server";
import { DFE_TP_AMB } from "./dfe-messages";
import { child, descendant, descendants, parseXml, text, textAt } from "./dfe-xml";

/**
 * Manifestação do destinatário: SOMENTE a Ciência da Operação (210210), que não confirma nem recusa a compra,
 * só libera o XML completo da nota. Confirmação (210200), desconhecimento (210220) e operação não realizada
 * (210240) não existem aqui de propósito: são atos fiscais que dependem de decisão do dono, nota a nota.
 */

export const ACKNOWLEDGEMENT_EVENT = "210210";
const ACKNOWLEDGEMENT_DESCRIPTION = "Ciencia da Operacao";
const NFE_NAMESPACE = "http://www.portalfiscal.inf.br/nfe";
/** A SEFAZ aceita até 20 eventos por lote. */
export const ACKNOWLEDGEMENT_LOT_SIZE = 20;
/** Evento registrado: 135 (vinculado), 136 (sem a nota na base) e 573 (já havia sido registrado). */
export const ACKNOWLEDGEMENT_REGISTERED = new Set(["135", "136", "573"]);
/** 596: passou do prazo de 10 dias para a ciência. */
export const ACKNOWLEDGEMENT_EXPIRED = "596";

export type DfeAcknowledgementEvent = { accessKey: string; statusCode: string; protocol: string | null; registeredAt: string | null };
export type DfeAcknowledgementResult = {
  /** cStat do lote: 128 = lote processado (o resultado de cada nota vem em events). */
  lotStatusCode: string;
  events: DfeAcknowledgementEvent[];
};

/** Hora de Brasília no formato da NF-e (AAAA-MM-DDThh:mm:ss-03:00). */
export function eventTimestamp(now: Date): string {
  return new Date(now.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 19) + "-03:00";
}

export function acknowledgementEventId(accessKey: string): string {
  if (!/^\d{44}$/.test(accessKey)) throw new Error("DFE_ACCESS_KEY_INVALID");
  return `ID${ACKNOWLEDGEMENT_EVENT}${accessKey}01`;
}

export function unsignedAcknowledgementEvent(companyCnpj: string, accessKey: string, now: Date): string {
  if (!/^\d{14}$/.test(companyCnpj)) throw new Error("DFE_COMPANY_INVALID");
  return `<evento xmlns="${NFE_NAMESPACE}" versao="1.00"><infEvento Id="${acknowledgementEventId(accessKey)}"><cOrgao>91</cOrgao>`
    + `<tpAmb>${DFE_TP_AMB}</tpAmb><CNPJ>${companyCnpj}</CNPJ><chNFe>${accessKey}</chNFe><dhEvento>${eventTimestamp(now)}</dhEvento>`
    + `<tpEvento>${ACKNOWLEDGEMENT_EVENT}</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>`
    + `<detEvento versao="1.00"><descEvento>${ACKNOWLEDGEMENT_DESCRIPTION}</descEvento></detEvento></infEvento></evento>`;
}

/** Assinatura do padrão NF-e: RSA-SHA1, digest SHA1, C14N, referência ao Id de infEvento, Signature depois dele. */
export function signEvent(eventXml: string, credential: DfeCredential): string {
  try {
    const signer = new SignedXml({
      privateKey: credential.keyPem,
      publicCert: credential.certificatePem,
      signatureAlgorithm: "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
      canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
    });
    signer.addReference({
      xpath: "//*[local-name(.)='infEvento']",
      transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"],
      digestAlgorithm: "http://www.w3.org/2000/09/xmldsig#sha1",
    });
    signer.computeSignature(eventXml, { location: { reference: "//*[local-name(.)='infEvento']", action: "after" } });
    return signer.getSignedXml();
  } catch {
    throw new Error("DFE_SIGNING_FAILED");
  }
}

/** Lote assinado (envEvento) com a ciência de até 20 notas. */
export function acknowledgementLot(companyCnpj: string, accessKeys: readonly string[], credential: DfeCredential, now: Date): string {
  const keys = [...new Set(accessKeys)];
  if (keys.length < 1 || keys.length > ACKNOWLEDGEMENT_LOT_SIZE) throw new Error("DFE_LOT_SIZE_INVALID");
  const events = keys.map(key => signEvent(unsignedAcknowledgementEvent(companyCnpj, key, now), credential));
  const lotId = String(now.getTime()).slice(-15);
  return `<envEvento xmlns="${NFE_NAMESPACE}" versao="1.00"><idLote>${lotId}</idLote>${events.join("")}</envEvento>`;
}

/** Lê retEnvEvento. Só devolve eventos de ciência das chaves pedidas. */
export function parseAcknowledgementResponse(soapXml: string, requestedKeys: readonly string[]): DfeAcknowledgementResult {
  const document = parseXml(soapXml, "DFE_RESPONSE_INVALID");
  const result = descendant(document, "retEnvEvento");
  if (!result) throw new Error(descendant(document, "Fault") ? "DFE_SOAP_FAULT" : "DFE_RESPONSE_INVALID");
  const lotStatusCode = text(child(result, "cStat")) ?? "";
  if (!/^\d{3,4}$/.test(lotStatusCode)) throw new Error("DFE_RESPONSE_INVALID");
  const requested = new Set(requestedKeys);
  const events: DfeAcknowledgementEvent[] = [];
  for (const answer of descendants(result, "retEvento")) {
    const info = child(answer, "infEvento");
    const accessKey = textAt(info, "chNFe");
    const statusCode = textAt(info, "cStat");
    const type = textAt(info, "tpEvento");
    if (!accessKey || !requested.has(accessKey) || !statusCode || !/^\d{3,4}$/.test(statusCode)) continue;
    if (type && type !== ACKNOWLEDGEMENT_EVENT) continue;
    const protocol = textAt(info, "nProt");
    const registeredAt = textAt(info, "dhRegEvento");
    events.push({
      accessKey, statusCode,
      protocol: protocol && /^\d{15}$/.test(protocol) ? protocol : null,
      registeredAt: registeredAt && Number.isFinite(Date.parse(registeredAt)) ? registeredAt : null,
    });
  }
  return { lotStatusCode, events };
}
