import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  snapshot: null as unknown,
  snapshotCalls: 0,
  guestNames: new Map<string, string>(),
  guestNameCalls: [] as string[][],
  guestNameDelayMs: 0,
}));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({
  getStaysHospitalitySnapshot: async () => { state.snapshotCalls += 1; if (state.snapshot instanceof Error) throw state.snapshot; return state.snapshot; },
  getVisiblePrimaryGuestNames: async (reservations: { externalId: string; reference: string }[]) => {
    state.guestNameCalls.push(reservations.map(reservation => reservation.reference));
    if (state.guestNameDelayMs) await new Promise(resolve => setTimeout(resolve, state.guestNameDelayMs));
    return state.guestNames;
  },
}));

import { clearCnpjLookupCache } from "./brasil-api-cnpj.server";
import { TAX_ID_LOOKUP_MESSAGES, lookupTaxId, parseTaxIdLookupInput } from "./tax-id-lookup.server";

// Documentos de exemplo dos manuais e nomes inventados. Toda chamada de rede passa pelo fetch falso abaixo.
const CPF = "11144477735";
const CNPJ = "11222333000181";
const fetchMock = vi.fn<typeof fetch>();
const company = (overrides: Record<string, unknown> = {}) => ({
  cnpj: CNPJ, razao_social: "EMPRESA SINTETICA DE TESTES LTDA", nome_fantasia: "Sintética Testes", descricao_situacao_cadastral: "ATIVA",
  logradouro: "RUA DAS GAIVOTAS", numero: "100", bairro: "CENTRO", municipio: "TIBAU DO SUL", uf: "RN", cep: "59178000", ...overrides });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const blank = { name: null, tradeName: null, registrationStatus: null, registrationOk: null, address: null, city: null, state: null, source: null };

