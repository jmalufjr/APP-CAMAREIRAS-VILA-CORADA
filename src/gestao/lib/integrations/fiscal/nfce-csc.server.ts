import "server-only";

import { buildNfceHomologationQrV2Payload } from "./nfce-csc";

/** No production fallback: a missing homologation credential stops QR generation. */
export function buildConfiguredNfceHomologationQrV2Payload(accessKey: string): string {
  const csc = process.env.NFCE_HOMOLOGATION_CSC;
  const cscId = process.env.NFCE_HOMOLOGATION_CSC_ID;
  if (!csc || !cscId) throw new Error("NFCE_HOMOLOGATION_CSC_NOT_CONFIGURED");
  return buildNfceHomologationQrV2Payload({ accessKey, cscId, csc });
}
