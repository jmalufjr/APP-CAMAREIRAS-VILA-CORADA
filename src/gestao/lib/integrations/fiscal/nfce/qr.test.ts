import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildNfceHomologationQrV2Payload } from "../nfce-csc";
import { accessKeyCheckDigit } from "./access-key";
import { assertQrBaseUrl, buildNfceOnlineQrV2Payload, buildNfceOnlineQrV3Payload, buildQrCodeUrl } from "./qr";
import { SYNTHETIC_CSC, URL_QR } from "./nfce.test-fixture";

/** Mesma chave e mesmo CSC sintético do teste já existente em ../nfce-csc.test.ts. */
const cscTestKey = "24260112345678000195650010000000011123456780";
const cscTestHash = "E3C61EEBB47F642EEE746B4F5B4D8FCD924372FE";

function syntheticAccessKey() {
  const base = "2426111122233300018165001000000001112345678";
  return `${base}${accessKeyCheckDigit(base)}`;
}

describe("QR Code v2 (com CSC)", () => {
  it("reproduz o vetor do teste de homologação já existente", () => {
    const url = buildQrCodeUrl({ accessKey: cscTestKey, environment: "homologation", qr: { version: "2", urlQr: URL_QR, cscId: "000001", csc: SYNTHETIC_CSC } });
    expect(url).toBe(`${URL_QR}?p=${cscTestKey}|2|2|1|${cscTestHash}`);
    expect(url).not.toContain(SYNTHETIC_CSC);
    // E continua igual à função antiga, que só sabia homologação.
    expect(url).toBe(`${URL_QR}?p=${buildNfceHomologationQrV2Payload({ accessKey: cscTestKey, cscId: "000001", csc: SYNTHETIC_CSC })}`);
  });

  it("em produção troca só o ambiente, e o hash acompanha", () => {
    const payload = buildNfceOnlineQrV2Payload({ accessKey: cscTestKey, environment: "production", cscId: "12", csc: SYNTHETIC_CSC });
    const parameters = `${cscTestKey}|2|1|12`;
    expect(payload).toBe(`${parameters}|${createHash("sha1").update(`${parameters}${SYNTHETIC_CSC}`, "utf8").digest("hex").toUpperCase()}`);
    expect(payload).not.toContain(cscTestHash);
  });

  it("recusa outra UF, outro modelo, identificador zerado e CSC alterado", () => {
    const qr = { version: "2" as const, urlQr: URL_QR, cscId: "1", csc: SYNTHETIC_CSC };
    expect(() => buildQrCodeUrl({ accessKey: `28${cscTestKey.slice(2)}`, environment: "homologation", qr })).toThrow("NFCE_QR_V2_ACCESS_KEY_INVALID");
    expect(() => buildQrCodeUrl({ accessKey: `${cscTestKey.slice(0, 20)}55${cscTestKey.slice(22)}`, environment: "homologation", qr })).toThrow("NFCE_QR_V2_ACCESS_KEY_INVALID");
    expect(() => buildQrCodeUrl({ accessKey: cscTestKey, environment: "homologation", qr: { ...qr, cscId: "0" } })).toThrow("NFCE_QR_V2_CSC_ID_INVALID");
    expect(() => buildQrCodeUrl({ accessKey: cscTestKey, environment: "homologation", qr: { ...qr, csc: `${SYNTHETIC_CSC} ` } })).toThrow("NFCE_QR_V2_CSC_INVALID");
    expect(() => buildQrCodeUrl({ accessKey: cscTestKey, environment: "sandbox" as never, qr })).toThrow("NFCE_ENVIRONMENT_INVALID");
  });
});

describe("QR Code v3 (sem CSC), porte de nfce-qr-v3.ts", () => {
  it("usa só a chave, a versão e o ambiente", () => {
    const key = syntheticAccessKey();
    expect(buildNfceOnlineQrV3Payload(key, "homologation")).toBe(`${key}|3|2`);
    expect(buildNfceOnlineQrV3Payload(key, "production")).toBe(`${key}|3|1`);
    expect(buildQrCodeUrl({ accessKey: key, environment: "production", qr: { version: "3", urlQr: URL_QR } })).toBe(`${URL_QR}?p=${key}|3|1`);
  });

  it("recusa outra UF, outro modelo, outro tipo de emissão e dígito verificador errado", () => {
    const key = syntheticAccessKey();
    for (const changed of [
      `28${key.slice(2)}`,
      `${key.slice(0, 20)}55${key.slice(22)}`,
      `${key.slice(0, 34)}9${key.slice(35)}`,
      `${key.slice(0, 43)}${(Number(key[43]) + 1) % 10}`,
    ]) {
      expect(() => buildNfceOnlineQrV3Payload(changed, "production")).toThrow("NFCE_QR_V3_ACCESS_KEY_INVALID");
    }
  });
});

describe("endereço base do QR Code", () => {
  it("aceita http(s) sem parâmetros e recusa o resto", () => {
    expect(assertQrBaseUrl(URL_QR)).toBe(URL_QR);
    expect(assertQrBaseUrl("http://nfce.set.rn.gov.br/consultarNFCe.aspx")).toContain("http://");
    for (const bad of ["", "nfce.sefaz.rn.gov.br/consultarNFCe.aspx", `${URL_QR}?p=`, `${URL_QR}#x`, "https://exemplo.test/a b", "https://exemplo.test/<x>", "javascript:alert(1)"]) {
      expect(() => assertQrBaseUrl(bad), bad).toThrow("NFCE_QR_URL_INVALID");
    }
    expect(() => buildQrCodeUrl({ accessKey: syntheticAccessKey(), environment: "production", qr: { version: "4", urlQr: URL_QR } as never })).toThrow("NFCE_QR_VERSION_INVALID");
  });
});
