import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { cleanEmail, formatPhone, phoneDigits } from "./contact";
import { parseRecipient } from "./invoice";
import { unsignedDps, type DpsInput } from "./invoice-transport.server";
import { SYNTHETIC_CNPJ } from "./certificate.test-fixture";
import { parseNfceConsumer, sealedNfceConsumer } from "./nfce-consumer";
import { staysClientPhone } from "@/gestao/lib/integrations/stays/stays-contract";

/** Telefone e e-mail de quem recebe a nota (pedido de 03/12/2026). Tudo sintético. */
const CPF = "52998224725";

describe("telefone e e-mail", () => {
  it("telefone: só os números, de 10 a 15; em branco vale; letras ou poucos números não", () => {
    expect(phoneDigits("+55 (21) 99999-0000")).toBe("5521999990000");
    expect(phoneDigits("(21) 3333-4444")).toBe("2133334444");
    for (const blank of ["", "  ", undefined, null]) expect(phoneDigits(blank)).toBe("");
    for (const wrong of ["9999-0000", "abc", "21 9999x0000", "1".repeat(16), 21999990000]) expect(phoneDigits(wrong)).toBeNull();
  });
  it("e-mail: aparado, com formato de e-mail e até 80 letras", () => {
    expect(cleanEmail(" a@exemplo.test ")).toBe("a@exemplo.test");
    expect(cleanEmail("")).toBe("");
    for (const wrong of ["sem-arroba", "a@b", `${"a".repeat(80)}@exemplo.test`]) expect(cleanEmail(wrong)).toBeNull();
  });
  it("telefone formatado para o campo", () => {
    expect(formatPhone("21999990000")).toBe("(21) 99999-0000");
    expect(formatPhone("2133334444")).toBe("(21) 3333-4444");
    expect(formatPhone("5521999990000")).toBe("+55 (21) 99999-0000");
    expect(formatPhone("441234567890")).toBe("441234567890");
  });
});

describe("nota de hospedagem (NFS-e): telefone no tomador", () => {
  it("parseRecipient aceita o telefone opcional e recusa telefone torto; sem telefone, fica como sempre foi", () => {
    expect(parseRecipient({ document: CPF, name: "Hóspede Sintético", email: "", phone: "(21) 99999-0000" }))
      .toEqual({ document: CPF, name: "Hóspede Sintético", email: "", phone: "21999990000" });
    expect(parseRecipient({ document: CPF, name: "Hóspede Sintético", email: "" })).toEqual({ document: CPF, name: "Hóspede Sintético", email: "" });
    expect(parseRecipient({ document: CPF, name: "Hóspede Sintético", email: "", phone: "123" })).toBeNull();
    expect(parseRecipient({ document: CPF, name: "Hóspede Sintético", email: "", phone: 21999990000 })).toBeNull();
    expect(parseRecipient({ document: "", name: "", email: "", phone: "" })).toEqual({ document: "", name: "", email: "" });
  });
  it("<fone> sai entre <xNome> e <email>, na ordem do leiaute", () => {
    vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
    const input: DpsInput = { dpsNumber: 3, competence: "2026-12-03", description: "Hospedagem sintética", amountCents: 10000,
      recipient: { document: CPF, name: "Hóspede Sintético", email: "h@exemplo.test", phone: "21999990000" } };
    expect(unsignedDps(input)).toContain("<toma><CPF>52998224725</CPF><xNome>Hóspede Sintético</xNome><fone>21999990000</fone><email>h@exemplo.test</email></toma>");
    expect(unsignedDps({ ...input, recipient: { document: CPF, name: "Hóspede Sintético", email: "" } }))
      .toContain("<toma><CPF>52998224725</CPF><xNome>Hóspede Sintético</xNome></toma>");
    vi.unstubAllEnvs();
  });
});

describe("nota de consumo (NFC-e): e-mail e telefone do cliente", () => {
  it("guardados com o cliente; telefone ou e-mail tortos param com a frase certa", () => {
    const consumer = parseNfceConsumer({ consumerDocument: CPF, consumerName: "Hóspede Sintético", consumerEmail: " h@exemplo.test ", consumerPhone: "(21) 99999-0000" });
    expect(consumer).toEqual({ kind: "cpf", document: CPF, name: "Hóspede Sintético", email: "h@exemplo.test", phone: "21999990000" });
    expect(sealedNfceConsumer(consumer)).toEqual({ cpf: CPF, name: "Hóspede Sintético", email: "h@exemplo.test", phone: "21999990000" });
    expect(() => parseNfceConsumer({ consumerDocument: CPF, consumerPhone: "123" })).toThrowError(expect.objectContaining({ code: "CONSUMER_INVALID" }));
    expect(() => parseNfceConsumer({ consumerDocument: CPF, consumerEmail: "sem-arroba" })).toThrowError(expect.objectContaining({ code: "CONSUMER_INVALID" }));
    // Sem telefone e e-mail, o cliente guardado é exatamente o de sempre.
    expect(sealedNfceConsumer(parseNfceConsumer({ consumerDocument: CPF }))).toEqual({ cpf: CPF });
  });
});

describe("telefone do titular na Stays", () => {
  it("lê o primeiro telefone plausível, em qualquer dos formatos conhecidos; nada lança", () => {
    expect(staysClientPhone({ phones: [{ iso: "+55 21 99999-0000" }] })).toBe("5521999990000");
    expect(staysClientPhone({ phones: [{ iso: "BR" }, { number: "(21) 3333-4444" }] })).toBe("2133334444");
    expect(staysClientPhone({ phones: ["21999990000"] })).toBe("21999990000");
    for (const none of [{}, { phones: null }, { phones: [{ iso: "BR" }] }, { phones: [{ value: "123" }] }, { phones: "x" }]) expect(staysClientPhone(none)).toBeNull();
  });
});
