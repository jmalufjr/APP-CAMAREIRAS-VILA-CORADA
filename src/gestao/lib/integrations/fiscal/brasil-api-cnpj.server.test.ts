import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  CNPJ_LOOKUP_SOURCES,
  BRASIL_API_CNPJ_URL, CNPJ_LOOKUP_CACHE_MS, CNPJ_LOOKUP_MAX_BYTES, CNPJ_LOOKUP_MISS_CACHE_MS, CNPJ_LOOKUP_TIMEOUT_MS, clearCnpjLookupCache, lookupCnpj,
} from "./brasil-api-cnpj.server";

// Tudo sintético: CNPJ de exemplo dos manuais e empresa inventada. Nenhuma chamada sai deste teste (fetch é sempre falso).
const CNPJ = "11222333000181";
const OTHER_CNPJ = "11444777000161";
const company = (overrides: Record<string, unknown> = {}) => ({
  cnpj: CNPJ, razao_social: "EMPRESA SINTETICA DE TESTES LTDA", nome_fantasia: "Sintética Testes", descricao_situacao_cadastral: "ATIVA",
  logradouro: "RUA DAS GAIVOTAS", numero: "100", bairro: "CENTRO", municipio: "TIBAU DO SUL", uf: "RN", cep: "59178000",
  // campos que a base manda e que não interessam aqui
  qsa: [{ nome_socio: "SOCIO SINTETICO" }], cnae_fiscal: 5510801, capital_social: 1000, ...overrides,
});
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;
const fetchReturning = (...responses: (Response | Error)[]): FetchMock => {
  const mock = vi.fn<typeof fetch>();
  for (const response of responses) {
    if (response instanceof Error) mock.mockRejectedValueOnce(response); else mock.mockResolvedValueOnce(response);
  }
  return mock;
};

beforeEach(() => clearCnpjLookupCache());

