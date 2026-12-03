import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseNfceConsumer } from "@/gestao/lib/integrations/fiscal/nfce-consumer";
import {
  EMPTY_IDENTITY, LOOKUP_DELAY_MS, LOOKUP_UNAVAILABLE_MESSAGE, applyLookupToIdentity, applySuggestedName, caretAfterDigits, changeIdentityDocument, changeIdentityEmail,
  changeIdentityName, checkIdentity, createTaxIdLookupScheduler, digitsBeforeCaret, documentFieldMessage, formatTaxId, identityFromSaved, lookupCardView, lookupInvalidMessage,
  lookupNameIsSuggestionOnly, lookupStateFor, maskTaxId, nameRequired, normalizeTaxIdLookup, noteTargetLabel, readTaxId, taxIdDigits,
  type NoteIdentity, type TaxIdLookup, type TaxIdLookupSettled,
} from "./note-recipient";

// Valores fictícios: CPF e CNPJ de exemplo com dígitos verificadores válidos, nomes inventados.
const CPF = "52998224725";
const CNPJ = "11222333000181";
const identity = (extra: Partial<NoteIdentity> = {}): NoteIdentity => ({ ...EMPTY_IDENTITY, ...extra });
const answer = (digits: string, extra: Record<string, unknown> = {}) =>
  ({ ok: true, kind: digits.length === 11 ? "cpf" : "cnpj", valid: true, formatted: maskTaxId(digits), name: null, tradeName: null, registrationStatus: null,
    registrationOk: null, address: null, city: null, state: null, source: null, message: "Confira.", ...extra });
const lookup = (digits: string, extra: Record<string, unknown> = {}): TaxIdLookup => normalizeTaxIdLookup(answer(digits, extra), digits)!;

describe("máscara do campo CPF ou CNPJ", () => {
  it("acompanha a digitação: CPF até 11 números, CNPJ do 12º em diante", () => {
    const steps: [string, string][] = [["", ""], ["5", "5"], ["529", "529"], ["5299", "529.9"], ["529982", "529.982"], ["5299822", "529.982.2"],
      ["529982247", "529.982.247"], ["5299822472", "529.982.247-2"], [CPF, "529.982.247-25"],
      ["112223330001", "11.222.333/0001"], ["1122233300018", "11.222.333/0001-8"], [CNPJ, "11.222.333/0001-81"]];
    for (const [typed, shown] of steps) expect(maskTaxId(typed)).toBe(shown);
  });

  it("ignora o que não é número, corta em 14 e é estável quando aplicada de novo", () => {
    expect(maskTaxId("529.982.247-25")).toBe("529.982.247-25");
    expect(maskTaxId(" 11.222.333/0001-81 ")).toBe("11.222.333/0001-81");
    expect(maskTaxId("abc")).toBe("");
    expect(maskTaxId(`${CNPJ}999`)).toBe("11.222.333/0001-81");
    expect(taxIdDigits("11.222.333/0001-81")).toBe(CNPJ);
    // Apagar o último número de um trecho não deixa pontuação sobrando.
    expect(maskTaxId("529.")).toBe("529");
    expect(formatTaxId(CPF)).toBe("529.982.247-25");
    expect(formatTaxId(CNPJ)).toBe("11.222.333/0001-81");
    expect(formatTaxId("123")).toBe("123");
  });
});

describe("conferência do número digitado", () => {
  it("vazio é nota sem identificação; completo e certo é CPF ou CNPJ", () => {
    expect(readTaxId("")).toEqual({ status: "empty", digits: "", kind: null });
    expect(readTaxId("   ")).toEqual({ status: "empty", digits: "", kind: null });
    expect(readTaxId("529.982.247-25")).toEqual({ status: "valid", digits: CPF, kind: "cpf" });
    expect(readTaxId("11.222.333/0001-81")).toEqual({ status: "valid", digits: CNPJ, kind: "cnpj" });
  });

  it("só confere os dígitos quando o número está completo", () => {
    expect(readTaxId("529.982")).toMatchObject({ status: "incomplete", kind: null, message: "Faltam números: CPF tem 11 e CNPJ tem 14." });
    expect(readTaxId("11.222.333/0001")).toMatchObject({ status: "incomplete", kind: "cnpj", message: "Faltam 2 números do CNPJ." });
    expect(readTaxId("11.222.333/0001-8")).toMatchObject({ status: "incomplete", message: "Falta 1 número do CNPJ." });
  });

  it("número completo com dígito errado é inválido, com frase simples", () => {
    expect(readTaxId("529.982.247-26")).toEqual({ status: "invalid", digits: "52998224726", kind: "cpf", message: "CPF inválido. Confira os números. Se for CNPJ, continue digitando." });
    expect(readTaxId("11.222.333/0001-82")).toEqual({ status: "invalid", digits: "11222333000182", kind: "cnpj", message: "CNPJ inválido. Confira os números." });
    // Todos os números iguais nunca valem.
    expect(readTaxId("111.111.111-11").status).toBe("invalid");
    expect(readTaxId("00.000.000/0000-00").status).toBe("invalid");
  });
});

