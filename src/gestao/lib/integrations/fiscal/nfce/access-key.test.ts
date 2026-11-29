import { describe, expect, it } from "vitest";
import { accessKeyCheckDigit, buildAccessKey, formatAccessKey, isAcceptableCNF, isValidAccessKey, isValidNfceAccessKey, randomCNF } from "./access-key";
import { SYNTHETIC_CNPJ } from "../certificate.test-fixture";

/** Conta de referência escrita de outro jeito (esquerda para a direita, tabela de pesos), para não repetir a implementação. */
function referenceCheckDigit(base: string): number {
  const weights = [4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const sum = base.split("").reduce((total, digit, index) => total + Number(digit) * weights[index], 0);
  const rest = sum % 11;
  return rest === 0 || rest === 1 ? 0 : 11 - rest;
}

const input = { cUF: "24", issuedAt: new Date("2026-11-08T13:00:00Z"), cnpj: SYNTHETIC_CNPJ, model: "65" as const, series: 1, number: 1, tpEmis: "1" as const, cNF: "12345679" };

describe("chave de acesso da NFC-e", () => {
  it("confere vetores fixos do dígito verificador, um para cada resto do módulo 11", () => {
    // base de 43 dígitos -> dígito esperado (restos 0 e 1 viram 0)
    const vectors: [string, number][] = [
      ["2426111122233300018165001000000002110000002", 0],
      ["2426111122233300018165001000000002110000008", 0],
      ["2426111122233300018165001000000002110000003", 9],
      ["2426111122233300018165001000000002110000009", 8],
      ["2426111122233300018165001000000002110000004", 7],
      ["2426111122233300018165001000000002110000013", 6],
      ["2426111122233300018165001000000002110000005", 5],
      ["2426111122233300018165001000000002110000014", 4],
      ["2426111122233300018165001000000002110000006", 3],
      ["2426111122233300018165001000000002110000001", 2],
      ["2426111122233300018165001000000002110000007", 1],
      ["2426111122233300018165001000000001112345678", 3],
      ["2426121122233300018165001000000123187654321", 3],
    ];
    for (const [base, digit] of vectors) {
      expect(accessKeyCheckDigit(base), base).toBe(digit);
      expect(referenceCheckDigit(base), base).toBe(digit);
      expect(isValidAccessKey(`${base}${digit}`)).toBe(true);
      expect(isValidAccessKey(`${base}${(digit + 1) % 10}`)).toBe(false);
    }
  });

  it("monta os 44 dígitos na ordem do leiaute, com série e número preenchidos com zeros", () => {
    const key = buildAccessKey({ ...input, cNF: "12345678", issuedAt: new Date("2026-11-08T13:00:00Z") });
    expect(key).toBe("24261111222333000181650010000000011123456783");
    expect(key.slice(0, 2)).toBe("24");
    expect(key.slice(2, 6)).toBe("2611");
    expect(key.slice(6, 20)).toBe(SYNTHETIC_CNPJ);
    expect(key.slice(20, 22)).toBe("65");
    expect(key.slice(22, 25)).toBe("001");
    expect(key.slice(25, 34)).toBe("000000001");
    expect(key[34]).toBe("1");
    expect(key.slice(35, 43)).toBe("12345678");
    expect(buildAccessKey({ ...input, series: 12, number: 123456789, cNF: "87654321" }).slice(22, 34)).toBe("012123456789");
    expect(isValidNfceAccessKey(key)).toBe(true);
  });

  it("usa o ano e o mês do horário de Brasília, não do UTC", () => {
    // 01/12 às 01:30 UTC ainda é 30/11 às 22:30 em Brasília
    expect(buildAccessKey({ ...input, issuedAt: new Date("2026-12-01T01:30:00Z") }).slice(2, 6)).toBe("2611");
    expect(buildAccessKey({ ...input, issuedAt: new Date("2026-12-01T03:00:00Z") }).slice(2, 6)).toBe("2612");
    expect(buildAccessKey({ ...input, issuedAt: new Date("2027-01-01T02:59:59Z") }).slice(2, 6)).toBe("2612");
  });

  it("recusa entradas fora do leiaute", () => {
    for (const changed of [{ cUF: "2" }, { cnpj: "11222333000180" }, { series: 1000 }, { series: -1 }, { number: 0 }, { number: 1_000_000_000 }, { number: 1.5 }, { cNF: "1234567" },
      { issuedAt: new Date("x") }, { model: "55" }, { tpEmis: "9" }]) {
      expect(() => buildAccessKey({ ...input, ...changed } as never), JSON.stringify(changed)).toThrow("NFCE_ACCESS_KEY_INPUT_INVALID");
    }
    expect(() => accessKeyCheckDigit("123")).toThrow("NFCE_ACCESS_KEY_INVALID");
  });

  it("só reconhece como NFC-e deste emissor a chave do RN, modelo 65 e emissão normal", () => {
    const key = buildAccessKey(input);
    const rebuilt = (base: string) => `${base}${accessKeyCheckDigit(base)}`;
    expect(isValidNfceAccessKey(key)).toBe(true);
    expect(isValidNfceAccessKey(rebuilt(`28${key.slice(2, 43)}`))).toBe(false);
    expect(isValidNfceAccessKey(rebuilt(`${key.slice(0, 20)}55${key.slice(22, 43)}`))).toBe(false);
    expect(isValidNfceAccessKey(rebuilt(`${key.slice(0, 34)}9${key.slice(35, 43)}`))).toBe(false);
    expect(isValidNfceAccessKey(`${key.slice(0, 43)}${(Number(key[43]) + 1) % 10}`)).toBe(false);
    expect(isValidNfceAccessKey("abc")).toBe(false);
  });

  it("sorteia cNF de 8 dígitos e recusa os formatos que a SEFAZ rejeita", () => {
    for (let index = 0; index < 200; index += 1) {
      const cNF = randomCNF(12345678);
      expect(cNF).toMatch(/^[1-9]\d{7}$/);
      expect(isAcceptableCNF(cNF, 12345678)).toBe(true);
    }
    expect(isAcceptableCNF("00000000", 1)).toBe(false);
    expect(isAcceptableCNF("77777777", 1)).toBe(false);
    expect(isAcceptableCNF("12345678", 1)).toBe(false);
    expect(isAcceptableCNF("00000042", 42)).toBe(false);
    expect(isAcceptableCNF("48291735", 42)).toBe(true);
  });

  it("formata a chave em 11 grupos de 4 dígitos", () => {
    expect(formatAccessKey("24261111222333000181650010000000011123456783")).toBe("2426 1111 2223 3300 0181 6500 1000 0000 0111 2345 6783");
  });
});