beforeEach(() => {
  clearCnpjLookupCache();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  state.snapshot = { state: "connected", complete: true, reservations: [
    { reference: "QA01", externalId: "stays-1", primaryGuestName: null, clientId: "client-1" },
    { reference: "QA02", externalId: "stays-2", primaryGuestName: "  Hóspede\tJá Conhecido ", clientId: "client-2" },
  ] };
  state.snapshotCalls = 0; state.guestNameCalls = []; state.guestNameDelayMs = 0;
  state.guestNames = new Map([["stays-1", "Hóspede Sintético da Silva"]]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("consulta de CPF: tudo local, o CPF nunca sai do servidor", () => {
  it("CPF válido sem reserva: válido, sem nome, e NENHUMA chamada externa", async () => {
    expect(await lookupTaxId(CPF)).toEqual({ kind: "cpf", valid: true, formatted: "111.444.777-35", ...blank, message: "CPF válido. Preencha o nome." });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.snapshotCalls).toBe(0);
  });

  it("CPF válido com reserva: o nome sugerido é o do hóspede da reserva, e mesmo assim o CPF não vai a lugar nenhum", async () => {
    expect(await lookupTaxId(CPF, "QA01")).toEqual({ kind: "cpf", valid: true, formatted: "111.444.777-35", ...blank,
      name: "Hóspede Sintético da Silva", source: "reserva", message: "CPF válido. Confira o nome." });
    // a reserva é procurada só pelo código dela
    expect(state.guestNameCalls).toEqual([["QA01"]]);
    expect(fetchMock).not.toHaveBeenCalled();
    // nome que a lista de reservas já traz dispensa a segunda leitura, e sai limpo
    state.guestNameCalls = [];
    expect(await lookupTaxId(CPF, "QA02")).toMatchObject({ name: "Hóspede Já Conhecido", source: "reserva", message: TAX_ID_LOOKUP_MESSAGES.cpfValidWithName });
    expect(state.guestNameCalls).toEqual([]);
  });

  it("sem conseguir o nome (reserva desconhecida, Stays fora do ar, erro ou demora), o CPF continua válido e a tela pede o nome", async () => {
    const withoutName = { kind: "cpf", valid: true, formatted: "111.444.777-35", ...blank, message: "CPF válido. Preencha o nome." };
    expect(await lookupTaxId(CPF, "NAOEXISTE")).toEqual(withoutName);
    state.guestNames = new Map();
    expect(await lookupTaxId(CPF, "QA01")).toEqual(withoutName);
    state.snapshot = { state: "unavailable", reason: "STAYS_UNAVAILABLE" };
    expect(await lookupTaxId(CPF, "QA01")).toEqual(withoutName);
    state.snapshot = new Error("connect ECONNREFUSED senha=sintetica");
    const failed = await lookupTaxId(CPF, "QA01");
    expect(failed).toEqual(withoutName);
    expect(JSON.stringify(failed)).not.toContain("ECONNREFUSED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leitura do nome que demora mais de 4 s não segura a resposta", async () => {
    vi.useFakeTimers();
    state.guestNameDelayMs = 60_000;
    const pending = lookupTaxId(CPF, "QA01");
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await pending).toMatchObject({ valid: true, name: null, source: null, message: "CPF válido. Preencha o nome." });
  });

  it("CPF com dígito errado: inválido, sem procurar nome e sem chamada externa", async () => {
    for (const value of ["11144477734", "00000000000", "12345678901"]) {
      expect(await lookupTaxId(value, "QA01"), value).toMatchObject({ kind: "cpf", valid: false, ...blank, message: "CPF inválido. Confira os números." });
    }
    expect(state.snapshotCalls).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("consulta de CNPJ: dígitos locais e dados públicos da empresa", () => {
  it("empresa ativa: traz razão social, fantasia, situação e endereço, com a fonte 'receita'", async () => {
    fetchMock.mockResolvedValueOnce(json(company()));
    expect(await lookupTaxId(CNPJ, "QA01")).toEqual({ kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", name: "EMPRESA SINTETICA DE TESTES LTDA",
      tradeName: "Sintética Testes", registrationStatus: "ATIVA", registrationOk: true, address: "RUA DAS GAIVOTAS, 100 - CENTRO, CEP 59178-000",
      city: "TIBAU DO SUL", state: "RN", source: "receita", message: "Empresa encontrada. Confira o nome." });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`https://brasilapi.com.br/api/cnpj/v1/${CNPJ}`, expect.objectContaining({ method: "GET" }));
    // para empresa, a reserva não é consultada: o nome é o da Receita
    expect(state.snapshotCalls).toBe(0);
    // de novo, sem nova chamada (cache)
    expect(await lookupTaxId(CNPJ)).toMatchObject({ name: "EMPRESA SINTETICA DE TESTES LTDA", source: "receita" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("empresa que não está ativa: os dados vêm com um alerta, sem bloquear", async () => {
    fetchMock.mockResolvedValueOnce(json(company({ descricao_situacao_cadastral: "BAIXADA" })));
    expect(await lookupTaxId(CNPJ)).toMatchObject({ kind: "cnpj", valid: true, name: "EMPRESA SINTETICA DE TESTES LTDA", registrationStatus: "BAIXADA", registrationOk: false,
      source: "receita", message: "Atenção: na Receita esta empresa está com a situação \"BAIXADA\". Confira antes de emitir a nota." });
  });

  it("404 na base: o CNPJ continua válido, sem dados, e a frase manda preencher e seguir", async () => {
    fetchMock.mockResolvedValueOnce(json({ message: "não encontrado" }, 404));
    expect(await lookupTaxId(CNPJ)).toEqual({ kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", ...blank,
      message: "CNPJ válido, mas a empresa não foi encontrada na Receita. Preencha o nome e siga." });
  });

  it("serviço fora do ar, lento ou com resposta estranha: válido, sem dados, e nada de erro cru", async () => {
    const fallback = { kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", ...blank, message: "Não foi possível buscar os dados agora. Preencha o nome e siga." };
    // as duas bases (a principal e a reserva) falham do mesmo jeito em cada caso
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed: getaddrinfo ENOTFOUND brasilapi.com.br")).mockRejectedValueOnce(new TypeError("fetch failed: getaddrinfo ENOTFOUND minhareceita.org"));
    const offline = await lookupTaxId(CNPJ);
    expect(offline).toEqual(fallback);
    expect(JSON.stringify(offline)).not.toContain("ENOTFOUND");
    fetchMock.mockResolvedValueOnce(json({ erro: "limite de consultas" }, 429)).mockResolvedValueOnce(json({ erro: "limite de consultas" }, 429));
    expect(await lookupTaxId(CNPJ)).toEqual(fallback);
    fetchMock.mockResolvedValueOnce(new Response("<html>manutenção</html>", { status: 200 })).mockResolvedValueOnce(new Response("<html>manutenção</html>", { status: 200 }));
    expect(await lookupTaxId(CNPJ)).toEqual(fallback);
    // demora: a resposta sai em 6 s, válida e sem dados
    vi.useFakeTimers();
    const hang = (_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
    });
    fetchMock.mockImplementationOnce(hang).mockImplementationOnce(hang);
    const slow = lookupTaxId(CNPJ);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await slow).toEqual(fallback);
    vi.useRealTimers();
    // a falha não ficou guardada: na próxima, com o serviço de volta, os dados aparecem
    fetchMock.mockResolvedValueOnce(json(company()));
    expect(await lookupTaxId(CNPJ)).toMatchObject({ name: "EMPRESA SINTETICA DE TESTES LTDA", source: "receita" });
  });

  it("CNPJ com dígito errado: inválido e nenhuma consulta é feita", async () => {
    expect(await lookupTaxId("11222333000180")).toEqual({ kind: "cnpj", valid: false, formatted: "11.222.333/0001-80", ...blank, message: "CNPJ inválido. Confira os números." });
    expect(await lookupTaxId("00000000000000")).toMatchObject({ kind: "cnpj", valid: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("entrada da consulta", () => {
  it("aceita 11 ou 14 números, com ou sem máscara, e o código da reserva opcional", () => {
    expect(parseTaxIdLookupInput(CPF, null)).toEqual({ digits: CPF, reference: null });
    expect(parseTaxIdLookupInput("111.444.777-35", "QA01")).toEqual({ digits: CPF, reference: "QA01" });
    expect(parseTaxIdLookupInput("11.222.333/0001-81", "")).toEqual({ digits: CNPJ, reference: null });
    expect(parseTaxIdLookupInput(CNPJ, undefined)).toEqual({ digits: CNPJ, reference: null });
  });

  it("recusa o que não é documento e reserva fora do formato", () => {
    for (const value of [null, undefined, "", "123", "1114447773", "111444777351", "112223330001811", "abc", "1114447773a", 11144477735, ["11144477735"], "1".repeat(41)]) {
      expect(parseTaxIdLookupInput(value, null), String(value)).toBeNull();
    }
    for (const reference of ["QA01/../x", "a b", "x".repeat(81), 7, ["QA01"], "QA01?x=1"]) expect(parseTaxIdLookupInput(CPF, reference), String(reference)).toBeNull();
  });
});
