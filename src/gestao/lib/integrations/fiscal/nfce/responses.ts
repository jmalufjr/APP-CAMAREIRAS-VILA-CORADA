import type { Document, Element } from "@xmldom/xmldom";
import type { NfceEnvironment } from "../notes-contract";
import type {
  BuildNfeProc, NfceAuthorizationResult, NfceCancelResult, NfceProtocolQueryResult, NfceServiceStatusResult, NfceTpAmb, NfceUncertainReason,
  ParseAuthorizationResponse, ParseCancelResponse, ParseProtocolQueryResponse, ParseServiceStatusResponse,
} from "./types";
import { isValidAccessKey } from "./access-key";
import { at, childElements, descendants, onlyChild, parseXml, serializeElement, textAt } from "./dom";
import { NFE_NS } from "./text";

/**
 * Leitura das respostas do SVRS. Regra de ouro: o que decide é o cStat de protNFe/infProt (ou de retEvento/infEvento),
 * nunca "qualquer cStat da resposta". Tudo o que não permite concluir vira "unknown", e "unknown" só sai por
 * consulta de protocolo pela chave. Nenhuma função aqui lança por causa do conteúdo da resposta.
 */

/** Códigos em que a nota está autorizada: 100 (autorizado o uso) e 150 (autorizado fora de prazo). */
const AUTHORIZED = new Set(["100", "150"]);
/** Cancelamento homologado: 101, 151 (fora de prazo) e 155 (evento homologado fora de prazo). */
const CANCELLED = new Set(["101", "151", "155"]);
/** Uso denegado (a nota existe na SEFAZ e o número está perdido). */
const DENIED = new Set(["110", "205", "301", "302", "303"]);
/** Serviço paralisado: nada foi processado, mas quem decide é a consulta. */
const SERVICE_STOPPED = new Set(["108", "109"]);
/** Lote recebido/em processamento ou erro não catalogado: sem conclusão. */
const LOT_PENDING = new Set(["103", "105", "999"]);
/** Evento de cancelamento registrado: 135 (vinculado), 136 (não vinculado) e 155 (fora de prazo). */
const EVENT_REGISTERED = new Set(["135", "136", "155"]);

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[-+]\d{2}:\d{2}|Z)$/;
const clip = (value: string, max = 500) => value.replace(/\s+/g, " ").trim().slice(0, max);
const tpAmbOf = (environment: NfceEnvironment): NfceTpAmb => (environment === "production" ? "1" : "2");

function soapFault(document: Document): string | null {
  for (const name of ["Text", "faultstring"]) {
    const nodes = document.getElementsByTagNameNS("*", name);
    const text = nodes.length ? clip(nodes[0].textContent ?? "", 200) : "";
    if (text) return text;
  }
  return null;
}

type Unknown = { outcome: "unknown"; reason: NfceUncertainReason; statusCode: string | null; message: string | null; responseXml: string | null };
const uncertain = (responseXml: unknown, reason: NfceUncertainReason, statusCode: string | null, message: string | null): Unknown =>
  ({ outcome: "unknown", reason, statusCode, message, responseXml: typeof responseXml === "string" ? responseXml : null });

/** O único elemento de resposta esperado (retEnviNFe, retConsSitNFe...), ou o motivo de não haver. */
function responseRoot(responseXml: unknown, name: string): { root: Element } | { failure: Unknown } {
  const document = parseXml(responseXml);
  if (!document) return { failure: uncertain(responseXml, "invalid_response", null, "A resposta da SEFAZ não pôde ser lida.") };
  const roots = descendants(document, name);
  if (roots.length !== 1) {
    const fault = soapFault(document);
    return { failure: uncertain(responseXml, "invalid_response", null, fault ? `A SEFAZ devolveu um erro: ${fault}` : "A resposta da SEFAZ veio em formato inesperado.") };
  }
  return { root: roots[0] };
}

