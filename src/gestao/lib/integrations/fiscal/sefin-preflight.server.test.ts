import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ, syntheticCertificate } from "./certificate.test-fixture";
import { checkSefinRestrictedTransport } from "./sefin-preflight.server";

afterEach(() => vi.unstubAllEnvs());

describe("SEFIN restricted transport preflight", () => {
  it("fails closed without server credentials", async () => {
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", "");
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", "");
    const probe = vi.fn();
    expect(await checkSefinRestrictedTransport(probe)).toBe("credentials_missing");
    expect(probe).not.toHaveBeenCalled();
  });

  it("rejects malformed certificate material before network access", async () => {
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", "not-base64!!!");
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", "synthetic");
    const probe = vi.fn();
    expect(await checkSefinRestrictedTransport(probe)).toBe("credentials_invalid");
    expect(probe).not.toHaveBeenCalled();
  });

  it("recusa, antes de qualquer acesso a rede, certificado de outra empresa ou FISCAL_CNPJ invalido", async () => {
    const certificate = syntheticCertificate(SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", certificate.base64);
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", certificate.passphrase);
    const probe = vi.fn(async () => 200);
    for (const cnpj of ["", "11222333000182", OTHER_SYNTHETIC_CNPJ]) {
      vi.stubEnv("FISCAL_CNPJ", cnpj);
      expect(await checkSefinRestrictedTransport(probe)).toBe("credentials_invalid");
    }
    vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", Buffer.alloc(1200, 1).toString("base64"));
    expect(await checkSefinRestrictedTransport(probe)).toBe("credentials_invalid");
    expect(probe).not.toHaveBeenCalled();
  });

  it("distinguishes a successful read-only handshake from rejection and network failure", async () => {
    const certificate = syntheticCertificate(SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", certificate.base64);
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", certificate.passphrase);
    expect(await checkSefinRestrictedTransport(async () => 200)).toBe("transport_verified");
    expect(await checkSefinRestrictedTransport(async () => 403)).toBe("transport_rejected");
    expect(await checkSefinRestrictedTransport(async () => { throw new Error("private API response"); }))
      .toBe("transport_unavailable");
  });
});
