import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ, syntheticCertificate } from "../certificate.test-fixture";
import { dfeCollectionEnabled, dfeConfiguration, nfeAcknowledgementEnabled } from "./dfe-config.server";

const certificate = syntheticCertificate(SYNTHETIC_CNPJ);

beforeEach(() => {
  vi.stubEnv("FISCAL_DFE_SYNC_ENABLED", "true");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
  vi.stubEnv("FISCAL_NFSE_PFX_BASE64", certificate.base64);
  vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", certificate.passphrase);
  vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("FISCAL_NFE_CIENCIA_ENABLED", undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("configuração da coleta na SEFAZ", () => {
  it("só liga com o valor exato 'true'", () => {
    for (const value of [undefined, "", "false", "TRUE", "1", " true"]) {
      expect(dfeCollectionEnabled({ FISCAL_DFE_SYNC_ENABLED: value })).toBe(false);
      expect(nfeAcknowledgementEnabled({ FISCAL_NFE_CIENCIA_ENABLED: value })).toBe(false);
      vi.stubEnv("FISCAL_DFE_SYNC_ENABLED", value);
      expect(() => dfeConfiguration()).toThrow("FISCAL_DFE_SYNC_DISABLED");
    }
    expect(dfeCollectionEnabled({ FISCAL_DFE_SYNC_ENABLED: "true" })).toBe(true);
    expect(nfeAcknowledgementEnabled({ FISCAL_NFE_CIENCIA_ENABLED: "true" })).toBe(true);
  });

  it("só roda em produção: teste, prévia ou máquina local nunca consomem a fila da SEFAZ", () => {
    for (const environment of [undefined, "preview", "development"]) {
      vi.stubEnv("VERCEL_ENV", environment);
      expect(() => dfeConfiguration()).toThrow("FISCAL_DFE_PRODUCTION_ONLY");
    }
  });

  it("configuração completa: certificado em PEM, chave do acervo de 32 bytes e ciência desligada por padrão", () => {
    const configuration = dfeConfiguration();
    expect(configuration.companyCnpj).toBe(SYNTHETIC_CNPJ);
    expect(configuration.credential.keyPem).toContain("PRIVATE KEY");
    expect(configuration.archiveKey.equals(Buffer.alloc(32, 3))).toBe(true);
    expect(configuration.acknowledgementEnabled).toBe(false);
    vi.stubEnv("FISCAL_NFE_CIENCIA_ENABLED", "true");
    expect(dfeConfiguration().acknowledgementEnabled).toBe(true);
  });

  it("falha fechado quando falta ou não confere alguma peça", () => {
    vi.stubEnv("FISCAL_CNPJ", "123");
    expect(() => dfeConfiguration()).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
    vi.stubEnv("FISCAL_CNPJ", OTHER_SYNTHETIC_CNPJ);
    expect(() => dfeConfiguration()).toThrow("FISCAL_CERTIFICATE_HOLDER_MISMATCH");
    vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(16).toString("base64"));
    expect(() => dfeConfiguration()).toThrow("FISCAL_CONFIGURATION_INVALID");
    vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", undefined);
    expect(() => dfeConfiguration()).toThrow("FISCAL_CONFIGURATION_INCOMPLETE");
    vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(32, 3).toString("base64"));
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", "senha-errada");
    expect(() => dfeConfiguration()).toThrow("FISCAL_CERTIFICATE_UNREADABLE");
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", undefined);
    expect(() => dfeConfiguration()).toThrow("FISCAL_CONFIGURATION_INCOMPLETE");
  });
});
