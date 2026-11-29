import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SYNTHETIC_CNPJ } from "./certificate.test-fixture";
import {
  loadNfceCertificate, nfceCscConfigured, nfceIssuanceEnabled, nfceIssuanceEnvironment, nfceIssuanceProblems, parseNfceEmitter, readNfceConfiguration,
} from "./nfce-config.server";

// Dados fictícios: empresa, endereço e inscrição inventados.
const emitter = { xNome: "EMPRESA SINTETICA LTDA", xFant: "Pousada Sintética", xLgr: "Rua Sintética", nro: "100", xBairro: "Centro",
  cMun: "2400000", xMun: "MUNICIPIO SINTETICO", UF: "RN", CEP: "59000-000", IE: "20.000.000-0", CRT: "1" };
const base = {
  FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "homologation", FISCAL_CNPJ: SYNTHETIC_CNPJ,
  FISCAL_NFCE_EMITTER_JSON: JSON.stringify(emitter), FISCAL_NFSE_PFX_BASE64: Buffer.alloc(2000, 7).toString("base64"),
  FISCAL_NFSE_PFX_PASSPHRASE: "synthetic-passphrase", FISCAL_ISSUANCE_KEY_BASE64: Buffer.alloc(32, 1).toString("base64"),
};

// Em produção, a data de início e o tratamento da taxa de serviço são obrigatórios (decisões da contabilidade).
const production = { FISCAL_NFCE_ENVIRONMENT: "production", FISCAL_NFCE_START_DATE: "2026-12-01", FISCAL_NFCE_SERVICE_FEE_MODE: "excluded" };