function signedNfe(signedXml: string): { accessKey: string; tpAmb: string; digestValue: string } | null {
  const document = parseXml(signedXml);
  const root = document?.documentElement;
  if (!root || root.namespaceURI !== NFE_NS || root.localName !== "NFe") return null;
  const info = onlyChild(root, "infNFe");
  const accessKey = (info?.getAttribute("Id") ?? "").replace(/^NFe/, "");
  const digests = document!.getElementsByTagNameNS("http://www.w3.org/2000/09/xmldsig#", "DigestValue");
  if (!info || !isValidAccessKey(accessKey) || digests.length !== 1) return null;
  return { accessKey, tpAmb: textAt(info, "ide/tpAmb"), digestValue: (digests[0].textContent ?? "").trim() };
}

/** <nfeProc versao="4.00"> = NFe assinada (texto intacto, a assinatura depende dele) + protNFe. */
export const buildNfeProc: BuildNfeProc = (signedXml, protNFeXml) => {
  const nfe = (signedXml ?? "").replace(/^\s*<\?xml[^>]*\?>\s*/, "").trim();
  const prot = (protNFeXml ?? "").replace(/^\s*<\?xml[^>]*\?>\s*/, "").trim();
  const signed = signedNfe(nfe);
  const protDocument = parseXml(prot);
  const protRoot = protDocument?.documentElement;
  if (!signed || !nfe.startsWith("<NFe") || !nfe.endsWith("</NFe>") || !protRoot || protRoot.namespaceURI !== NFE_NS || protRoot.localName !== "protNFe") throw new Error("NFCE_PROC_INVALID");
  const info = onlyChild(protRoot, "infProt");
  const digVal = textAt(info, "digVal");
  if (!info || textAt(info, "chNFe") !== signed.accessKey || !AUTHORIZED.has(textAt(info, "cStat")) || textAt(info, "tpAmb") !== signed.tpAmb
    || !/^\d{15}$/.test(textAt(info, "nProt")) || (digVal && digVal !== signed.digestValue)) throw new Error("NFCE_PROC_MISMATCH");
  return `<nfeProc xmlns="${NFE_NS}" versao="4.00">${nfe}${prot}</nfeProc>`;
};

export const parseAuthorizationResponse: ParseAuthorizationResponse = (responseXml, expectedAccessKey, signedXml): NfceAuthorizationResult => {
  const found = responseRoot(responseXml, "retEnviNFe");
  if ("failure" in found) return found.failure;
  const signed = signedNfe(signedXml);
  if (!signed || signed.accessKey !== expectedAccessKey) return uncertain(responseXml, "invalid_response", null, "A nota enviada não confere com a chave esperada.");
  const lot = found.root;
  const lotStatus = textAt(lot, "cStat");
  const lotMessage = clip(textAt(lot, "xMotivo")) || "Sem motivo informado pela SEFAZ.";
  if (!/^\d{3}$/.test(lotStatus)) return uncertain(responseXml, "invalid_response", null, "A resposta da SEFAZ veio sem situação.");
  if (textAt(lot, "tpAmb") !== signed.tpAmb) return uncertain(responseXml, "invalid_response", lotStatus, "A resposta veio de outro ambiente da SEFAZ.");
  const rejected = (statusCode: string, message: string): NfceAuthorizationResult =>
    ({ outcome: "rejected", statusCode, message, responseXml, ...(statusCode === "539" ? { numberInUse: true } : {}) });

  if (lotStatus !== "104") {
    if (SERVICE_STOPPED.has(lotStatus)) return uncertain(responseXml, "service_unavailable", lotStatus, lotMessage);
    if (LOT_PENDING.has(lotStatus) || AUTHORIZED.has(lotStatus)) return uncertain(responseXml, "invalid_response", lotStatus, lotMessage);
    if (lotStatus === "204") return uncertain(responseXml, "duplicate", lotStatus, lotMessage);
    // Rejeição do lote inteiro (schema, certificado, ambiente...): a nota não foi registrada.
    return rejected(lotStatus, lotMessage);
  }

  const protocols = descendants(lot, "protNFe");
  const info = protocols.length === 1 ? onlyChild(protocols[0], "infProt") : null;
  if (!info) return uncertain(responseXml, "invalid_response", lotStatus, "A SEFAZ processou o lote, mas não devolveu o resultado da nota.");
  const status = textAt(info, "cStat");
  const message = clip(textAt(info, "xMotivo")) || "Sem motivo informado pela SEFAZ.";
  if (!/^\d{3}$/.test(status)) return uncertain(responseXml, "invalid_response", null, "A resposta da SEFAZ veio sem situação da nota.");
  if (textAt(info, "chNFe") !== expectedAccessKey) return uncertain(responseXml, "invalid_response", status, "A resposta da SEFAZ é de outra nota.");
  if (textAt(info, "tpAmb") !== signed.tpAmb) return uncertain(responseXml, "invalid_response", status, "A resposta veio de outro ambiente da SEFAZ.");

  if (AUTHORIZED.has(status)) {
    const protocol = textAt(info, "nProt");
    const receivedAt = textAt(info, "dhRecbto");
    const digVal = textAt(info, "digVal");
    if (!/^\d{15}$/.test(protocol) || !TIMESTAMP.test(receivedAt)) return uncertain(responseXml, "invalid_response", status, "A SEFAZ autorizou, mas o protocolo veio incompleto.");
    if (digVal && digVal !== signed.digestValue) return uncertain(responseXml, "invalid_response", status, "A SEFAZ autorizou um conteúdo diferente do que foi assinado.");
    const protNFeXml = serializeElement(protocols[0]);
    try {
      return { outcome: "authorized", accessKey: expectedAccessKey, protocol, receivedAt, statusCode: status, message, protNFeXml,
        nfeProcXml: buildNfeProc(signedXml, protNFeXml), responseXml };
    } catch {
      return uncertain(responseXml, "invalid_response", status, "A SEFAZ autorizou, mas o documento final não pôde ser montado.");
    }
  }
  // 204: a MESMA chave já está na SEFAZ (um envio anterior chegou). Só a consulta diz em que situação.
  if (status === "204") return uncertain(responseXml, "duplicate", status, message);
  if (SERVICE_STOPPED.has(status)) return uncertain(responseXml, "service_unavailable", status, message);
  if (LOT_PENDING.has(status)) return uncertain(responseXml, "invalid_response", status, message);
  // 539: o número pertence a OUTRA chave; esta nota não existe e o número não pode voltar para a fila.
  return rejected(status, message);
};

