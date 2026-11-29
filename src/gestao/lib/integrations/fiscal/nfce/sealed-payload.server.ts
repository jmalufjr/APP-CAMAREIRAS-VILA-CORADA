import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { NfceEnvironment } from "../notes-contract";
import type { NfceSealedPayload } from "./types";

/**
 * Cifra do conteúdo de gestao.nfce_documents.sealed_payload. Mesmo formato das notas de hospedagem:
 * AES-256-GCM com a chave FISCAL_ISSUANCE_KEY_BASE64 (32 bytes), gravado como base64(iv[12] | tag[16] | texto cifrado).
 * O AAD prende o conteúdo à linha: trocar o blob de uma nota para outra faz a abertura falhar.
 */
export type NfceSealIdentity = {
  property_id: string;
  environment: NfceEnvironment;
  account_id: string;
  request_id: string;
};

function key(): Buffer {
  const value = Buffer.from(process.env.FISCAL_ISSUANCE_KEY_BASE64 ?? "", "base64");
  if (value.length !== 32) throw new Error("FISCAL_KEY_MISSING");
  return value;
}

/** Todos os campos são conhecidos antes da primeira gravação e nunca mudam na linha. */
export function nfceSealScope(identity: NfceSealIdentity): string {
  const parts = [identity.property_id, identity.environment, identity.account_id, identity.request_id];
  if (parts.some(part => typeof part !== "string" || !part || part.includes(":"))) throw new Error("FISCAL_SCOPE_INVALID");
  return `nfce:${parts.map(part => part.toLowerCase()).join(":")}`;
}

export function sealNfcePayload(payload: NfceSealedPayload, identity: NfceSealIdentity): string {
  const secret = key();
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", secret, iv);
    cipher.setAAD(Buffer.from(nfceSealScope(identity)));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
  } finally {
    secret.fill(0);
  }
}

/** Abre o conteúdo de uma linha de gestao.nfce_documents (ou de um evento dela, com a identidade da linha). */
export function unsealNfcePayload(row: NfceSealIdentity & { sealed_payload: string }): NfceSealedPayload {
  const secret = key();
  try {
    const value = Buffer.from(row.sealed_payload, "base64");
    if (value.length < 29) throw new Error("FISCAL_PAYLOAD_INVALID");
    const decipher = createDecipheriv("aes-256-gcm", secret, value.subarray(0, 12));
    decipher.setAAD(Buffer.from(nfceSealScope(row)));
    decipher.setAuthTag(value.subarray(12, 28));
    const payload = JSON.parse(Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8")) as NfceSealedPayload;
    if (!payload || typeof payload !== "object" || payload.version !== 1) throw new Error("FISCAL_PAYLOAD_INVALID");
    return payload;
  } catch (caught) {
    if (caught instanceof Error && caught.message === "FISCAL_SCOPE_INVALID") throw caught;
    throw new Error("FISCAL_PAYLOAD_INVALID");
  } finally {
    secret.fill(0);
  }
}
