import "server-only";
import type { NfceEnvironment } from "../notes-contract";
import type {
  AuthorizeNfce, NfceBuildInput, NfceCertificate, NfceServiceStatus, NfceTpAmb, NfceUncertainReason, QueryNfceProtocol, SendCancelEvent,
} from "./types";
import { isValidNfceAccessKey } from "./access-key";
import { configuredNfceCertificate, openNfceCertificate, type NfcePemCertificate } from "./certificate.server";
import { onlyChild, parseXml, textAt } from "./dom";
import { buildQrCodeUrl } from "./qr";
import { parseAuthorizationResponse, parseCancelResponse, parseProtocolQueryResponseFor, parseServiceStatusResponse } from "./responses";
import { appendSupplement, signNfeDocument, verifyNfeSignature } from "./signature.server";
import { NfceTransportError, nfceSoapRequest, nfceTransportMessage, type NfceSoapService } from "./soap.server";
import { SEFAZ_UNTRUSTED_TLS_CODES } from "../sefaz-trust.server";
import { NFE_NS } from "./text";
import { buildNfceXml } from "./xml";

/**
 * Lançado SOMENTE antes de qualquer byte sair para a SEFAZ (XML, chave ou certificado que não servem).
 * Quem chama pode ter certeza de que nada foi transmitido. Depois do envio, as funções nunca lançam: devolvem
 * o resultado tipado, e tudo o que é incerto vira outcome "unknown".
 */
export class NfceNotTransmittedError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "NfceNotTransmittedError";
    this.code = code;
  }
}

const tpAmbOf = (environment: NfceEnvironment): NfceTpAmb => {
  if (environment === "production") return "1";
  if (environment === "homologation") return "2";
  throw new NfceNotTransmittedError("NFCE_ENVIRONMENT_INVALID");
};

function open(certificate: NfceCertificate): NfcePemCertificate {
  try {
    return openNfceCertificate(certificate);
  } catch (error) {
    throw new NfceNotTransmittedError(error instanceof Error && /^NFCE_CERTIFICATE_/.test(error.message) ? error.message : "NFCE_CERTIFICATE_INVALID");
  }
}

const lotId = (value: string | undefined) => {
  const id = value ?? String(Date.now());
  if (!/^\d{1,15}$/.test(id)) throw new NfceNotTransmittedError("NFCE_LOT_ID_INVALID");
  return id;
};

type Uncertain = { outcome: "unknown"; reason: NfceUncertainReason; statusCode: string | null; message: string | null; responseXml: string | null; notSent?: boolean };

/**
 * Falhas em que a conexão com a SEFAZ nem chegou a abrir: o endereço não foi encontrado, a porta recusou, ou este
 * servidor não reconheceu o certificado de segurança da SEFAZ (a conversa segura não se completa e o pedido não é
 * enviado). Só estas dão certeza de que nada saiu; tempo esgotado e conexão caída podem ter chegado.
 */
const NEVER_CONNECTED = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EXTRA_CA_INVALID"]);
export function nfceTransportNeverConnected(error: NfceTransportError): boolean {
  return error.reason === "network" && (NEVER_CONNECTED.has(error.detail) || SEFAZ_UNTRUSTED_TLS_CODES.has(error.detail));
}

/** Envia e devolve o corpo quando ele pode ser lido como resposta; senão, o resultado incerto pronto. */
async function exchange(service: NfceSoapService, environment: NfceEnvironment, payloadXml: string, pem: NfcePemCertificate, timeoutMs: number | undefined,
  responseElement: string): Promise<{ body: string } | { failure: Uncertain }> {
  try {
    const response = await nfceSoapRequest(service, environment, payloadXml, pem, { timeoutMs });
    // Erro HTTP sem o elemento de resposta da NF-e (página de erro, proxy): não dá para concluir nada.
    if (response.status !== 200 && !response.body.includes(responseElement)) {
      return { failure: { outcome: "unknown", reason: "http", statusCode: null, message: `A SEFAZ respondeu com erro HTTP ${response.status}.`, responseXml: response.body ? response.body.slice(0, 20_000) : null } };
    }
    return { body: response.body };
  } catch (error) {
    if (error instanceof NfceTransportError) return { failure: { outcome: "unknown", reason: error.reason, statusCode: null, message: nfceTransportMessage(error), responseXml: null,
      ...(nfceTransportNeverConnected(error) ? { notSent: true } : {}) } };
    return { failure: { outcome: "unknown", reason: "network", statusCode: null, message: "Não foi possível falar com a SEFAZ.", responseXml: null } };
  }
}

