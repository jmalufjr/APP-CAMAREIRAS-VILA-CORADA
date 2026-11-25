import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { adnCollectionConfigured, adnConfiguration } from "./adn-config.server";
import { SYNTHETIC_CNPJ } from "./certificate.test-fixture";

afterEach(() => vi.unstubAllEnvs());

function configuredEnvironment() {
  vi.stubEnv("FISCAL_ADN_SYNC_ENABLED", "true");
  vi.stubEnv("FISCAL_ADN_ENVIRONMENT", "production");
  vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("FISCAL_NFSE_PFX_BASE64", Buffer.alloc(1200, 9).toString("base64"));
  vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", "synthetic");
  vi.stubEnv("SUPABASE_URL", "https://synthetic.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
}

describe("ADN server configuration", () => {
  it("reuses the existing company certificate without requiring a duplicate secret", () => {
    configuredEnvironment();
    vi.stubEnv("FISCAL_ADN_PFX_BASE64", "");
    vi.stubEnv("FISCAL_ADN_PFX_PASSPHRASE", "");
    expect(adnCollectionConfigured()).toBe(true);
    const config = adnConfiguration();
    expect(config.companyCnpj).toBe(SYNTHETIC_CNPJ);
    expect(config.pfx.length).toBe(1200);
    expect(config.archiveKey.length).toBe(32);
  });

  it("rejects a partially supplied ADN certificate and a missing or malformed company", () => {
    configuredEnvironment();
    vi.stubEnv("FISCAL_ADN_PFX_BASE64", Buffer.alloc(1200, 8).toString("base64"));
    vi.stubEnv("FISCAL_ADN_PFX_PASSPHRASE", "");
    expect(adnCollectionConfigured()).toBe(false);
    expect(() => adnConfiguration()).toThrow("FISCAL_CONFIGURATION_INCOMPLETE");
    vi.stubEnv("FISCAL_ADN_PFX_BASE64", "");
    for (const invalid of ["", "1122233300018", "11222333000182", "11.222.333/0001-81"]) {
      vi.stubEnv("FISCAL_CNPJ", invalid);
      expect(adnCollectionConfigured()).toBe(false);
      expect(() => adnConfiguration()).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
    }
  });
});