describe("quem recebe a nota", () => {
  it("monta o que vai na frase da confirmação: nome com o documento, só o documento ou sem identificação", () => {
    expect(noteTargetLabel(CNPJ, "Empresa Sintética Ltda")).toBe("Empresa Sintética Ltda (CNPJ 11.222.333/0001-81)");
    expect(noteTargetLabel("529.982.247-25", " Hóspede   Sintético ")).toBe("Hóspede Sintético (CPF 529.982.247-25)");
    expect(noteTargetLabel(CPF)).toBe("CPF 529.982.247-25");
    expect(noteTargetLabel(CNPJ, "")).toBe("CNPJ 11.222.333/0001-81");
    for (const none of ["", null, undefined, "123", "52998224726"]) expect(noteTargetLabel(none, "Hóspede Sintético")).toBe("sem identificação");
  });

  it("campo vazio emite sem identificação, nas duas notas, mesmo com nome sobrando", () => {
    for (const kind of ["lodging", "consumption"] as const)
      expect(checkIdentity(kind, identity({ name: "Hóspede Sintético", email: "x@exemplo.test" })))
        .toEqual({ ok: true, document: null, kind: null, name: null, email: null, phone: null, target: "sem identificação" });
  });

  it("número incompleto ou inválido nunca é enviado", () => {
    for (const kind of ["lodging", "consumption"] as const) {
      expect(checkIdentity(kind, identity({ document: "529.982" }))).toMatchObject({ ok: false, field: "document", target: "quem você informar abaixo" });
      expect(checkIdentity(kind, identity({ document: "529.982.247-26", name: "Hóspede Sintético" }))).toMatchObject({ ok: false, field: "document" });
    }
    // A consulta disse que o número não vale: também não segue.
    expect(checkIdentity("consumption", identity({ document: "529.982.247-25" }), "CPF inválido. Confira os números."))
      .toEqual({ ok: false, field: "document", message: "CPF inválido. Confira os números.", target: "quem você informar abaixo" });
  });

  it("nota de consumo fora de uma reserva: CPF ou CNPJ com nome opcional de até 60 letras e e-mail opcional", () => {
    expect(checkIdentity("consumption", identity({ document: "529.982.247-25" })))
      .toEqual({ ok: true, document: CPF, kind: "cpf", name: null, email: null, phone: null, target: "CPF 529.982.247-25" });
    expect(checkIdentity("consumption", identity({ document: "11.222.333/0001-81", name: "  Empresa   Sintética Ltda ", email: "financeiro@exemplo.test" })))
      .toEqual({ ok: true, document: CNPJ, kind: "cnpj", name: "Empresa Sintética Ltda", email: "financeiro@exemplo.test", phone: null, target: "Empresa Sintética Ltda (CNPJ 11.222.333/0001-81)" });
    expect(checkIdentity("consumption", identity({ document: "529.982.247-25", name: "N".repeat(60) }))).toMatchObject({ ok: true });
    expect(checkIdentity("consumption", identity({ document: "529.982.247-25", name: "N".repeat(61) }))).toMatchObject({ ok: false, field: "name", message: "O nome pode ter no máximo 60 letras." });
  });

  it("nota de consumo com CNPJ: o nome da empresa é obrigatório, com a mesma frase da rota; com CPF continua opcional", () => {
    const refused = { ok: false, field: "name", message: "Com CNPJ, escreva o nome da empresa. Ou apague o CNPJ." };
    for (const name of ["", "   "]) expect(checkIdentity("consumption", identity({ document: "11.222.333/0001-81", name })), name).toMatchObject(refused);
    expect(() => parseNfceConsumer({ consumerDocument: CNPJ })).toThrowError(expect.objectContaining({ detail: { text: refused.message } }));
    expect(checkIdentity("consumption", identity({ document: "529.982.247-25" }))).toMatchObject({ ok: true, name: null });
    expect(nameRequired("consumption", "cnpj")).toBe(true);
    expect(nameRequired("consumption", "cpf")).toBe(false);
    expect(nameRequired("lodging", "cpf")).toBe(true);
    expect(nameRequired("lodging", null)).toBe(false);
  });

  it("nota de consumo: nome com 1 letra, ou que fica vazio do jeito que sai na nota, é recusado na tela com a mesma frase da rota", () => {
    const refused = { ok: false, field: "name", message: "Confira o nome do cliente: escreva pelo menos 2 letras, ou deixe o nome em branco." };
    // 1 letra; e letras que a nota não aceita (somem na limpeza): a rota responderia 400 CONSUMER_INVALID depois do clique.
    for (const name of ["J", " J ", "日本", "🙂🙂🙂", "中 A"]) expect(checkIdentity("consumption", identity({ document: "529.982.247-25", name })), name).toMatchObject(refused);
    // A frase é a mesma que parseNfceConsumer usa.
    expect(() => parseNfceConsumer({ consumerDocument: CPF, consumerName: "J" })).toThrowError(expect.objectContaining({ detail: { text: refused.message } }));
    expect(() => parseNfceConsumer({ consumerDocument: CPF, consumerName: "日本" })).toThrowError(expect.objectContaining({ detail: { text: refused.message } }));
    // 2 letras bastam, com acento; em branco continua valendo (o nome é opcional); a nota de hospedagem segue com a frase dela.
    for (const name of ["Jô", "Zé", "", "   "]) expect(checkIdentity("consumption", identity({ document: "529.982.247-25", name })), name).toMatchObject({ ok: true });
    expect(checkIdentity("lodging", identity({ document: "529.982.247-25", name: "J" }))).toMatchObject({ ok: false, field: "name", message: "Confira o nome: escreva pelo menos 2 letras." });
  });

  it("nota de hospedagem: com CPF ou CNPJ o nome é obrigatório; o e-mail é opcional e precisa ter formato de e-mail", () => {
    expect(checkIdentity("lodging", identity({ document: "11.222.333/0001-81" }))).toMatchObject({ ok: false, field: "name", message: "Informe o nome de quem recebe a nota.", target: "CNPJ 11.222.333/0001-81" });
    expect(checkIdentity("lodging", identity({ document: "11.222.333/0001-81", name: "Empresa Sintética Ltda", email: " financeiro@exemplo.test " })))
      .toEqual({ ok: true, document: CNPJ, kind: "cnpj", name: "Empresa Sintética Ltda", email: "financeiro@exemplo.test", phone: null, target: "Empresa Sintética Ltda (CNPJ 11.222.333/0001-81)" });
    expect(checkIdentity("lodging", identity({ document: "11.222.333/0001-81", name: "Empresa Sintética Ltda", email: "sem-arroba" }))).toMatchObject({ ok: false, field: "email", message: "Confira o e-mail ou deixe em branco." });
    expect(checkIdentity("lodging", identity({ document: "529.982.247-25", name: "N".repeat(151) }))).toMatchObject({ ok: false, field: "name" });
  });

  it("começa com quem já estava salvo na nota de hospedagem, com a máscara", () => {
    expect(identityFromSaved({ document: CNPJ, name: "Empresa Sintética Ltda", email: "" })).toEqual({ document: "11.222.333/0001-81", name: "Empresa Sintética Ltda", email: "" });
    expect(identityFromSaved(null)).toEqual(EMPTY_IDENTITY);
  });
});

