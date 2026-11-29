import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isValidCnpj as companyIsValidCnpj } from "./fiscal-company.server";
import { parseRecipient, validTaxDocument } from "./invoice";
import { isValidCnpjDigits, isValidCpf as coreIsValidCpf, onlyDigits as coreOnlyDigits } from "./nfce/text";
import { formatTaxId, isValidCnpj, isValidCpf, isValidTaxId, maskTaxId, onlyDigits, taxIdKind } from "./tax-id";

// Documentos de exemplo dos manuais do dígito verificador: não pertencem a ninguém.
const CPF = "11144477735";
const OTHER_CPF = "52998224725";
const CNPJ = "11222333000181";
const OTHER_CNPJ = "11444777000161";

describe("CPF e CNPJ: uma conta só para todo o sistema", () => {
  it("tira tudo o que não é número", () => {
    expect(onlyDigits("111.444.777-35")).toBe(CPF);
    expect(onlyDigits(" 11.222.333/0001-81 ")).toBe(CNPJ);
    expect(onlyDigits("abc")).toBe("");
    expect(onlyDigits(null)).toBe("");
    expect(onlyDigits(undefined)).toBe("");
  });

  it("confere os dois dígitos verificadores do CPF", () => {
    expect(isValidCpf(CPF)).toBe(true);
    expect(isValidCpf(OTHER_CPF)).toBe(true);
    // um dígito errado em cada posição verificadora
    expect(isValidCpf("11144477734")).toBe(false);
    expect(isValidCpf("11144477745")).toBe(false);
    // números trocados de lugar
    expect(isValidCpf("11144477753")).toBe(false);
    // sequência repetida passa na conta, mas não é CPF
    for (let digit = 0; digit <= 9; digit += 1) expect(isValidCpf(String(digit).repeat(11))).toBe(false);
    // só 11 números, sem máscara
    for (const value of ["", "111.444.777-35", "1114447773", "111444777350", CNPJ, " 11144477735", "1114447773a"]) expect(isValidCpf(value), value).toBe(false);
    expect(isValidCpf(undefined as unknown as string)).toBe(false);
    expect(isValidCpf(11144477735 as unknown as string)).toBe(false);
  });

  it("confere os dois dígitos verificadores do CNPJ", () => {
    expect(isValidCnpj(CNPJ)).toBe(true);
    expect(isValidCnpj(OTHER_CNPJ)).toBe(true);
    expect(isValidCnpj("11222333000180")).toBe(false);
    expect(isValidCnpj("11222333000191")).toBe(false);
    expect(isValidCnpj("11222333000118")).toBe(false);
    for (let digit = 0; digit <= 9; digit += 1) expect(isValidCnpj(String(digit).repeat(14))).toBe(false);
    for (const value of ["", "11.222.333/0001-81", "1122233300018", "112223330001810", CPF, "1122233300018a"]) expect(isValidCnpj(value), value).toBe(false);
    expect(isValidCnpj(null as unknown as string)).toBe(false);
  });

  it("diz se é CPF ou CNPJ pela quantidade de números e aceita os dois com ou sem máscara", () => {
    expect(taxIdKind(CPF)).toBe("cpf");
    expect(taxIdKind("111.444.777-35")).toBe("cpf");
    expect(taxIdKind("11.222.333/0001-81")).toBe("cnpj");
    for (const value of ["", "123", "1114447773", "111444777351", "112223330001811", null, undefined]) expect(taxIdKind(value)).toBeNull();
    expect(isValidTaxId("111.444.777-35")).toBe(true);
    expect(isValidTaxId("11.222.333/0001-81")).toBe(true);
    expect(isValidTaxId("111.444.777-34")).toBe(false);
    expect(isValidTaxId("11.222.333/0001-80")).toBe(false);
    expect(isValidTaxId("")).toBe(false);
    expect(isValidTaxId(null)).toBe(false);
  });

  it("formata o documento inteiro e também enquanto a pessoa digita", () => {
    expect(formatTaxId(CPF)).toBe("111.444.777-35");
    expect(formatTaxId(CNPJ)).toBe("11.222.333/0001-81");
    expect(formatTaxId("111.444.777-35")).toBe("111.444.777-35");
    expect(["", "1", "111", "1114", "111444", "1114447", "111444777", "1114447773"].map(formatTaxId))
      .toEqual(["", "1", "111", "111.4", "111.444", "111.444.7", "111.444.777", "111.444.777-3"]);
    expect(["112223330001", "1122233300018"].map(formatTaxId)).toEqual(["11.222.333/0001", "11.222.333/0001-8"]);
    // o que passa de 14 números é descartado
    expect(formatTaxId("112223330001819999")).toBe("11.222.333/0001-81");
    expect(formatTaxId(null)).toBe("");
  });

  it("mascara o documento para a tela sem deixar reconstruir o número", () => {
    expect(maskTaxId(CPF)).toBe("***.444.777-**");
    expect(maskTaxId("111.444.777-35")).toBe("***.444.777-**");
    expect(maskTaxId(CNPJ)).toBe("**.222.333/0001-**");
    // texto que não é documento nunca volta como veio
    for (const value of ["", "123", "nome de alguém", null, undefined]) expect(maskTaxId(value)).toBe("");
  });
});

describe("as contas antigas agora são a mesma função", () => {
  it("a empresa emitente, o núcleo da nota de consumo e a nota de hospedagem usam a conta de tax-id", () => {
    expect(companyIsValidCnpj).toBe(isValidCnpj);
    expect(isValidCnpjDigits).toBe(isValidCnpj);
    expect(coreIsValidCpf).toBe(isValidCpf);
    expect(coreOnlyDigits).toBe(onlyDigits);
    for (const value of [CPF, OTHER_CPF, CNPJ, OTHER_CNPJ]) expect(validTaxDocument(value), value).toBe(true);
    // a nota de hospedagem só aceita o documento já sem máscara, como antes
    for (const value of ["11144477734", "11222333000180", "111.444.777-35", "00000000000", "00000000000000", "", "123"]) expect(validTaxDocument(value), value).toBe(false);
  });

  it("tomador da nota de hospedagem: CPF ou CNPJ com dígito errado é recusado; com nome e dígitos certos, passa", () => {
    expect(parseRecipient({ document: "111.444.777-35", name: "Hóspede Sintético", email: "" })).toEqual({ document: CPF, name: "Hóspede Sintético", email: "" });
    expect(parseRecipient({ document: "11.222.333/0001-81", name: "EMPRESA SINTETICA LTDA", email: "financeiro@example.test" }))
      .toEqual({ document: CNPJ, name: "EMPRESA SINTETICA LTDA", email: "financeiro@example.test" });
    expect(parseRecipient({ document: "111.444.777-34", name: "Hóspede Sintético", email: "" })).toBeNull();
    expect(parseRecipient({ document: "11.222.333/0001-80", name: "EMPRESA SINTETICA LTDA", email: "" })).toBeNull();
    // documento sem nome não vale; tudo em branco é nota sem tomador
    expect(parseRecipient({ document: CPF, name: "", email: "" })).toBeNull();
    expect(parseRecipient({ document: "", name: "", email: "" })).toEqual({ document: "", name: "", email: "" });
  });
});