describe("consulta de CNPJ na base pública (BrasilAPI), sempre com fetch falso", () => {
  it("sucesso: devolve razão social, fantasia, situação e endereço já limpos, com uma única chamada GET", async () => {
    const fetchImpl = fetchReturning(json(company()));
    expect(await lookupCnpj(CNPJ, { fetchImpl })).toEqual({ state: "found", company: {
      cnpj: CNPJ, name: "EMPRESA SINTETICA DE TESTES LTDA", tradeName: "Sintética Testes", registrationStatus: "ATIVA", registrationOk: true,
      address: "RUA DAS GAIVOTAS, 100 - CENTRO, CEP 59178-000", city: "TIBAU DO SUL", state: "RN" } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://brasilapi.com.br/api/cnpj/v1/${CNPJ}`);
    expect(BRASIL_API_CNPJ_URL).toBe("https://brasilapi.com.br/api/cnpj/v1/");
    expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store", headers: { Accept: "application/json" } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    // nada além do CNPJ vai no pedido: sem corpo, sem cabeçalho de identificação
    expect(init?.body).toBeUndefined();
    expect(Object.keys(init?.headers as Record<string, string>)).toEqual(["Accept"]);
  });

  it("empresa não ativa: os dados vêm, com a situação e registrationOk = false", async () => {
    for (const status of ["BAIXADA", "INAPTA", "SUSPENSA", "NULA"]) {
      clearCnpjLookupCache();
      const result = await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json(company({ descricao_situacao_cadastral: status }))) });
      expect(result).toMatchObject({ state: "found", company: { name: "EMPRESA SINTETICA DE TESTES LTDA", registrationStatus: status, registrationOk: false } });
    }
    clearCnpjLookupCache();
    // situação em minúsculas ainda é reconhecida; sem situação, não se afirma nada
    expect(await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json(company({ descricao_situacao_cadastral: " ativa " }))) }))
      .toMatchObject({ company: { registrationStatus: "ATIVA", registrationOk: true } });
    clearCnpjLookupCache();
    expect(await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json(company({ descricao_situacao_cadastral: null }))) }))
      .toMatchObject({ company: { registrationStatus: null, registrationOk: null } });
  });

  it("404: a base não conhece o CNPJ (não é erro, e o texto da resposta não é aproveitado)", async () => {
    const fetchImpl = fetchReturning(json({ message: "CNPJ 11.222.333/0001-81 não encontrado", type: "not_found" }, 404));
    expect(await lookupCnpj(CNPJ, { fetchImpl })).toEqual({ state: "not_found" });
    clearCnpjLookupCache();
    expect(await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json({ message: "CNPJ inválido" }, 400)) })).toEqual({ state: "not_found" });
  });

  it("timeout: depois de 6 s a chamada é cancelada e a resposta é 'não deu para saber agora'", async () => {
    expect(CNPJ_LOOKUP_TIMEOUT_MS).toBe(6000);
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const fetchImpl = vi.fn<typeof fetch>((_url, init) => new Promise<Response>((_resolve, reject) => {
        signal = init?.signal ?? undefined;
        signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
      }));
      const pending = lookupCnpj(CNPJ, { fetchImpl });
      await vi.advanceTimersByTimeAsync(5999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal?.aborted).toBe(true);
      expect(await pending).toEqual({ state: "unavailable", reason: "timeout" });
      // corpo que não termina de chegar também cai no mesmo limite
      const stalled = vi.fn<typeof fetch>(async (_url, init) => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"razao_social":"EMPRESA'));
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
        },
      }), { status: 200 }));
      const slowBody = lookupCnpj(OTHER_CNPJ, { fetchImpl: stalled });
      await vi.advanceTimersByTimeAsync(6000);
      expect(await slowBody).toEqual({ state: "unavailable", reason: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("resposta inválida: o que não é a empresa pedida nunca é aproveitado", async () => {
    const invalid: unknown[] = [
      "<html>erro do provedor</html>", "", "[]", "null", "42", "\"texto\"", {}, { razao_social: "" }, { razao_social: 123 }, { razao_social: "   " }, { razao_social: "A" },
      company({ razao_social: null }),
      // a resposta fala de OUTRA empresa
      company({ cnpj: OTHER_CNPJ }), company({ cnpj: "11.444.777/0001-61" }),
    ];
    for (const body of invalid) {
      clearCnpjLookupCache();
      expect(await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json(body)) }), JSON.stringify(body)).toEqual({ state: "unavailable", reason: "invalid_response" });
    }
    // campo estranho não derruba nada: vira null, e texto com quebra de linha ou caractere de controle é limpo e cortado
    clearCnpjLookupCache();
    const odd = await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json(company({
      razao_social: `  EMPRESA\n\tSINTETICA\u0000 <script>${"X".repeat(300)}`, nome_fantasia: { a: 1 }, logradouro: ["RUA"], numero: 100, bairro: null, municipio: 7, uf: "rio grande", cep: 1310100,
    }))) });
    expect(odd).toMatchObject({ state: "found", company: { tradeName: null, address: "100, CEP 01310-100", city: null, state: null } });
    const name = odd.state === "found" ? odd.company.name : "";
    expect(name.startsWith("EMPRESA SINTETICA <script>")).toBe(true);
    expect(name).toHaveLength(150);
    expect(name).not.toMatch(/[\u0000-\u001f]/);
  });

  it("falha do serviço (rede, 429, 500, redirecionamento): só o motivo, nunca o texto do erro", async () => {
    const secret = "getaddrinfo ENOTFOUND brasilapi.com.br token=sintetico";
    const network = await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(new TypeError(secret)) });
    expect(network).toEqual({ state: "unavailable", reason: "network" });
    expect(JSON.stringify(network)).not.toContain("ENOTFOUND");
    for (const status of [201, 301, 403, 429, 500, 502, 503]) {
      const result = await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json({ message: secret, razao_social: "EMPRESA SINTETICA DE TESTES LTDA" }, status)) });
      expect(result, String(status)).toEqual({ state: "unavailable", reason: "http" });
      expect(JSON.stringify(result)).not.toContain("sintetico");
    }
  });

  it("limite de tamanho: resposta grande demais é descartada, pelo cabeçalho ou no meio da leitura", async () => {
    const declared = fetchReturning(json(company(), 200, { "Content-Length": String(CNPJ_LOOKUP_MAX_BYTES + 1) }));
    expect(await lookupCnpj(CNPJ, { fetchImpl: declared })).toEqual({ state: "unavailable", reason: "too_large" });
    // sem o cabeçalho, a leitura para assim que passa do limite
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    const endless = new ReadableStream<Uint8Array>({ pull(controller) { pulled += 1; controller.enqueue(chunk); }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
    expect(await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(new Response(endless, { status: 200 })) })).toEqual({ state: "unavailable", reason: "too_large" });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(CNPJ_LOOKUP_MAX_BYTES / chunk.byteLength + 2);
    // resposta do tamanho permitido passa
    const padded = JSON.stringify({ ...company(), enchimento: "x".repeat(100_000) });
    expect(await lookupCnpj(CNPJ, { fetchImpl: fetchReturning(json(padded)) })).toMatchObject({ state: "found" });
  });

  it("cache: a mesma empresa não é consultada de novo por 24 h; falha nunca fica guardada", async () => {
    let now = Date.parse("2026-11-29T12:00:00Z");
    const clock = () => now;
    const fetchImpl = fetchReturning(new TypeError("fora do ar"), json(company()), json(company({ razao_social: "EMPRESA SINTETICA NOVA RAZAO LTDA" })));
    // 1ª: falha (não guarda); 2ª: sucesso (guarda)
    expect(await lookupCnpj(CNPJ, { fetchImpl, now: clock })).toMatchObject({ state: "unavailable" });
    expect(await lookupCnpj(CNPJ, { fetchImpl, now: clock })).toMatchObject({ state: "found", company: { name: "EMPRESA SINTETICA DE TESTES LTDA" } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    now += CNPJ_LOOKUP_CACHE_MS - 1;
    expect(await lookupCnpj(CNPJ, { fetchImpl, now: clock })).toMatchObject({ state: "found", company: { name: "EMPRESA SINTETICA DE TESTES LTDA" } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(CNPJ_LOOKUP_CACHE_MS).toBe(24 * 60 * 60 * 1000);
    // passadas as 24 h, consulta de novo
    now += 1;
    expect(await lookupCnpj(CNPJ, { fetchImpl, now: clock })).toMatchObject({ state: "found", company: { name: "EMPRESA SINTETICA NOVA RAZAO LTDA" } });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("cache: cada CNPJ tem a sua resposta, 'não encontrado' vale por menos tempo e pedidos simultâneos viram um só", async () => {
    let now = 1_000_000;
    const clock = () => now;
    const fetchImpl = vi.fn<typeof fetch>(async url => String(url).endsWith(OTHER_CNPJ) ? json({ message: "não encontrado" }, 404) : json(company()));
    const [first, second, other] = await Promise.all([lookupCnpj(CNPJ, { fetchImpl, now: clock }), lookupCnpj(CNPJ, { fetchImpl, now: clock }), lookupCnpj(OTHER_CNPJ, { fetchImpl, now: clock })]);
    expect(first).toMatchObject({ state: "found" });
    expect(second).toEqual(first);
    expect(other).toEqual({ state: "not_found" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    now += CNPJ_LOOKUP_MISS_CACHE_MS - 1;
    expect(await lookupCnpj(OTHER_CNPJ, { fetchImpl, now: clock })).toEqual({ state: "not_found" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    now += 1;
    await lookupCnpj(OTHER_CNPJ, { fetchImpl, now: clock });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(CNPJ_LOOKUP_MISS_CACHE_MS).toBeLessThan(CNPJ_LOOKUP_CACHE_MS);
  });

  it("nunca consulta o que não é um CNPJ com os dígitos certos (CPF, máscara, dígito errado, texto)", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    for (const value of ["11144477735", "11.222.333/0001-81", "11222333000180", "00000000000000", "", "../../cep/v1/59178000", `${CNPJ}?x=1`, null, undefined, 11222333000181]) {
      expect(await lookupCnpj(value as string, { fetchImpl }), String(value)).toEqual({ state: "unavailable", reason: "invalid_request" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("base reserva de CNPJ", () => {
  it("quando a primeira base recusa (429), consulta a segunda com o mesmo CNPJ e aproveita a resposta", async () => {
    const cnpj = "11222333000181";
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      if (calls.length === 1) return new Response("Too Many Requests", { status: 429 });
      return new Response(JSON.stringify({ cnpj, razao_social: "EMPRESA FICTICIA LTDA", nome_fantasia: "FICTICIA", descricao_situacao_cadastral: "ATIVA", municipio: "NATAL", uf: "RN" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await lookupCnpj(cnpj, { fetchImpl, sources: CNPJ_LOOKUP_SOURCES });
    expect(calls).toEqual([`${CNPJ_LOOKUP_SOURCES[0]}${cnpj}`, `${CNPJ_LOOKUP_SOURCES[1]}${cnpj}`]);
    expect(result).toMatchObject({ state: "found", company: { name: "EMPRESA FICTICIA LTDA" } });
  });

  it("'não encontrado' na primeira base é resposta definitiva: não consulta a segunda", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => { calls.push(String(url)); return new Response("", { status: 404 }); }) as unknown as typeof fetch;
    const result = await lookupCnpj("11444777000161", { fetchImpl, sources: CNPJ_LOOKUP_SOURCES });
    expect(calls).toHaveLength(1);
    expect(result).toEqual({ state: "not_found" });
  });
});