describe("o que acontece enquanto a pessoa digita", () => {
  it("o campo recebe a máscara; apagar o número mantém nome, telefone e e-mail digitados (só o nome da consulta sai)", () => {
    expect(changeIdentityDocument(EMPTY_IDENTITY, "52998224725")).toEqual({ document: "529.982.247-25", name: "", email: "" });
    const typed = { ...identity({ document: "529.982.247-25", name: "Hóspede Sintético", email: "x@exemplo.test" }), phone: "21999990000" };
    expect(changeIdentityDocument(typed, "")).toEqual({ ...typed, document: "" });
    expect(changeIdentityDocument({ ...typed, nameFromLookup: true }, "")).toMatchObject({ document: "", name: "", email: "x@exemplo.test", phone: "21999990000" });
  });

  it("o nome que veio da consulta entra no campo vazio e é trocado quando o número muda; nome digitado nunca é trocado", () => {
    const typed = identity({ document: "11.222.333/0001-81" });
    const filled = applyLookupToIdentity("lodging", typed, CNPJ, lookup(CNPJ, { name: "Empresa Sintética Ltda" }));
    expect(filled).toEqual({ document: "11.222.333/0001-81", name: "Empresa Sintética Ltda", email: "", nameFromLookup: true });
    // Mudou o número: o nome da consulta anterior sai do campo.
    expect(changeIdentityDocument(filled, "11.222.333/0001-8")).toMatchObject({ document: "11.222.333/0001-8", name: "", nameFromLookup: false });
    // A pessoa editou o nome: passa a ser dela, e nem consulta nova nem mudança de número mexem nele.
    const edited = changeIdentityName(filled, "Empresa Sintética Filial");
    expect(edited.nameFromLookup).toBe(false);
    expect(applyLookupToIdentity("lodging", edited, CNPJ, lookup(CNPJ, { name: "Outro Nome Sintético" })).name).toBe("Empresa Sintética Filial");
    expect(changeIdentityDocument(edited, "529.982.247-25").name).toBe("Empresa Sintética Filial");
    // Só reaplicar a máscara no mesmo número não apaga nada.
    expect(changeIdentityDocument(filled, CNPJ)).toEqual(filled);
  });

  it("resposta de um número que já não está no campo é ignorada; resposta 'inválido' não preenche nada", () => {
    const typed = identity({ document: "529.982.247-25" });
    expect(applyLookupToIdentity("consumption", typed, CNPJ, lookup(CNPJ, { name: "Empresa Sintética Ltda" }))).toBe(typed);
    expect(applyLookupToIdentity("consumption", typed, CPF, lookup(CPF, { valid: false, name: "Hóspede Sintético" }))).toBe(typed);
  });

  it("na nota de consumo o nome sugerido cabe em 60 letras; o e-mail da consulta entra nas duas notas e nunca troca o digitado", () => {
    const long = lookup(CNPJ, { name: "E".repeat(90), email: "contato@exemplo.test" });
    const consumption = applyLookupToIdentity("consumption", identity({ document: "11.222.333/0001-81" }), CNPJ, long);
    expect(consumption.name).toHaveLength(60);
    expect(consumption.email).toBe("contato@exemplo.test");
    // O corte fica marcado para a tela avisar, e a marca sai quando a pessoa mexe no nome ou troca o número.
    expect(consumption.nameCut).toBe(true);
    expect(changeIdentityName(consumption, "Empresa Sintética").nameCut).toBe(false);
    expect(changeIdentityDocument(consumption, "11.222.333/0001-8").nameCut).toBe(false);
    // Nome que coube inteiro não marca nada; corte no meio de uma palavra não deixa espaço sobrando no fim.
    expect(applyLookupToIdentity("consumption", identity({ document: "11.222.333/0001-81" }), CNPJ, lookup(CNPJ, { name: "Empresa Sintética Ltda" })).nameCut).toBeUndefined();
    const spaced = applyLookupToIdentity("consumption", identity({ document: "11.222.333/0001-81" }), CNPJ, lookup(CNPJ, { name: `${"E".repeat(59)} SINTETICA LTDA` }));
    expect(spaced).toMatchObject({ name: "E".repeat(59), nameCut: true });
    expect(applyLookupToIdentity("lodging", identity({ document: "11.222.333/0001-81" }), CNPJ, long).nameCut).toBeUndefined();
    expect(applyLookupToIdentity("lodging", identity({ document: "11.222.333/0001-81" }), CNPJ, long)).toMatchObject({ name: "E".repeat(90), email: "contato@exemplo.test" });
    expect(applyLookupToIdentity("lodging", changeIdentityEmail(identity({ document: "11.222.333/0001-81" }), "meu@exemplo.test"), CNPJ, long).email).toBe("meu@exemplo.test");
  });
});

