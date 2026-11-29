import "server-only";

import { fiscalCompanyCnpj } from "../fiscal-company.server";
import { loadDfeCredential, type DfeCredential } from "./dfe-certificate.server";

/**
 * Configuração da coleta de NF-e e CT-e na SEFAZ. Tudo vem de variáveis de servidor e falha fechado:
 * sem a chave FISCAL_DFE_SYNC_ENABLED exatamente "true" nada é consultado.
 *
 * Só produção de verdade: a SEFAZ guarda UM único "último NSU" por CNPJ. Se um ambiente de teste consultasse
 * com o certificado real, levaria documentos da fila e a produção ficaria com um buraco. Por isso a coleta só
 * roda com VERCEL_ENV=production.
 */

export type DfeConfiguration = {
  companyCnpj: string;
  credential: DfeCredential;
  /** Chave do acervo (FISCAL_ARCHIVE_KEY_BASE64). Quem recebe zera ao terminar. */
  archiveKey: Buffer;
  /** Ciência da Operação (210210) automática para NF-e em resumo. */
  acknowledgementEnabled: boolean;
};

export function dfeCollectionEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.FISCAL_DFE_SYNC_ENABLED === "true";
}

export function nfeAcknowledgementEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.FISCAL_NFE_CIENCIA_ENABLED === "true";
}

export function dfeConfiguration(): DfeConfiguration {
  if (!dfeCollectionEnabled()) throw new Error("FISCAL_DFE_SYNC_DISABLED");
  if (process.env.VERCEL_ENV !== "production") throw new Error("FISCAL_DFE_PRODUCTION_ONLY");
  const companyCnpj = fiscalCompanyCnpj();
  const pfxBase64 = process.env.FISCAL_NFSE_PFX_BASE64;
  const passphrase = process.env.FISCAL_NFSE_PFX_PASSPHRASE;
  const archiveKeyBase64 = process.env.FISCAL_ARCHIVE_KEY_BASE64;
  if (!pfxBase64 || !passphrase || !archiveKeyBase64) throw new Error("FISCAL_CONFIGURATION_INCOMPLETE");
  const pfx = Buffer.from(pfxBase64, "base64");
  const archiveKey = Buffer.from(archiveKeyBase64, "base64");
  try {
    if (archiveKey.length !== 32) throw new Error("FISCAL_CONFIGURATION_INVALID");
    const credential = loadDfeCredential(pfx, passphrase, companyCnpj);
    return { companyCnpj, credential, archiveKey, acknowledgementEnabled: nfeAcknowledgementEnabled() };
  } catch (caught) {
    archiveKey.fill(0);
    throw caught instanceof Error && /^FISCAL_[A-Z0-9_]{3,60}$/.test(caught.message) ? caught : new Error("FISCAL_CONFIGURATION_INVALID");
  } finally {
    pfx.fill(0);
  }
}
