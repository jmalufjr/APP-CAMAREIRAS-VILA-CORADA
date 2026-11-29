import { describe, expect, it } from "vitest";
import { NFCE_CONSUMER_NAME_INPUT_MAX, NFCE_CONSUMER_NAME_MAX, nfceConsumerEcho, nfceConsumerView, parseNfceConsumer, sealedNfceConsumer } from "./nfce-consumer";
import { NfceError, nfceErrorMessage } from "./nfce-errors";

// Documentos de exemplo dos manuais do dígito verificador e nomes inventados.
const CPF = "11144477735";
const CNPJ = "11222333000181";
const failure = (input: Parameters<typeof parseNfceConsumer>[0]) => {
  try { parseNfceConsumer(input); } catch (error) { return error instanceof NfceError ? nfceErrorMessage(error) : { code: "OTHER", message: String(error) }; }
  return null;
};

describe("cliente da nota de consumo: o que a tela manda", () => {
  it("tudo em branco é nota sem identificação", () => {
    for (const input of [{}, { consumerDocument: null, consumerCpf: null, consumerName: null }, { consumerDocument: "", consumerCpf: "", consumerName: "" },
      { consumerDocument: "   ", consumerName: "  \n " }, { consumerDocument: undefined }]) expect(parseNfceConsumer(input), JSON.stringify(input)).toBeNull();
  });

  it("aceita CPF ou CNPJ, com ou sem máscara; o nome é opcional com CPF e obrigatório com CNPJ", () => {
    expect(parseNfceConsumer({ consumerDocument: "111.444.777-35" })).toEqual({ kind: "cpf", document: CPF, name: null });
    expect(parseNfceConsumer({ consumerDocument: CPF, consumerName: "  Hóspede   Sintético\n" })).toEqual({ kind: "cpf", document: CPF, name: "Hóspede Sintético" });
    expect(parseNfceConsumer({ consumerDocument: "11.222.333/0001-81", consumerName: "EMPRESA SINTETICA LTDA" })).toEqual({ kind: "cnpj", document: CNPJ, name: "EMPRESA SINTETICA LTDA" });
    for (const consumerName of [undefined, null, "", "   "]) {
      expect(failure({ consumerDocument: CNPJ, consumerName: consumerName as string }), String(consumerName))
        .toEqual({ code: "CONSUMER_INVALID", message: "Com CNPJ, escreva o nome da empresa. Ou apague o CNPJ." });
    }
  });

  it("o campo antigo consumerCpf continua valendo, só para CPF, e pode vir junto com o novo se for o mesmo documento", () => {
    expect(parseNfceConsumer({ consumerCpf: "111.444.777-35" })).toEqual({ kind: "cpf", document: CPF, name: null });
    expect(parseNfceConsumer({ consumerCpf: CPF, consumerName: "Hóspede Sintético" })).toEqual({ kind: "cpf", document: CPF, name: "Hóspede Sintético" });
    expect(parseNfceConsumer({ consumerCpf: CPF, consumerDocument: "111.444.777-35" })).toEqual({ kind: "cpf", document: CPF, name: null });
    expect(failure({ consumerCpf: CNPJ })).toEqual({ code: "CONSUMER_INVALID", message: "Confira o CPF ou CNPJ do cliente, ou deixe o campo em branco." });
    expect(failure({ consumerCpf: CPF, consumerDocument: CNPJ })?.message).toBe("Chegaram dois documentos diferentes para o mesmo cliente. Atualize a página e informe o CPF ou CNPJ de novo.");
  });

  it("recusa documento com dígito verificador errado, tamanho errado ou que não é texto, sem repetir o que foi digitado", () => {
    for (const value of ["11144477734", "11222333000180", "00000000000", "00000000000000", "1114447773", "112223330001811", "abc", "111.444.777-3x", 11144477735, ["11144477735"], {}]) {
      const result = failure({ consumerDocument: value });
      expect(result, String(value)).toEqual({ code: "CONSUMER_INVALID", message: "Confira o CPF ou CNPJ do cliente, ou deixe o campo em branco." });
    }
    expect(failure({ consumerCpf: 5 })?.code).toBe("CONSUMER_INVALID");
    expect(failure({ consumerDocument: CPF, consumerName: 7 })?.code).toBe("CONSUMER_INVALID");
  });

  it("nome: precisa do documento, de pelo menos 2 letras, e o que passa de 60 letras é cortado para caber na nota", () => {
    expect(failure({ consumerName: "Hóspede Sintético" })?.message).toBe("Para colocar o nome na nota, informe também o CPF ou CNPJ do cliente. Ou apague o nome.");
    expect(failure({ consumerDocument: CPF, consumerName: "J" })?.message).toBe("Confira o nome do cliente: escreva pelo menos 2 letras, ou deixe o nome em branco.");
    // só letras que a nota não aceita: não sobra nome
    expect(failure({ consumerDocument: CPF, consumerName: "日本語" })?.code).toBe("CONSUMER_INVALID");
    const long = "EMPRESA SINTETICA DE HOSPEDAGEM TURISMO EVENTOS E PARTICIPACOES DO NORDESTE LTDA";
    expect(long.length).toBeGreaterThan(NFCE_CONSUMER_NAME_MAX);
    const cut = parseNfceConsumer({ consumerDocument: CNPJ, consumerName: long });
    expect(cut?.name).toBe(long.slice(0, 60).trim());
    expect(cut?.name?.length).toBeLessThanOrEqual(60);
    expect(parseNfceConsumer({ consumerDocument: CNPJ, consumerName: "A".repeat(NFCE_CONSUMER_NAME_INPUT_MAX) })?.name).toBe("A".repeat(60));
    expect(failure({ consumerDocument: CNPJ, consumerName: "A".repeat(NFCE_CONSUMER_NAME_INPUT_MAX + 1) })?.message).toBe("O nome do cliente está grande demais. Encurte o nome e tente de novo.");
    // sinais que a nota não aceita são trocados pelos equivalentes; acento continua
    expect(parseNfceConsumer({ consumerDocument: CPF, consumerName: "José “Zé” D’Ávila – Açaí" })?.name).toBe("José \"Zé\" D'Ávila - Açaí");
  });
});