describe("leitura da resposta da consulta", () => {
  it("lê os campos do contrato e limpa os textos", () => {
    const read = normalizeTaxIdLookup(answer(CNPJ, { name: "  Empresa   Sintética Ltda ", tradeName: "Sintética", registrationStatus: "ATIVA", registrationOk: true,
      address: "Rua Exemplo, 100", city: "Cidade Exemplo", state: "ce", source: "receita", message: "Dados da Receita. Confira." }), CNPJ);
    expect(read).toEqual({ kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", name: "Empresa Sintética Ltda", tradeName: "Sintética", registrationStatus: "ATIVA",
      registrationOk: true, address: "Rua Exemplo, 100", city: "Cidade Exemplo", state: "CE", source: "receita", message: "Dados da Receita. Confira.", email: null });
    expect(normalizeTaxIdLookup(answer(CPF, { name: "Hóspede Sintético", source: "reserva", message: "CPF válido. Confira o nome." }), CPF))
      .toMatchObject({ kind: "cpf", name: "Hóspede Sintético", source: "reserva", message: "CPF válido. Confira o nome." });
  });

  it("resposta de erro, ilegível ou de outro tipo de documento não vale como consulta", () => {
    for (const raw of [null, "texto", [], { ok: false, code: "X", message: "Erro." }, { ok: true }, { ok: true, valid: "sim" }, answer(CPF, { kind: "cnpj" })])
      expect(normalizeTaxIdLookup(raw, CPF)).toBeNull();
    expect(normalizeTaxIdLookup(answer(CPF), "123")).toBeNull();
  });

  it("campo fora do formato vira ausente; sem frase, usa uma frase padrão", () => {
    const read = normalizeTaxIdLookup({ ok: true, valid: true, name: 12, state: "Ceará", source: "outra", registrationOk: "sim", email: "sem-arroba" }, CNPJ)!;
    expect(read).toMatchObject({ kind: "cnpj", name: null, state: null, source: null, registrationOk: null, email: null, message: "CNPJ válido." });
    expect(normalizeTaxIdLookup({ ok: true, valid: false }, CPF)!.message).toBe("CPF inválido. Confira os números.");
  });
});

