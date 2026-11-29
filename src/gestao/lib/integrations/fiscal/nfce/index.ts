import "server-only";
import type { NfceCore } from "./types";
import { buildAccessKey } from "./access-key";
import { buildCancelEvent } from "./cancel-event";
import { parseDanfeNfce } from "./danfe-data";
import { renderDanfeNfcePdf } from "./danfe.server";
import { buildQrCodeUrl } from "./qr";
import { buildNfeProc, parseAuthorizationResponse, parseCancelResponse, parseProtocolQueryResponse, parseServiceStatusResponse } from "./responses";
import { authorizeNfce, nfceServiceStatus, queryNfceProtocol, sendCancelEvent } from "./service.server";
import { appendSupplement, signNfceXml } from "./signature.server";
import { buildNfceXml } from "./xml";

/**
 * Núcleo da NFC-e (modelo 65, RN, autorizador SVRS, NF-e 4.00, envio síncrono).
 *
 * Fluxo de emissão (ver o relatório da Base para as transições no banco):
 *   1. buildSignedNfce(input, certificado)  -> { signedXml, accessKey, qrCodeUrl }   (ou buildNfceXml + signNfceXml + buildQrCodeUrl + appendSupplement)
 *   2. gravar signedXml (transition "submitting")                                    -> ANTES do envio
 *   3. authorizeNfce(signedXml, certificado, ambiente)                               -> authorized | rejected | unknown
 *   4. unknown: queryNfceProtocol(accessKey, ...) e, se autorizada, buildNfeProc(signedXml, protNFeXml)
 * Só "absent" (217) da consulta permite liberar o número; "rejected" com numberInUse (539) nunca libera.
 *
 * As funções que falam com a SEFAZ lançam NfceNotTransmittedError apenas ANTES de transmitir; depois, devolvem sempre
 * o resultado tipado. Nada aqui lê banco; do ambiente, só o certificado (sonda sem argumento) e a cadeia extra opcional.
 */
export const nfceCore = {
  buildAccessKey,
  buildNfceXml,
  signNfceXml,
  buildQrCodeUrl,
  appendSupplement,
  authorizeNfce,
  queryNfceProtocol,
  nfceServiceStatus,
  buildCancelEvent,
  sendCancelEvent,
  parseAuthorizationResponse,
  parseProtocolQueryResponse,
  parseServiceStatusResponse,
  parseCancelResponse,
  buildNfeProc,
  parseDanfeNfce,
  renderDanfeNfcePdf,
} satisfies NfceCore;

export {
  buildAccessKey, buildNfceXml, signNfceXml, buildQrCodeUrl, appendSupplement, authorizeNfce, queryNfceProtocol, nfceServiceStatus, buildCancelEvent,
  sendCancelEvent, parseAuthorizationResponse, parseProtocolQueryResponse, parseServiceStatusResponse, parseCancelResponse, buildNfeProc, parseDanfeNfce,
  renderDanfeNfcePdf,
};

// Apoio para as frentes de emissão e de telas (fora do contrato mínimo).
export { accessKeyCheckDigit, formatAccessKey, isValidAccessKey, isValidNfceAccessKey } from "./access-key";
export { NFCE_CANCEL_REASON_MAX, NFCE_CANCEL_REASON_MIN, cancelReasonText } from "./cancel-event";
export { configuredNfceCertificate, openNfceCertificate } from "./certificate.server";
export { NFCE_PAYMENT_BY_METHOD, nfcePaymentForMethod, nfcePaymentInput, nfcePaymentLabel, type NfcePaymentMethod } from "./payments";
export { buildNfceOnlineQrV2Payload, buildNfceOnlineQrV3Payload } from "./qr";
export { NfceNotTransmittedError, buildSignedNfce, signCancelEvent } from "./service.server";
export { signatureDigestValue, verifyNfceSignature } from "./signature.server";
export { nfceSoapEndpoint } from "./soap.server";
export { isValidCpf, lineTotalCents } from "./text";
export { HOMOLOGATION_ITEM_TEXT, HOMOLOGATION_RECIPIENT_TEXT, NFCE_MAX_ITEMS, nfceEmitterProblems } from "./xml";
export type * from "./types";