describe("cliente da nota de consumo: como fica guardado e como aparece", () => {
  it("guardado: sem cliente é exatamente o formato antigo; CPF fica em cpf, CNPJ em cnpj, e o nome só quando há", () => {
    expect(sealedNfceConsumer(null)).toEqual({ cpf: null });
    expect(Object.keys(sealedNfceConsumer(null))).toEqual(["cpf"]);
    expect(sealedNfceConsumer({ kind: "cpf", document: CPF, name: null })).toEqual({ cpf: CPF });
    expect(Object.keys(sealedNfceConsumer({ kind: "cpf", document: CPF, name: null }))).toEqual(["cpf"]);
    expect(sealedNfceConsumer({ kind: "cpf", document: CPF, name: "Hóspede Sintético" })).toEqual({ cpf: CPF, name: "Hóspede Sintético" });
    expect(sealedNfceConsumer({ kind: "cnpj", document: CNPJ, name: "EMPRESA SINTETICA LTDA" })).toEqual({ cpf: null, cnpj: CNPJ, name: "EMPRESA SINTETICA LTDA" });
    expect(sealedNfceConsumer({ kind: "cnpj", document: CNPJ, name: null })).toEqual({ cpf: null, cnpj: CNPJ });
  });

  it("na tela o documento vai sempre mascarado, inclusive das notas gravadas antes do CNPJ", () => {
    expect(nfceConsumerView({ cpf: CPF })).toEqual({ kind: "cpf", documentMasked: "***.444.777-**", name: null });
    expect(nfceConsumerView({ cpf: CPF, name: "Hóspede Sintético" })).toEqual({ kind: "cpf", documentMasked: "***.444.777-**", name: "Hóspede Sintético" });
    expect(nfceConsumerView({ cpf: null, cnpj: CNPJ, name: "EMPRESA SINTETICA LTDA" })).toEqual({ kind: "cnpj", documentMasked: "**.222.333/0001-**", name: "EMPRESA SINTETICA LTDA" });
    for (const view of [nfceConsumerView({ cpf: CPF, name: "Hóspede Sintético" }), nfceConsumerView({ cpf: null, cnpj: CNPJ })]) {
      expect(JSON.stringify(view)).not.toContain(CPF);
      expect(JSON.stringify(view)).not.toContain(CNPJ);
    }
    // sem cliente, ou conteúdo que não é um documento: nada a mostrar (e nome sem documento não aparece)
    for (const consumer of [null, undefined, { cpf: null }, { cpf: "123" }, { cpf: null, cnpj: "abc" }, { cpf: null, name: "Hóspede Sintético" }, "texto" as never, { cpf: 11144477735 as never }]) {
      expect(nfceConsumerView(consumer)).toBeNull();
    }
  });

  it("a prévia devolve o documento formatado e o nome como vão sair na nota", () => {
    expect(nfceConsumerEcho(null)).toBeNull();
    expect(nfceConsumerEcho(parseNfceConsumer({ consumerDocument: CPF, consumerName: "Hóspede Sintético" }))).toEqual({ kind: "cpf", document: CPF, formatted: "111.444.777-35", name: "Hóspede Sintético" });
    expect(nfceConsumerEcho(parseNfceConsumer({ consumerDocument: CNPJ, consumerName: "EMPRESA SINTETICA LTDA" })))
      .toEqual({ kind: "cnpj", document: CNPJ, formatted: "11.222.333/0001-81", name: "EMPRESA SINTETICA LTDA" });
  });
});