describe("consulta com espera e cancelamento", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const flush = async () => { await vi.advanceTimersByTimeAsync(0); };

  it("espera a pessoa parar de digitar antes de consultar, e consulta só o último número", async () => {
    const calls: string[] = []; const settled: TaxIdLookupSettled[] = [];
    const scheduler = createTaxIdLookupScheduler({ lookup: async digits => { calls.push(digits); return lookup(digits, { name: "Nome Sintético" }); }, onSettled: state => settled.push(state) });
    scheduler.request(CPF);
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS - 1);
    expect(calls).toEqual([]);
    scheduler.request(CNPJ);
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    expect(calls).toEqual([CNPJ]);
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ status: "done", digits: CNPJ, result: { name: "Nome Sintético" } });
  });

  it("um pedido novo cancela a consulta em andamento, e a resposta atrasada é descartada", async () => {
    const signals: AbortSignal[] = []; const settled: TaxIdLookupSettled[] = [];
    let release: (value: TaxIdLookup) => void = () => undefined;
    const scheduler = createTaxIdLookupScheduler({ onSettled: state => settled.push(state), lookup: (digits, signal) => {
      signals.push(signal);
      return digits === CPF ? new Promise<TaxIdLookup>(resolve => { release = resolve; }) : Promise.resolve(lookup(digits));
    } });
    scheduler.request(CPF);
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    expect(signals).toHaveLength(1);
    scheduler.request(CNPJ);
    expect(signals[0].aborted).toBe(true);
    release(lookup(CPF, { name: "Resposta Atrasada" }));
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    expect(settled.map(state => state.digits)).toEqual([CNPJ]);
    // Fechar a confirmação cancela o que estiver esperando.
    scheduler.request(CPF);
    scheduler.cancel();
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS * 2);
    expect(signals).toHaveLength(2);
    expect(settled).toHaveLength(1);
  });

  it("consulta que falha, devolve nada ou estoura não trava: vira 'não foi possível buscar', e pode ser tentada de novo", async () => {
    const settled: TaxIdLookupSettled[] = [];
    const lookups = vi.fn<(digits: string) => Promise<TaxIdLookup | null>>()
      .mockRejectedValueOnce(new Error("rede fora do ar")).mockResolvedValueOnce(null).mockImplementationOnce(() => { throw new Error("falha"); })
      .mockResolvedValue(lookup(CNPJ, { name: "Empresa Sintética Ltda" }));
    const scheduler = createTaxIdLookupScheduler({ lookup: digits => lookups(digits), onSettled: state => settled.push(state) });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      scheduler.request(CNPJ);
      await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
      await flush();
    }
    expect(settled).toEqual(Array.from({ length: 3 }, () => ({ status: "unavailable", digits: CNPJ, message: LOOKUP_UNAVAILABLE_MESSAGE })));
    expect(LOOKUP_UNAVAILABLE_MESSAGE).toBe("Não foi possível buscar os dados agora. Preencha o nome e siga.");
    // Falha não fica guardada: a tentativa seguinte consulta de novo.
    scheduler.request(CNPJ);
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    expect(settled.at(-1)).toMatchObject({ status: "done", result: { name: "Empresa Sintética Ltda" } });
    expect(lookups).toHaveBeenCalledTimes(4);
  });

  it("o mesmo número consultado com sucesso não é buscado de novo enquanto a confirmação está aberta", async () => {
    const lookups = vi.fn(async (digits: string) => lookup(digits, { name: "Nome Sintético" }));
    const settled: TaxIdLookupSettled[] = [];
    const scheduler = createTaxIdLookupScheduler({ lookup: lookups, onSettled: state => settled.push(state) });
    scheduler.request(CPF);
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    scheduler.request(CNPJ);
    await vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    scheduler.request(CPF);
    await flush();
    expect(lookups).toHaveBeenCalledTimes(2);
    expect(settled.map(state => state.digits)).toEqual([CPF, CNPJ, CPF]);
    expect(scheduler.known(CPF)).toMatchObject({ name: "Nome Sintético" });
    expect(scheduler.known("00000000000")).toBeNull();
  });
});

