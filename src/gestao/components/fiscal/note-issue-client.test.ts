import { afterEach, describe, expect, it, vi } from "vitest";
import { TAX_ID_LOOKUP_TIMEOUT_MS, browserIssueTransport, lookupTaxId } from "./note-issue-client";

// Sem rede: fetch é sempre de mentira. CPF e CNPJ de exemplo com dígitos válidos, nomes inventados.
const CPF = "52998224725";
const CNPJ = "11222333000181";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const found = { ok: true, kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", name: "Empresa Sintética Ltda", tradeName: null, registrationStatus: "ATIVA",
  registrationOk: true, address: null, city: "Cidade Exemplo", state: "CE", source: "receita", message: "Dados da Receita. Confira." };

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("consulta do CPF ou CNPJ pela rota da área", () => {
  it("pede POST /gestao/api/fiscal/documento com o número e a reserva no corpo (nunca no endereço), sem guardar em cache, e lê a resposta", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => json(found));
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupTaxId(CNPJ, "R1");
    expect(result).toMatchObject({ kind: "cnpj", valid: true, name: "Empresa Sintética Ltda", city: "Cidade Exemplo", state: "CE", registrationOk: true, source: "receita" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/gestao/api/fiscal/documento");
    expect(init).toMatchObject({ method: "POST", cache: "no-store" });
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({ valor: CNPJ, reserva: "R1" });
    // Sem reserva (área fiscal sem contexto), o campo não vai. E o CPF nunca aparece no endereço do pedido.
    await lookupTaxId(CPF, null);
    expect(fetchMock.mock.calls[1][0]).toBe("/gestao/api/fiscal/documento");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ valor: CPF });
    // Código de reserva fora do formato que a rota aceita não vai junto: a consulta não se perde por causa dele.
    await lookupTaxId(CNPJ, "reserva com espaço");
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ valor: CNPJ });
    for (const [calledUrl] of fetchMock.mock.calls) expect(calledUrl).not.toMatch(/\d{11}/);
  });

  it("só consulta número completo: nada de rede para número incompleto ou com pontuação", async () => {
    const fetchMock = vi.fn(async () => json(found));
    vi.stubGlobal("fetch", fetchMock);
    for (const wrong of ["", "123", "529.982.247-25", "1122233300018", "112223330001811"]) expect(await lookupTaxId(wrong, "R1")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rota fora do ar, sem permissão, resposta de erro ou ilegível: devolve nada e nunca lança", async () => {
    const answers: (() => Promise<Response>)[] = [
      async () => { throw new TypeError("rede fora do ar"); },
      async () => json({ ok: false, code: "UNAVAILABLE", message: "Indisponível." }, 503),
      async () => json({ ok: false, code: "FORBIDDEN", message: "Sem acesso." }, 403),
      async () => new Response("<html>erro</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
      async () => json({ ok: false, code: "INVALID_INPUT", message: "Pedido inválido." }),
      async () => new Response(null, { status: 404 }),
    ];
    for (const answer of answers) {
      vi.stubGlobal("fetch", vi.fn(answer));
      await expect(lookupTaxId(CNPJ, "R1")).resolves.toBeNull();
    }
  });

  it("cancelar a consulta aborta o pedido; consulta já cancelada nem sai", async () => {
    let seen: AbortSignal | null = null;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      seen = init?.signal ?? null;
      init?.signal?.addEventListener("abort", () => reject(new DOMException("cancelado", "AbortError")));
    })));
    const controller = new AbortController();
    const pending = lookupTaxId(CNPJ, "R1", controller.signal);
    controller.abort();
    await expect(pending).resolves.toBeNull();
    expect((seen as AbortSignal | null)?.aborted).toBe(true);
    const fetchMock = vi.fn(async () => json(found));
    vi.stubGlobal("fetch", fetchMock);
    expect(await lookupTaxId(CNPJ, "R1", controller.signal)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("consulta que demora demais é abandonada: a pessoa segue sem os dados", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("demorou", "AbortError")));
    })));
    const pending = lookupTaxId(CNPJ, "R1");
    await vi.advanceTimersByTimeAsync(TAX_ID_LOOKUP_TIMEOUT_MS + 1);
    await expect(pending).resolves.toBeNull();
  });

  it("a confirmação de emissão usa esta consulta", () => {
    expect(browserIssueTransport.lookup).toBe(lookupTaxId);
  });
});
