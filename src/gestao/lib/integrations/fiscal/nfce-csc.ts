import { createHash } from "node:crypto";

export type HomologationCsc = {
  accessKey: string;
  cscId: string;
  csc: string;
};

/**
 * Builds only the QR Code v2 payload for an RN NFC-e in homologation.
 * The CSC never appears in the returned payload; this does not sign or issue an invoice.
 */
export function buildNfceHomologationQrV2Payload({ accessKey, cscId, csc }: HomologationCsc): string {
  if (!/^\d{44}$/.test(accessKey) || !accessKey.startsWith("24") || accessKey.slice(20, 22) !== "65") {
    throw new Error("NFCE_HOMOLOGATION_ACCESS_KEY_INVALID");
  }
  if (!/^\d{1,6}$/.test(cscId) || Number(cscId) === 0) {
    throw new Error("NFCE_HOMOLOGATION_CSC_ID_INVALID");
  }
  // Keep the CSC byte-for-byte. RN's supplied homologation code is UUID-shaped.
  if (!/^[A-Za-z0-9-]{16,36}$/.test(csc)) {
    throw new Error("NFCE_HOMOLOGATION_CSC_INVALID");
  }

  const parameters = `${accessKey}|2|2|${Number(cscId)}`;
  const hash = createHash("sha1").update(`${parameters}${csc}`, "utf8").digest("hex").toUpperCase();
  return `${parameters}|${hash}`;
}