describe("o que a tela mostra com a consulta", () => {
  it("só vale a resposta do número que está no campo agora; enquanto ela não chega, está buscando", () => {
    const valid = readTaxId("11.222.333/0001-81");
    expect(lookupStateFor(readTaxId(""), { status: "done", digits: CNPJ, result: lookup(CNPJ) })).toEqual({ status: "idle" });
    expect(lookupStateFor(readTaxId("11.222.333/0001"), { status: "idle" })).toEqual({ status: "idle" });
    expect(lookupStateFor(valid, { status: "idle" })).toEqual({ status: "loading", digits: CNPJ });
    expect(lookupStateFor(valid, { status: "done", digits: CPF, result: lookup(CPF) })).toEqual({ status: "loading", digits: CNPJ });
    const settled = { status: "done" as const, digits: CNPJ, result: lookup(CNPJ) };
    expect(lookupStateFor(valid, settled)).toBe(settled);
  });

  it("resumo do cartãozinho: verde com dados, amarelo quando a situação não é ativa, discreto sem dados", () => {
    expect(lookupCardView({ status: "idle" })).toBeNull();
    expect(lookupCardView({ status: "loading", digits: CNPJ })).toMatchObject({ tone: "loading", message: "Buscando os dados…" });
    expect(lookupCardView({ status: "unavailable", digits: CNPJ, message: LOOKUP_UNAVAILABLE_MESSAGE })).toMatchObject({ tone: "muted", title: null, message: LOOKUP_UNAVAILABLE_MESSAGE });
    const active = lookupCardView({ status: "done", digits: CNPJ, result: lookup(CNPJ, { name: "Empresa Sintética Ltda", tradeName: "EMPRESA SINTÉTICA LTDA",
      registrationStatus: "ATIVA", registrationOk: true, city: "Cidade Exemplo", state: "CE" }) });
    // Nome fantasia igual à razão social não é repetido.
    expect(active).toEqual({ tone: "ok", title: "Empresa Sintética Ltda", lines: [{ label: "Cidade", value: "Cidade Exemplo/CE" }], status: "Situação: Ativa", message: "Confira.", suggestion: null });
    expect(lookupCardView({ status: "done", digits: CNPJ, result: lookup(CNPJ, { name: "Empresa Sintética Ltda", registrationStatus: "INAPTA", registrationOk: false }) }))
      .toMatchObject({ tone: "warn", status: "Situação: Inapta" });
    expect(lookupCardView({ status: "done", digits: CPF, result: lookup(CPF) })).toMatchObject({ tone: "muted", title: null, status: null });
    // Número recusado pela consulta: o erro vai no campo, não no cartãozinho.
    const refused = { status: "done" as const, digits: CPF, result: lookup(CPF, { valid: false, message: "CPF inválido. Confira os números." }) };
    expect(lookupCardView(refused)).toBeNull();
    expect(lookupInvalidMessage(refused)).toBe("CPF inválido. Confira os números.");
    expect(lookupInvalidMessage({ status: "loading", digits: CPF })).toBeNull();
  });

  it("CPF: o cartão diz só 'CPF válido.', em tom neutro e sem título; o titular da reserva vai só no botão de sugestão", () => {
    // O que a rota devolve para QUALQUER CPF válido digitado na reserva: o hóspede titular, com a frase "CPF válido. Confira o nome."
    const state = { status: "done" as const, digits: CPF, result: lookup(CPF, { name: "Titular Sintético", source: "reserva", message: "CPF válido. Confira o nome." }) };
    for (const kind of ["lodging", "consumption"] as const) {
      expect(lookupCardView(state, kind)).toEqual({ tone: "muted", title: null, lines: [], status: null, message: "CPF válido.",
        suggestion: { name: "Titular Sintético", button: "Usar o nome do hóspede (Titular Sintético)" } });
    }
    // CPF sem hóspede na reserva: a mesma frase, sem sugestão.
    expect(lookupCardView({ status: "done", digits: CPF, result: lookup(CPF, { message: "CPF válido. Preencha o nome." }) }, "lodging"))
      .toEqual({ tone: "muted", title: null, lines: [], status: null, message: "CPF válido.", suggestion: null });
    // Razão social da Receita continua em verde, como título, sem botão.
    expect(lookupCardView({ status: "done", digits: CNPJ, result: lookup(CNPJ, { name: "Empresa Sintética Ltda", source: "receita" }) }, "consumption"))
      .toMatchObject({ tone: "ok", title: "Empresa Sintética Ltda", suggestion: null });
  });

  it("na nota de consumo com CPF o nome é opcional: as frases da consulta não mandam preencher o nome", () => {
    expect(lookupCardView({ status: "unavailable", digits: CPF, message: LOOKUP_UNAVAILABLE_MESSAGE }, "consumption")!.message)
      .toBe("Não foi possível buscar os dados agora. Confira o nome, se quiser incluir.");
    // Com CNPJ o nome da empresa é obrigatório também na nota de consumo, e na nota de hospedagem sempre: a frase fica como veio.
    expect(lookupCardView({ status: "unavailable", digits: CNPJ, message: LOOKUP_UNAVAILABLE_MESSAGE }, "consumption")!.message).toBe(LOOKUP_UNAVAILABLE_MESSAGE);
    expect(lookupCardView({ status: "unavailable", digits: CPF, message: LOOKUP_UNAVAILABLE_MESSAGE }, "lodging")!.message).toBe(LOOKUP_UNAVAILABLE_MESSAGE);
    const notFound = "CNPJ válido, mas a empresa não foi encontrada na Receita. Preencha o nome e siga.";
    expect(lookupCardView({ status: "done", digits: CNPJ, result: lookup(CNPJ, { message: notFound }) }, "consumption")!.message).toBe(notFound);
  });
});