function cancellationFromQuery(root: Element, accessKey: string): { protocol: string | null; registeredAt: string | null; procEventoXml: string | null } {
  for (const proc of descendants(root, "procEventoNFe")) {
    const sent = at(proc, "evento/infEvento");
    const answer = at(proc, "retEvento/infEvento");
    if (textAt(sent, "tpEvento") !== "110111" || textAt(sent, "chNFe") !== accessKey || !answer || !EVENT_REGISTERED.has(textAt(answer, "cStat"))) continue;
    const protocol = textAt(answer, "nProt");
    const registeredAt = textAt(answer, "dhRegEvento");
    return { protocol: /^\d{15}$/.test(protocol) ? protocol : null, registeredAt: TIMESTAMP.test(registeredAt) ? registeredAt : null, procEventoXml: serializeElement(proc) };
  }
  // Formato antigo (retCancNFe), ainda previsto no leiaute da consulta.
  const legacy = at(root, "retCancNFe/infCanc");
  if (legacy && textAt(legacy, "chNFe") === accessKey) {
    const protocol = textAt(legacy, "nProt");
    const registeredAt = textAt(legacy, "dhRecbto");
    return { protocol: /^\d{15}$/.test(protocol) ? protocol : null, registeredAt: TIMESTAMP.test(registeredAt) ? registeredAt : null, procEventoXml: null };
  }
  return { protocol: null, registeredAt: null, procEventoXml: null };
}

/**
 * Consulta de protocolo. `expectedTpAmb` (usado por queryNfceProtocol) recusa resposta de outro ambiente: um 217 do
 * ambiente errado liberaria um número que pode estar em uso.
 */
