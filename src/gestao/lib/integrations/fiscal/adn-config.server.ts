import "server-only";

import type { AdnEnvironment } from "./adn-readonly.server";
import { fiscalCompanyCnpj } from "./fiscal-company.server";


export type AdnConfiguration = {
  environment: AdnEnvironment;
  companyCnpj: string;
  pfx: Buffer;
  passphrase: string;
  archiveKey: Buffer;
  supabaseUrl: string;
  supabaseKey: string;
};

function certificateSecrets() {
  if (process.env.FISCAL_ADN_PFX_BASE64 || process.env.FISCAL_ADN_PFX_PASSPHRASE) {
    return {
      base64: process.env.FISCAL_ADN_PFX_BASE64,
      passphrase: process.env.FISCAL_ADN_PFX_PASSPHRASE,
    };
  }
  // ADN and SEFIN accept the company's e-CNPJ. Reuse the provisioned server secret.
  return {
    base64: process.env.FISCAL_NFSE_PFX_BASE64,
    passphrase: process.env.FISCAL_NFSE_PFX_PASSPHRASE,
  };
}

/** Configuration only; it never probes ADN or claims that a batch was imported. */
export function adnCollectionConfigured(): boolean {
  if (process.env.FISCAL_ADN_ENVIRONMENT !== "production") return false;
  try {
    const settings = adnConfiguration();
    settings.pfx.fill(0);
    settings.archiveKey.fill(0);
    return true;
  } catch {
    return false;
  }
}

export function adnConfiguration(): AdnConfiguration {
  if (process.env.FISCAL_ADN_SYNC_ENABLED !== "true") throw new Error("FISCAL_SYNC_DISABLED");
  const environment = process.env.FISCAL_ADN_ENVIRONMENT;
  if (environment !== "production" && environment !== "restricted") throw new Error("FISCAL_ENVIRONMENT_UNCONFIGURED");
  const companyCnpj = fiscalCompanyCnpj();
  const { base64, passphrase } = certificateSecrets();
  const archiveKeyBase64 = process.env.FISCAL_ARCHIVE_KEY_BASE64;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base64 || !passphrase || !archiveKeyBase64 || !supabaseUrl || !supabaseKey) {
    throw new Error("FISCAL_CONFIGURATION_INCOMPLETE");
  }
  const pfx = Buffer.from(base64, "base64");
  const archiveKey = Buffer.from(archiveKeyBase64, "base64");
  if (pfx.length < 1000 || pfx.length > 48000 || archiveKey.length !== 32) {
    pfx.fill(0);
    archiveKey.fill(0);
    throw new Error("FISCAL_CONFIGURATION_INVALID");
  }
  return { environment, companyCnpj, pfx, passphrase, archiveKey, supabaseUrl, supabaseKey };
}