describe("nome do hóspede da reserva na nota com CPF", () => {
  const guest = lookup(CPF, { name: "Titular Sintético", source: "reserva", message: "CPF válido. Confira o nome." });
  const typed = identity({ document: "529.982.247-25" });

  it("O CASO DO ACOMPANHANTE: nas duas notas o nome do titular NÃO entra sozinho no campo", () => {
    expect(lookupNameIsSuggestionOnly(guest)).toBe(true);
    const after = applyLookupToIdentity("consumption", typed, CPF, guest);
    expect(after.name).toBe("");
    // Na nota de consumo a nota sai só com o CPF; na de hospedagem o nome continua obrigatório e a pessoa decide.
    expect(checkIdentity("consumption", after)).toEqual({ ok: true, document: CPF, kind: "cpf", name: null, email: null, phone: null, target: "CPF 529.982.247-25" });
    const lodging = applyLookupToIdentity("lodging", typed, CPF, guest);
    expect(lodging.name).toBe("");
    expect(checkIdentity("lodging", lodging)).toMatchObject({ ok: false, field: "name" });
  });

  it("o botão 'Usar o nome do hóspede' põe o nome sugerido no campo; se o CPF mudar depois, o nome sai", () => {
    const state = { status: "done" as const, digits: CPF, result: guest };
    for (const kind of ["consumption", "lodging"] as const) {
      const used = applySuggestedName(kind, typed, state);
      expect(used).toEqual({ document: "529.982.247-25", name: "Titular Sintético", email: "", nameFromLookup: true });
      expect(changeIdentityDocument(used, "529.982.247-2")).toMatchObject({ name: "", nameFromLookup: false });
    }
    // O botão troca até um nome já digitado (a pessoa pediu); sugestão de outro número ou consulta sem nome não faz nada.
    expect(applySuggestedName("consumption", changeIdentityName(typed, "Outro Nome"), state).name).toBe("Titular Sintético");
    expect(applySuggestedName("consumption", identity({ document: "11.222.333/0001-81" }), state)).toEqual(identity({ document: "11.222.333/0001-81" }));
    expect(applySuggestedName("consumption", typed, { status: "done", digits: CPF, result: lookup(CPF) })).toBe(typed);
    expect(applySuggestedName("consumption", typed, { status: "loading", digits: CPF })).toBe(typed);
  });

  it("a razão social da Receita (CNPJ) continua entrando sozinha, nas duas notas", () => {
    const company = lookup(CNPJ, { name: "Empresa Sintética Ltda", source: "receita" });
    expect(lookupNameIsSuggestionOnly(company)).toBe(false);
    for (const kind of ["consumption", "lodging"] as const) {
      expect(applyLookupToIdentity(kind, identity({ document: "11.222.333/0001-81" }), CNPJ, company)).toMatchObject({ name: "Empresa Sintética Ltda", nameFromLookup: true });
    }
  });
});