export function parseProtocolQueryResponseFor(responseXml: string, expectedAccessKey: string, expectedTpAmb?: NfceTpAmb): NfceProtocolQueryResult {
  const found = responseRoot(responseXml, "retConsSitNFe");
  if ("failure" in found) return found.failure;
  if (!isValidAccessKey(expectedAccessKey)) return uncertain(responseXml, "invalid_response", null, "A chave consultada não é válida.");
  const root = found.root;
  const status = textAt(root, "cStat");
  const message = clip(textAt(root, "xMotivo")) || "Sem motivo informado pela SEFAZ.";
  if (!/^\d{3}$/.test(status)) return uncertain(responseXml, "invalid_response", null, "A resposta da SEFAZ veio sem situação.");
  if (expectedTpAmb && textAt(root, "tpAmb") !== expectedTpAmb) return uncertain(responseXml, "invalid_response", status, "A resposta veio de outro ambiente da SEFAZ.");
  const answeredKey = textAt(root, "chNFe");
  if (answeredKey && answeredKey !== expectedAccessKey) return uncertain(responseXml, "invalid_response", status, "A resposta da SEFAZ é de outra nota.");

  const protocols = childElements(root, "protNFe");
  const info = protocols.length === 1 ? onlyChild(protocols[0], "infProt") : null;
  const protocolMatches = !!info && textAt(info, "chNFe") === expectedAccessKey && (!expectedTpAmb || textAt(info, "tpAmb") === expectedTpAmb);
  const protocol = info ? textAt(info, "nProt") : "";
  const receivedAt = info ? textAt(info, "dhRecbto") : "";

  if (AUTHORIZED.has(status)) {
    if (!info || !protocolMatches || !AUTHORIZED.has(textAt(info, "cStat")) || !/^\d{15}$/.test(protocol) || !TIMESTAMP.test(receivedAt)) {
      return uncertain(responseXml, "invalid_response", status, "A SEFAZ diz que a nota está autorizada, mas o protocolo veio incompleto.");
    }
    return { outcome: "authorized", accessKey: expectedAccessKey, protocol, receivedAt, statusCode: status, message, protNFeXml: serializeElement(protocols[0]), responseXml };
  }
  if (CANCELLED.has(status)) {
    if (info && !protocolMatches) return uncertain(responseXml, "invalid_response", status, "A resposta da SEFAZ é de outra nota.");
    return {
      outcome: "cancelled", accessKey: expectedAccessKey, protocol: /^\d{15}$/.test(protocol) ? protocol : null, receivedAt: TIMESTAMP.test(receivedAt) ? receivedAt : null,
      statusCode: status, message, protNFeXml: info ? serializeElement(protocols[0]) : null, cancellation: cancellationFromQuery(root, expectedAccessKey), responseXml,
    };
  }
  if (status === "217") {
    // Só "não consta" limpo libera número: nada de protocolo ou evento junto.
    if (protocols.length || descendants(root, "procEventoNFe").length) return uncertain(responseXml, "invalid_response", status, "A resposta da SEFAZ é contraditória.");
    return { outcome: "absent", statusCode: "217", message, responseXml };
  }
  if (DENIED.has(status)) return { outcome: "denied", statusCode: status, message, responseXml };
  if (SERVICE_STOPPED.has(status)) return uncertain(responseXml, "service_unavailable", status, message);
  return uncertain(responseXml, "invalid_response", status, message);
}

export const parseProtocolQueryResponse: ParseProtocolQueryResponse = (responseXml, expectedAccessKey) => parseProtocolQueryResponseFor(responseXml, expectedAccessKey);

export const parseServiceStatusResponse: ParseServiceStatusResponse = (responseXml, environment): NfceServiceStatusResult => {
  const checkedAt = new Date().toISOString();
  const found = responseRoot(responseXml, "retConsStatServ");
  if ("failure" in found) return { environment, state: "unreachable", statusCode: null, message: found.failure.message, checkedAt };
  const status = textAt(found.root, "cStat");
  const message = clip(textAt(found.root, "xMotivo")) || null;
  if (!/^\d{3}$/.test(status)) return { environment, state: "unreachable", statusCode: null, message: "A resposta da SEFAZ veio sem situação.", checkedAt };
  if (textAt(found.root, "tpAmb") !== tpAmbOf(environment)) return { environment, state: "unreachable", statusCode: status, message: "A resposta veio de outro ambiente da SEFAZ.", checkedAt };
  const state = status === "107" ? "online" : status === "108" ? "paused" : status === "109" ? "offline" : "unreachable";
  return { environment, state, statusCode: status, message, checkedAt };
};

