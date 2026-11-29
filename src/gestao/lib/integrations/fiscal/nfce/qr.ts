import { createHash } from "node:crypto";
import type { NfceEnvironment } from "../notes-contract";
import type { BuildQrCodeUrl } from "./types";
import { accessKeyCheckDigit } from "./access-key";

const tpAmbOf = (environment: NfceEnvironment) => {
  if (environment === "production") return "1";
  if (environment === "homologation") return "2";
  throw new Error("NFCE_ENVIRONMENT_INVALID");
};

/**
 * QR Code v3 online (sem CSC): chave|3|tpAmb. Porte de nfce-qr-v3.ts do sistema antigo.
 * Confere UF 24, modelo 65, emissão normal (tpEmis 1) e o dígito verificador.
 * ATENÇÃO: a v3 nunca foi transmitida ao RN/SVRS; só a v2 (CSC) tem autorização comprovada em homologação.
 */
export function buildNfceOnlineQrV3Payload(accessKey: string, environment: NfceEnvironment): string {
  if (!/^24\d{42}$/.test(accessKey) || accessKey.slice(20, 22) !== "65" || accessKey[34] !== "1"
    || Number(accessKey[43]) !== accessKeyCheckDigit(accessKey.slice(0, 43))) throw new Error("NFCE_QR_V3_ACCESS_KEY_INVALID");
  return `${accessKey}|3|${tpAmbOf(environment)}`;
}

/**
 * QR Code v2 online (com CSC): chave|2|tpAmb|cIdToken|SHA1(parâmetros + CSC) em hexadecimal maiúsculo.
 * cIdToken vai sem zeros à esquerda; o CSC entra byte a byte e nunca aparece no resultado.
 * É a única versão com autorização comprovada (homologação, 08/11/2026).
 */
export function buildNfceOnlineQrV2Payload(input: { accessKey: string; environment: NfceEnvironment; cscId: string; csc: string }): string {
  const { accessKey, environment, cscId, csc } = input;
  if (!/^24\d{42}$/.test(accessKey) || accessKey.slice(20, 22) !== "65") throw new Error("NFCE_QR_V2_ACCESS_KEY_INVALID");
  if (!/^\d{1,6}$/.test(cscId) || Number(cscId) === 0) throw new Error("NFCE_QR_V2_CSC_ID_INVALID");
  if (!/^[A-Za-z0-9-]{16,36}$/.test(csc)) throw new Error("NFCE_QR_V2_CSC_INVALID");
  const parameters = `${accessKey}|2|${tpAmbOf(environment)}|${Number(cscId)}`;
  const hash = createHash("sha1").update(`${parameters}${csc}`, "utf8").digest("hex").toUpperCase();
  return `${parameters}|${hash}`;
}

/** Endereço base do QR Code: http(s), sem parâmetros, sem espaço e sem caractere que precise de escape no XML. */
export function assertQrBaseUrl(urlQr: string): string {
  if (!/^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~\-/]*)?$/.test(urlQr) || urlQr.length > 200) throw new Error("NFCE_QR_URL_INVALID");
  return urlQr;
}

/**
 * Texto do QR Code (conteúdo de <qrCode>): {urlQr}?p={parâmetros}.
 * digestValue só existe na assinatura por compatibilidade: a emissão online (tpEmis 1) das versões 2 e 3 não usa.
 */
export const buildQrCodeUrl: BuildQrCodeUrl = ({ accessKey, environment, qr }) => {
  const base = assertQrBaseUrl(qr.urlQr);
  if (qr.version === "2") return `${base}?p=${buildNfceOnlineQrV2Payload({ accessKey, environment, cscId: qr.cscId, csc: qr.csc })}`;
  if (qr.version === "3") return `${base}?p=${buildNfceOnlineQrV3Payload(accessKey, environment)}`;
  throw new Error("NFCE_QR_VERSION_INVALID");
};