/** NFeAutorizacao4 síncrono (indSinc=1), uma NFC-e por lote. */
export const authorizeNfce: AuthorizeNfce = async (signedXml, certificate, environment, options) => {
  const tpAmb = tpAmbOf(environment);
  const pem = open(certificate);
  const root = parseXml(signedXml)?.documentElement;
  const info = root && root.namespaceURI === NFE_NS && root.localName === "NFe" ? onlyChild(root, "infNFe") : null;
  const accessKey = (info?.getAttribute("Id") ?? "").replace(/^NFe/, "");
  if (!info || !signedXml.startsWith("<NFe ") || !isValidNfceAccessKey(accessKey) || textAt(info, "ide/mod") !== "65" || textAt(info, "ide/tpEmis") !== "1") throw new NfceNotTransmittedError("NFCE_XML_INVALID");
  if (textAt(info, "ide/tpAmb") !== tpAmb) throw new NfceNotTransmittedError("NFCE_ENVIRONMENT_MISMATCH");
  if (textAt(info, "emit/CNPJ") !== certificate.cnpj || accessKey.slice(6, 20) !== certificate.cnpj) throw new NfceNotTransmittedError("NFCE_EMITTER_MISMATCH");
  if (!textAt(root!, "infNFeSupl/qrCode") || !textAt(root!, "infNFeSupl/urlChave")) throw new NfceNotTransmittedError("NFCE_SUPPLEMENT_MISSING");
  // A assinatura tem de ser deste certificado e continuar valendo depois do infNFeSupl.
  if (!verifyNfeSignature(signedXml, "NFe", "infNFe", pem.certPem)) throw new NfceNotTransmittedError("NFCE_SIGNATURE_INVALID");
  const payload = `<enviNFe xmlns="${NFE_NS}" versao="4.00"><idLote>${lotId(options?.lotId)}</idLote><indSinc>1</indSinc>${signedXml}</enviNFe>`;
  const answer = await exchange("authorization", environment, payload, pem, options?.timeoutMs, "retEnviNFe");
  return "failure" in answer ? answer.failure : parseAuthorizationResponse(answer.body, accessKey, signedXml);
};

/** NFeConsultaProtocolo4 pela chave: a única saída de uma resposta incerta. */
export const queryNfceProtocol: QueryNfceProtocol = async (accessKey, certificate, environment, options) => {
  const tpAmb = tpAmbOf(environment);
  if (!isValidNfceAccessKey(accessKey)) throw new NfceNotTransmittedError("NFCE_ACCESS_KEY_INVALID");
  const pem = open(certificate);
  const payload = `<consSitNFe xmlns="${NFE_NS}" versao="4.00"><tpAmb>${tpAmb}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${accessKey}</chNFe></consSitNFe>`;
  const answer = await exchange("protocolQuery", environment, payload, pem, options?.timeoutMs, "retConsSitNFe");
  return "failure" in answer ? answer.failure : parseProtocolQueryResponseFor(answer.body, accessKey, tpAmb);
};

/**
 * NFeStatusServico4 (sonda). Nunca lança: sem certificado configurado devolve "unconfigured"; sem resposta, "unreachable".
 * Sem `certificate`, usa FISCAL_NFSE_PFX_BASE64 / FISCAL_NFSE_PFX_PASSPHRASE / FISCAL_CNPJ.
 */
export const nfceServiceStatus: NfceServiceStatus = async (environment, certificate) => {
  const checkedAt = () => new Date().toISOString();
  if (environment !== "production" && environment !== "homologation") return { environment, state: "unconfigured", statusCode: null, message: "O ambiente da nota de consumo não está definido.", checkedAt: checkedAt() };
  const chosen = certificate ?? configuredNfceCertificate();
  if (!chosen) return { environment, state: "unconfigured", statusCode: null, message: "O certificado digital da empresa não está configurado.", checkedAt: checkedAt() };
  let pem: NfcePemCertificate;
  try {
    pem = openNfceCertificate(chosen);
  } catch (error) {
    const expired = error instanceof Error && error.message === "NFCE_CERTIFICATE_EXPIRED";
    return { environment, state: "unconfigured", statusCode: null, checkedAt: checkedAt(),
      message: expired ? "O certificado digital da empresa está fora da validade." : "O certificado digital da empresa não pôde ser aberto ou não é desta empresa." };
  } finally {
    // O buffer lido do ambiente é só nosso; o que veio de quem chamou continua com ele.
    if (!certificate) chosen.pfx.fill(0);
  }
  const payload = `<consStatServ xmlns="${NFE_NS}" versao="4.00"><tpAmb>${tpAmbOf(environment)}</tpAmb><cUF>24</cUF><xServ>STATUS</xServ></consStatServ>`;
  const answer = await exchange("serviceStatus", environment, payload, pem, undefined, "retConsStatServ");
  if ("failure" in answer) return { environment, state: "unreachable", statusCode: null, message: answer.failure.message, checkedAt: checkedAt() };
  return parseServiceStatusResponse(answer.body, environment);
};

