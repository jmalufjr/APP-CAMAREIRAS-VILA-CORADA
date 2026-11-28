import { describe, expect, it } from "vitest";
import { buildNfceHomologationQrV2Payload } from "./nfce-csc";

const accessKey = "24260112345678000195650010000000011123456780";
const syntheticCsc = "12345678-1234-1234-1234-123456789abc";

describe("NFC-e homologation CSC", () => {
  it("creates the v2 homologation payload without exposing the CSC", () => {
    const result = buildNfceHomologationQrV2Payload({ accessKey, cscId: "000001", csc: syntheticCsc });
    const parameters = `${accessKey}|2|2|1`;
    expect(result).toBe(`${parameters}|E3C61EEBB47F642EEE746B4F5B4D8FCD924372FE`);
    expect(result).not.toContain(syntheticCsc);
  });

  it("rejects another state, document model, invalid identifier and changed CSC", () => {
    expect(() => buildNfceHomologationQrV2Payload({ accessKey: `28${accessKey.slice(2)}`, cscId: "1", csc: syntheticCsc })).toThrow("NFCE_HOMOLOGATION_ACCESS_KEY_INVALID");
    expect(() => buildNfceHomologationQrV2Payload({ accessKey: `${accessKey.slice(0, 20)}55${accessKey.slice(22)}`, cscId: "1", csc: syntheticCsc })).toThrow("NFCE_HOMOLOGATION_ACCESS_KEY_INVALID");
    expect(() => buildNfceHomologationQrV2Payload({ accessKey, cscId: "0", csc: syntheticCsc })).toThrow("NFCE_HOMOLOGATION_CSC_ID_INVALID");
    expect(() => buildNfceHomologationQrV2Payload({ accessKey, cscId: "1", csc: `${syntheticCsc} ` })).toThrow("NFCE_HOMOLOGATION_CSC_INVALID");
  });
});
