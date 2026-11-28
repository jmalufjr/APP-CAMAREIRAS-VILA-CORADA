import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { certificateHolderIs } from "./certificate-holder.server";
import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ, syntheticCertificate } from "./certificate.test-fixture";
import { fiscalCompanyCnpj, isValidCnpj } from "./fiscal-company.server";

afterEach(() => vi.unstubAllEnvs());

describe("CNPJ do emitente fiscal", () => {
  it("aceita somente 14 digitos com digitos verificadores validos", () => {
    expect(isValidCnpj(SYNTHETIC_CNPJ)).toBe(true);
    expect(isValidCnpj(OTHER_SYNTHETIC_CNPJ)).toBe(true);
    for (const invalid of ["", "1122233300018", "112223330001811", "11222333000182", "11222333000191",
      "11.222.333/0001-81", " 11222333000181", "00000000000000", "11111111111111"]) {
      expect(isValidCnpj(invalid)).toBe(false);
    }
  });

  it("le FISCAL_CNPJ e falha fechado quando ausente ou invalido", () => {
    vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
    expect(fiscalCompanyCnpj()).toBe(SYNTHETIC_CNPJ);
    for (const invalid of ["", "11222333000182", "11.222.333/0001-81"]) {
      vi.stubEnv("FISCAL_CNPJ", invalid);
      expect(() => fiscalCompanyCnpj()).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
    }
  });

  it("compara o CNPJ com o titular do certificado", () => {
    const certificate = syntheticCertificate(SYNTHETIC_CNPJ);
    const pfx = Buffer.from(certificate.base64, "base64");
    expect(certificateHolderIs(pfx, certificate.passphrase, SYNTHETIC_CNPJ)).toBe(true);
    expect(certificateHolderIs(pfx, certificate.passphrase, OTHER_SYNTHETIC_CNPJ)).toBe(false);
    expect(certificateHolderIs(pfx, `${certificate.passphrase}x`, SYNTHETIC_CNPJ)).toBe(false);
    expect(certificateHolderIs(Buffer.alloc(1200, 1), certificate.passphrase, SYNTHETIC_CNPJ)).toBe(false);
    expect(certificateHolderIs(pfx, certificate.passphrase, "11222333000182")).toBe(false);
  });
});