/** Assina o <evento> (infEvento, mesmas regras da NFC-e). Use antes de gravar o evento e chamar sendCancelEvent. */
export function signCancelEvent(eventXml: string, certificate: NfceCertificate): string {
  return signNfeDocument(eventXml, "evento", "infEvento", openNfceCertificate(certificate));
}

/**
 * NFeRecepcaoEvento4 com o cancelamento (110111). Aceita o evento ainda sem assinatura (assina aqui) ou já assinado
 * por signCancelEvent (confere a assinatura e envia como está, para o que foi gravado ser exatamente o que foi enviado).
 */
export const sendCancelEvent: SendCancelEvent = async (eventXml, certificate, environment, options) => {
  const tpAmb = tpAmbOf(environment);
  const pem = open(certificate);
  let signedEvent: string;
  try {
    signedEvent = typeof eventXml === "string" && eventXml.includes("<Signature") ? eventXml : signNfeDocument(eventXml, "evento", "infEvento", pem);
  } catch {
    throw new NfceNotTransmittedError("NFCE_EVENT_INVALID");
  }
  const root = parseXml(signedEvent)?.documentElement;
  const info = root && root.namespaceURI === NFE_NS && root.localName === "evento" ? onlyChild(root, "infEvento") : null;
  const accessKey = textAt(info, "chNFe");
  const sequence = textAt(info, "nSeqEvento");
  if (!info || !signedEvent.startsWith("<evento ") || textAt(info, "tpEvento") !== "110111" || !isValidNfceAccessKey(accessKey) || !/^\d{1,2}$/.test(sequence)
    || info.getAttribute("Id") !== `ID110111${accessKey}${sequence.padStart(2, "0")}`) throw new NfceNotTransmittedError("NFCE_EVENT_INVALID");
  if (textAt(info, "tpAmb") !== tpAmb) throw new NfceNotTransmittedError("NFCE_ENVIRONMENT_MISMATCH");
  if (textAt(info, "CNPJ") !== certificate.cnpj) throw new NfceNotTransmittedError("NFCE_EMITTER_MISMATCH");
  if (!verifyNfeSignature(signedEvent, "evento", "infEvento", pem.certPem)) throw new NfceNotTransmittedError("NFCE_SIGNATURE_INVALID");
  const payload = `<envEvento xmlns="${NFE_NS}" versao="1.00"><idLote>${lotId(undefined)}</idLote>${signedEvent}</envEvento>`;
  const answer = await exchange("cancelEvent", environment, payload, pem, options?.timeoutMs, "retEnvEvento");
  return "failure" in answer ? answer.failure : parseCancelResponse(answer.body, accessKey, signedEvent);
};

/**
 * Atalho para a emissão: monta, assina e acrescenta o infNFeSupl. O resultado é o que deve ser gravado ANTES do envio
 * e depois entregue a authorizeNfce sem nenhuma alteração.
 */
export function buildSignedNfce(input: NfceBuildInput, certificate: NfceCertificate): { signedXml: string; accessKey: string; qrCodeUrl: string } {
  // O certificado tem de ser da mesma empresa que emite: a SEFAZ rejeita (213) quando o CNPJ difere.
  if (input.emitter?.cnpj !== certificate?.cnpj) throw new Error("NFCE_EMITTER_MISMATCH");
  const { xml, accessKey } = buildNfceXml(input);
  const signed = signNfeDocument(xml, "NFe", "infNFe", openNfceCertificate(certificate));
  const qrCodeUrl = buildQrCodeUrl({ accessKey, environment: input.environment, qr: input.qr });
  return { signedXml: appendSupplement(signed, { qrCode: qrCodeUrl, urlChave: input.urlChave }), accessKey, qrCodeUrl };
}