function signedEvent(signedEventXml: string): { accessKey: string; tpAmb: string; sequence: string; xml: string } | null {
  const xml = (signedEventXml ?? "").replace(/^\s*<\?xml[^>]*\?>\s*/, "").trim();
  const root = parseXml(xml)?.documentElement;
  const info = root && root.namespaceURI === NFE_NS && root.localName === "evento" ? onlyChild(root, "infEvento") : null;
  if (!info || textAt(info, "tpEvento") !== "110111") return null;
  return { accessKey: textAt(info, "chNFe"), tpAmb: textAt(info, "tpAmb"), sequence: textAt(info, "nSeqEvento"), xml };
}

export const parseCancelResponse: ParseCancelResponse = (responseXml, expectedAccessKey, signedEventXml): NfceCancelResult => {
  const found = responseRoot(responseXml, "retEnvEvento");
  if ("failure" in found) return found.failure;
  const sent = signedEvent(signedEventXml);
  if (!sent || sent.accessKey !== expectedAccessKey) return uncertain(responseXml, "invalid_response", null, "O pedido de cancelamento não confere com a nota.");
  const lot = found.root;
  const lotStatus = textAt(lot, "cStat");
  const lotMessage = clip(textAt(lot, "xMotivo")) || "Sem motivo informado pela SEFAZ.";
  if (!/^\d{3}$/.test(lotStatus)) return uncertain(responseXml, "invalid_response", null, "A resposta da SEFAZ veio sem situação.");
  if (textAt(lot, "tpAmb") !== sent.tpAmb) return uncertain(responseXml, "invalid_response", lotStatus, "A resposta veio de outro ambiente da SEFAZ.");
  if (lotStatus !== "128") {
    if (SERVICE_STOPPED.has(lotStatus)) return uncertain(responseXml, "service_unavailable", lotStatus, lotMessage);
    if (LOT_PENDING.has(lotStatus)) return uncertain(responseXml, "invalid_response", lotStatus, lotMessage);
    return { outcome: "rejected", statusCode: lotStatus, message: lotMessage, responseXml };
  }
  const answers = childElements(lot, "retEvento");
  const info = answers.length === 1 ? onlyChild(answers[0], "infEvento") : null;
  if (!info) return uncertain(responseXml, "invalid_response", lotStatus, "A SEFAZ processou o pedido, mas não devolveu o resultado.");
  const status = textAt(info, "cStat");
  const message = clip(textAt(info, "xMotivo")) || "Sem motivo informado pela SEFAZ.";
  if (!/^\d{3}$/.test(status)) return uncertain(responseXml, "invalid_response", null, "A resposta da SEFAZ veio sem situação do cancelamento.");
  const answeredKey = textAt(info, "chNFe");
  if (answeredKey && answeredKey !== expectedAccessKey) return uncertain(responseXml, "invalid_response", status, "A resposta da SEFAZ é de outra nota.");
  if (EVENT_REGISTERED.has(status)) {
    const protocol = textAt(info, "nProt");
    const registeredAt = textAt(info, "dhRegEvento");
    if (answeredKey !== expectedAccessKey || textAt(info, "tpEvento") !== "110111" || !/^\d{15}$/.test(protocol)) {
      return uncertain(responseXml, "invalid_response", status, "A SEFAZ registrou um evento, mas a resposta veio incompleta.");
    }
    return {
      outcome: "cancelled", statusCode: status, message, protocol, registeredAt: TIMESTAMP.test(registeredAt) ? registeredAt : null,
      procEventoXml: `<procEventoNFe xmlns="${NFE_NS}" versao="1.00">${sent.xml}${serializeElement(answers[0])}</procEventoNFe>`, responseXml,
    };
  }
  // 573: este mesmo evento já estava registrado (um envio anterior chegou). Protocolo e data vêm pela consulta.
  if (status === "573") return { outcome: "cancelled", statusCode: status, message, protocol: null, registeredAt: null, procEventoXml: null, responseXml };
  if (SERVICE_STOPPED.has(status)) return uncertain(responseXml, "service_unavailable", status, message);
  return { outcome: "rejected", statusCode: status, message, responseXml };
};