describe("NFC-e configuration fails closed", () => {
  it("em produção exige a data de início e a decisão sobre a taxa de serviço; em teste valem os padrões", () => {
    expect(readNfceConfiguration(base)).toMatchObject({ ok: true, configuration: { environment: "homologation", serviceFeeMode: "excluded" } });
    expect(readNfceConfiguration({ ...base, ...production })).toMatchObject({ ok: true, configuration: { environment: "production", serviceFeeMode: "excluded" } });
    expect(readNfceConfiguration({ ...base, ...production, FISCAL_NFCE_SERVICE_FEE_MODE: "voutro" })).toMatchObject({ ok: true, configuration: { serviceFeeMode: "voutro" } });
    const withoutFee = readNfceConfiguration({ ...base, ...production, FISCAL_NFCE_SERVICE_FEE_MODE: "" });
    expect(withoutFee).toMatchObject({ ok: false });
    expect(!withoutFee.ok && withoutFee.problems).toEqual([expect.stringContaining("FISCAL_NFCE_SERVICE_FEE_MODE")]);
    expect(!withoutFee.ok && withoutFee.problems[0]).toContain("contabilidade");
    for (const value of ["", "01/12/2026", "2026-02-30"]) {
      const withoutDate = readNfceConfiguration({ ...base, ...production, FISCAL_NFCE_START_DATE: value });
      expect(!withoutDate.ok && withoutDate.problems).toEqual([expect.stringContaining("FISCAL_NFCE_START_DATE")]);
    }
    expect(nfceIssuanceProblems({ ...base, ...production })).toEqual([]);
    expect(nfceIssuanceProblems({ ...base, FISCAL_NFCE_ENVIRONMENT: "production" })).toHaveLength(2);
  });

  it("is off unless the switch is exactly true and the environment is one of the two accepted values", () => {
    expect(nfceIssuanceEnabled({})).toBe(false);
    expect(nfceIssuanceEnabled({ FISCAL_NFCE_ISSUANCE_ENABLED: "TRUE" })).toBe(false);
    expect(nfceIssuanceEnabled({ FISCAL_NFCE_ISSUANCE_ENABLED: "1" })).toBe(false);
    expect(nfceIssuanceEnabled({ FISCAL_NFCE_ISSUANCE_ENABLED: "true" })).toBe(true);
    expect(nfceIssuanceEnvironment({})).toBeNull();
    expect(nfceIssuanceEnvironment({ FISCAL_NFCE_ENVIRONMENT: "prod" })).toBeNull();
    expect(nfceIssuanceEnvironment({ FISCAL_NFCE_ENVIRONMENT: "production" })).toBe("production");
    expect(nfceIssuanceEnvironment({ FISCAL_NFCE_ENVIRONMENT: "homologation" })).toBe("homologation");
  });

  it("builds the full configuration with the documented defaults", () => {
    const read = readNfceConfiguration(base);
    expect(read).toEqual({ ok: true, configuration: {
      environment: "homologation", series: 1, serviceFeeMode: "excluded", urlChave: "www.set.rn.gov.br/nfce/consulta",
      qr: { version: "3", urlQr: "https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx" },
      emitter: { cnpj: SYNTHETIC_CNPJ, xNome: "EMPRESA SINTETICA LTDA", xFant: "Pousada Sintética", xLgr: "Rua Sintética", nro: "100",
        xBairro: "Centro", cMun: "2400000", xMun: "MUNICIPIO SINTETICO", UF: "RN", CEP: "59000000", IE: "200000000", CRT: "1" },
    } });
    expect(nfceIssuanceProblems(base)).toEqual([]);
  });

  it("reads series, fee mode, addresses and optional phone when present", () => {
    const read = readNfceConfiguration({ ...base, FISCAL_NFCE_SERIES: "7", FISCAL_NFCE_SERVICE_FEE_MODE: "voutro",
      FISCAL_NFCE_URL_CHAVE: "https://consulta.example.test/nfce", FISCAL_NFCE_URL_QR: "https://qr.example.test/consulta",
      FISCAL_NFCE_EMITTER_JSON: JSON.stringify({ ...emitter, CRT: 1, fone: "(84) 3000-0000" }) });
    expect(read).toMatchObject({ ok: true, configuration: { series: 7, serviceFeeMode: "voutro", urlChave: "consulta.example.test/nfce",
      qr: { version: "3", urlQr: "https://qr.example.test/consulta" }, emitter: { CRT: "1", fone: "8430000000" } } });
  });

  it("explains every missing or malformed value by variable name, never by value", () => {
    const read = readNfceConfiguration({ FISCAL_CNPJ: "11222333000180", FISCAL_NFCE_SERIES: "0", FISCAL_NFCE_SERVICE_FEE_MODE: "item",
      FISCAL_NFCE_QR_VERSION: "4", FISCAL_NFCE_URL_QR: "javascript:alert(1)" });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.environment).toBeNull();
    expect(read.problems).toEqual([
      "Falta escolher o ambiente da nota de consumo: teste ou produção (FISCAL_NFCE_ENVIRONMENT).",
      "Falta o CNPJ da empresa, ou ele está incorreto (FISCAL_CNPJ).",
      "Faltam os dados da empresa para a nota de consumo (FISCAL_NFCE_EMITTER_JSON).",
      "A série da nota de consumo precisa ser um número de 1 a 889 (FISCAL_NFCE_SERIES).",
      "O tratamento da taxa de serviço precisa ser \"excluded\" ou \"voutro\" (FISCAL_NFCE_SERVICE_FEE_MODE).",
      "O endereço do QR Code da nota está em formato inválido (FISCAL_NFCE_URL_QR).",
      "A versão do QR Code precisa ser 2 ou 3 (FISCAL_NFCE_QR_VERSION).",
    ]);
    expect(read.problems.join(" ")).not.toContain("11222333000180");
  });

  it("validates each field of the company data with a clear sentence", () => {
    expect(parseNfceEmitter("{not json", SYNTHETIC_CNPJ).problems).toEqual(["Os dados da empresa para a nota de consumo não estão em formato válido (FISCAL_NFCE_EMITTER_JSON)."]);
    expect(parseNfceEmitter("[]", SYNTHETIC_CNPJ).emitter).toBeNull();
    const { emitter: parsed, problems } = parseNfceEmitter(JSON.stringify({ ...emitter, xNome: "", UF: "SP", cMun: "3550308", CEP: "123", IE: "", CRT: "9", fone: "abc" }), SYNTHETIC_CNPJ);
    expect(parsed).toBeNull();
    expect(problems).toEqual([
      "Dados da empresa: confira a razão social (campo xNome de FISCAL_NFCE_EMITTER_JSON).",
      "Dados da empresa: o estado precisa ser RN (campo UF de FISCAL_NFCE_EMITTER_JSON).",
      "Dados da empresa: confira o código do município, com 7 números e começando por 24 (campo cMun de FISCAL_NFCE_EMITTER_JSON).",
      "Dados da empresa: confira o CEP, com 8 números (campo CEP de FISCAL_NFCE_EMITTER_JSON).",
      "Dados da empresa: confira a inscrição estadual (campo IE de FISCAL_NFCE_EMITTER_JSON).",
      "Dados da empresa: o regime tributário precisa ser 1 (Simples Nacional) ou 4 (MEI) (campo CRT de FISCAL_NFCE_EMITTER_JSON).",
      "Dados da empresa: confira o telefone, só números (campo fone de FISCAL_NFCE_EMITTER_JSON).",
    ]);
  });

  it("requires the security code of the configured environment only for QR version 2", () => {
    const v2 = { ...base, FISCAL_NFCE_QR_VERSION: "2" };
    const missing = readNfceConfiguration(v2);
    expect(missing).toMatchObject({ ok: false, problems: [expect.stringContaining("FISCAL_NFCE_CSC_HOMOLOGATION e FISCAL_NFCE_CSC_ID_HOMOLOGATION")] });
    expect(nfceCscConfigured(v2)).toBe(false);
    const csc = "00000000-0000-4000-8000-000000000000";
    expect(readNfceConfiguration({ ...v2, FISCAL_NFCE_CSC_HOMOLOGATION: csc, FISCAL_NFCE_CSC_ID_HOMOLOGATION: "000001" }))
      .toMatchObject({ ok: true, configuration: { qr: { version: "2", csc, cscId: "1" } } });
    // nomes antigos continuam valendo, só para o ambiente de teste
    expect(readNfceConfiguration({ ...v2, NFCE_HOMOLOGATION_CSC: csc, NFCE_HOMOLOGATION_CSC_ID: "1" })).toMatchObject({ ok: true });
    expect(readNfceConfiguration({ ...v2, FISCAL_NFCE_ENVIRONMENT: "production", NFCE_HOMOLOGATION_CSC: csc, NFCE_HOMOLOGATION_CSC_ID: "1" })).toMatchObject({ ok: false });
    // o código de teste nunca serve para produção, e o de produção tem o seu próprio nome
    expect(readNfceConfiguration({ ...v2, FISCAL_NFCE_ENVIRONMENT: "production", FISCAL_NFCE_CSC_HOMOLOGATION: csc, FISCAL_NFCE_CSC_ID_HOMOLOGATION: "1" })).toMatchObject({ ok: false });
    expect(readNfceConfiguration({ ...v2, ...production, FISCAL_NFCE_CSC_PRODUCTION: csc, FISCAL_NFCE_CSC_ID_PRODUCTION: "2" }))
      .toMatchObject({ ok: true, configuration: { environment: "production", qr: { cscId: "2" } } });
    // par incompleto ou malformado não é aproveitado
    expect(readNfceConfiguration({ ...v2, FISCAL_NFCE_CSC_HOMOLOGATION: csc })).toMatchObject({ ok: false });
    expect(readNfceConfiguration({ ...v2, FISCAL_NFCE_CSC_HOMOLOGATION: "curto", FISCAL_NFCE_CSC_ID_HOMOLOGATION: "1" })).toMatchObject({ ok: false });
    expect(nfceCscConfigured({ ...v2, FISCAL_NFCE_CSC_HOMOLOGATION: csc, FISCAL_NFCE_CSC_ID_HOMOLOGATION: "1" })).toBe(true);
  });

  it("loads the certificate only when complete, and lists what blocks issuance in plain sentences", () => {
    const certificate = loadNfceCertificate(base);
    expect(certificate).toMatchObject({ passphrase: "synthetic-passphrase", cnpj: SYNTHETIC_CNPJ });
    expect(certificate.pfx).toHaveLength(2000);
    expect(() => loadNfceCertificate({ ...base, FISCAL_NFSE_PFX_BASE64: undefined })).toThrow("CERTIFICATE_MISSING");
    expect(() => loadNfceCertificate({ ...base, FISCAL_NFSE_PFX_PASSPHRASE: "" })).toThrow("CERTIFICATE_MISSING");
    expect(() => loadNfceCertificate({ ...base, FISCAL_NFSE_PFX_BASE64: "AAAA" })).toThrow("CERTIFICATE_INVALID");
    expect(() => loadNfceCertificate({ ...base, FISCAL_CNPJ: "123" })).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
    expect(nfceIssuanceProblems({})[0]).toBe("A emissão de notas de consumo ainda não foi ligada no servidor.");
    expect(nfceIssuanceProblems({ ...base, FISCAL_NFSE_PFX_BASE64: undefined, FISCAL_ISSUANCE_KEY_BASE64: "AAAA" })).toEqual([
      "Falta o certificado digital da empresa no servidor.", "Falta a chave que protege as notas guardadas no servidor."]);
  });
});
