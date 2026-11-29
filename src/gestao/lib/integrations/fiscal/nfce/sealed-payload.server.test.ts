import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { nfceSealScope, sealNfcePayload, unsealNfcePayload } from "./sealed-payload.server";
import type { NfceSealedPayload } from "./types";

const identity = { property_id: "0D9F1D2C-0000-4000-8000-000000000001", environment: "homologation" as const,
  account_id: "11111111-1111-4111-8111-111111111111", request_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const payload: NfceSealedPayload = { version: 1, consumer: { cpf: "52998224725" },
  account: { id: identity.account_id, version: 3, paidAt: "2026-11-20T12:00:00-03:00", paymentMethod: "pix", paidCents: 1650 },
  items: [{ lineNumber: 1, category: "minibar", productId: "44444444-4444-4444-8444-444444444444", description: "Produto sintético", quantity: 3,
    unitPriceCents: 500, totalCents: 1500, catalogVersion: "2026-11-08", catalogSourceRow: 7, unit: "UN", ncm: "22011000", cest: "0300504", cfop: "5405",
    icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04" }],
  payments: [{ tPag: "17", amountCents: 1500, tpIntegra: "2" }], signedXml: "<NFe>sintética</NFe>" };

beforeEach(() => vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", Buffer.alloc(32, 7).toString("base64")));
afterEach(() => vi.unstubAllEnvs());

describe("conteúdo cifrado da NFC-e", () => {
  it("cifra e abre o conteúdo inteiro, sem deixar CPF nem XML legíveis", () => {
    const sealed = sealNfcePayload(payload, identity);
    expect(sealed).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(sealed.length).toBeGreaterThanOrEqual(40);
    expect(Buffer.from(sealed, "base64").toString("latin1")).not.toContain("52998224725");
    expect(Buffer.from(sealed, "base64").toString("latin1")).not.toContain("<NFe>");
    expect(unsealNfcePayload({ ...identity, sealed_payload: sealed })).toEqual(payload);
    expect(sealNfcePayload(payload, identity)).not.toBe(sealed);
  });

  it("o conteúdo só abre na linha para a qual foi cifrado", () => {
    const sealed = sealNfcePayload(payload, identity);
    for (const change of [{ environment: "production" as const }, { account_id: "22222222-2222-4222-8222-222222222222" },
      { request_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }, { property_id: "0d9f1d2c-0000-4000-8000-000000000002" }]) {
      expect(() => unsealNfcePayload({ ...identity, ...change, sealed_payload: sealed })).toThrow("FISCAL_PAYLOAD_INVALID");
    }
    // maiúsculas e minúsculas do mesmo id são a mesma linha
    expect(unsealNfcePayload({ ...identity, property_id: identity.property_id.toLowerCase(), sealed_payload: sealed }).version).toBe(1);
    expect(nfceSealScope(identity)).toBe("nfce:0d9f1d2c-0000-4000-8000-000000000001:homologation:11111111-1111-4111-8111-111111111111:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  });

  it("recusa conteúdo adulterado, truncado ou de outra chave", () => {
    const sealed = sealNfcePayload(payload, identity);
    const bytes = Buffer.from(sealed, "base64");
    bytes[bytes.length - 1] ^= 1;
    expect(() => unsealNfcePayload({ ...identity, sealed_payload: bytes.toString("base64") })).toThrow("FISCAL_PAYLOAD_INVALID");
    expect(() => unsealNfcePayload({ ...identity, sealed_payload: "AAAA" })).toThrow("FISCAL_PAYLOAD_INVALID");
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", Buffer.alloc(32, 8).toString("base64"));
    expect(() => unsealNfcePayload({ ...identity, sealed_payload: sealed })).toThrow("FISCAL_PAYLOAD_INVALID");
  });

  it("falha fechado sem a chave ou com identidade incompleta", () => {
    expect(() => sealNfcePayload(payload, { ...identity, request_id: "" })).toThrow("FISCAL_SCOPE_INVALID");
    expect(() => sealNfcePayload(payload, { ...identity, account_id: "a:b" })).toThrow("FISCAL_SCOPE_INVALID");
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", "");
    expect(() => sealNfcePayload(payload, identity)).toThrow("FISCAL_KEY_MISSING");
    expect(() => unsealNfcePayload({ ...identity, sealed_payload: "AAAA" })).toThrow("FISCAL_KEY_MISSING");
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", Buffer.alloc(16, 1).toString("base64"));
    expect(() => sealNfcePayload(payload, identity)).toThrow("FISCAL_KEY_MISSING");
  });
});