describe("frase abaixo do campo do CPF ou CNPJ", () => {
  const message = (document: string, typing: boolean) => {
    const value = identity({ document });
    return documentFieldMessage(readTaxId(document), checkIdentity("consumption", value), typing);
  };

  it("O CASO DO CPF COM UM NÚMERO ERRADO: ainda no campo, o aviso já aparece, em tom de alerta (não de erro), e diz que um CNPJ continua", () => {
    expect(message("529.982.247-26", true)).toEqual({ error: null, help: "CPF inválido. Se for CNPJ, continue digitando.", warn: true });
    // Saiu do campo: vira erro, com a frase de CPF inválido.
    expect(message("529.982.247-26", false)).toEqual({ error: "CPF inválido. Confira os números. Se for CNPJ, continue digitando.",
      help: "CPF inválido. Confira os números. Se for CNPJ, continue digitando.", warn: false });
  });

  it("vazio, incompleto e válido: sem erro, com a frase certa (ou nenhuma); CNPJ inválido é erro mesmo digitando", () => {
    expect(message("", true)).toEqual({ error: null, help: "Em branco, a nota sai sem identificação.", warn: false });
    expect(message("529.982", true)).toEqual({ error: null, help: "Faltam números: CPF tem 11 e CNPJ tem 14.", warn: false });
    expect(message("529.982.247-25", true)).toEqual({ error: null, help: null, warn: false });
    expect(message("11.222.333/0001-82", true)).toMatchObject({ error: "CNPJ inválido. Confira os números." });
  });
});

describe("cursor do campo com máscara", () => {
  it("O CASO DA CORREÇÃO NO MEIO: apagar o 3º número deixa o cursor no mesmo lugar, e o número digitado em seguida entra ali", () => {
    // Campo com "529.982.247-25"; a pessoa apaga o "9" (3º número): o navegador entrega "52.982.247-25" com o cursor na posição 2.
    const before = digitsBeforeCaret("52.982.247-25", 2);
    expect(before).toBe(2);
    const masked = maskTaxId("52.982.247-25");
    expect(masked).toBe("529.822.472-5");
    expect(caretAfterDigits(masked, before!)).toBe(2);
    // Ela digita "9" ali: "529|9.822.472-5" volta a ser o CPF certo, com o cursor depois do número digitado.
    const typed = "5299.822.472-5";
    expect(maskTaxId(typed)).toBe("529.982.247-25");
    expect(caretAfterDigits(maskTaxId(typed), digitsBeforeCaret(typed, 3)!)).toBe(3);
  });

  it("digitar e apagar no fim continua no fim; a pontuação que a máscara põe não segura o cursor", () => {
    expect(caretAfterDigits(maskTaxId("5299"), digitsBeforeCaret("5299", 4)!)).toBe("529.9".length);
    expect(caretAfterDigits(maskTaxId(CPF), digitsBeforeCaret(CPF, 11)!)).toBe("529.982.247-25".length);
    // 12º número: a máscara muda de CPF para CNPJ e o cursor continua depois do último número.
    expect(caretAfterDigits(maskTaxId("529.982.247-251"), digitsBeforeCaret("529.982.247-251", 15)!)).toBe("52.998.224/7251".length);
    // Número digitado antes da pontuação: o cursor fica logo depois dele.
    expect(caretAfterDigits("529.982.247-25", 3)).toBe(3);
    expect(caretAfterDigits("529.982.247-25", 4)).toBe(5);
    expect(caretAfterDigits("529.982.247-25", 0)).toBe(0);
    expect(caretAfterDigits("529.982", 99)).toBe(7);
  });

  it("sem a posição do cursor (navegador que não informa) nada é reposicionado; números além de 14 não contam", () => {
    expect(digitsBeforeCaret("529", null)).toBeNull();
    expect(digitsBeforeCaret("529", undefined)).toBeNull();
    expect(digitsBeforeCaret("a5b2c9", 4)).toBe(2);
    expect(digitsBeforeCaret("1".repeat(20), 20)).toBe(14);
  });
});
