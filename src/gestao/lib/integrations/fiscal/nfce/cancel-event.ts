import type { BuildCancelEvent } from "./types";
import { isValidNfceAccessKey } from "./access-key";
import { NFE_NS, brasiliaIso, escapeXml, fiscalText, isValidCnpjDigits } from "./text";

export const NFCE_CANCEL_EVENT_TYPE = "110111";
export const NFCE_CANCEL_REASON_MIN = 15;
export const NFCE_CANCEL_REASON_MAX = 255;

/** Justificativa como vai no XML (Latin-1, espaços simples). Lança NFCE_CANCEL_REASON_INVALID fora de 15..255 caracteres. */
export function cancelReasonText(reason: string): string {
  const text = fiscalText(typeof reason === "string" ? reason : "", 1000);
  if (text.length < NFCE_CANCEL_REASON_MIN || text.length > NFCE_CANCEL_REASON_MAX) throw new Error("NFCE_CANCEL_REASON_INVALID");
  return text;
}

/**
 * <evento versao="1.00"> de cancelamento (110111), ainda sem assinatura.
 * Id = "ID" + tpEvento + chave + nSeqEvento com 2 dígitos. cOrgao é a UF da chave (24 = RN), mesmo com o SVRS autorizando.
 */
export const buildCancelEvent: BuildCancelEvent = input => {
  const sequence = input.sequence ?? 1;
  if (input.environment !== "production" && input.environment !== "homologation") throw new Error("NFCE_ENVIRONMENT_INVALID");
  if (!isValidNfceAccessKey(input.accessKey) || !isValidCnpjDigits(input.cnpj) || input.accessKey.slice(6, 20) !== input.cnpj) throw new Error("NFCE_CANCEL_KEY_INVALID");
  if (!/^\d{15}$/.test(input.protocol)) throw new Error("NFCE_CANCEL_PROTOCOL_INVALID");
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 20) throw new Error("NFCE_CANCEL_SEQUENCE_INVALID");
  const reason = cancelReasonText(input.reason);
  const eventId = `ID${NFCE_CANCEL_EVENT_TYPE}${input.accessKey}${String(sequence).padStart(2, "0")}`;
  const xml = `<evento xmlns="${NFE_NS}" versao="1.00"><infEvento Id="${eventId}"><cOrgao>${input.accessKey.slice(0, 2)}</cOrgao>`
    + `<tpAmb>${input.environment === "production" ? "1" : "2"}</tpAmb><CNPJ>${input.cnpj}</CNPJ><chNFe>${input.accessKey}</chNFe>`
    + `<dhEvento>${brasiliaIso(input.occurredAt)}</dhEvento><tpEvento>${NFCE_CANCEL_EVENT_TYPE}</tpEvento><nSeqEvento>${sequence}</nSeqEvento><verEvento>1.00</verEvento>`
    + `<detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>${input.protocol}</nProt><xJust>${escapeXml(reason)}</xJust></detEvento></infEvento></evento>`;
  return { xml, eventId };
};
