import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  identity: { username: "synthetic-admin", pageAccess: ["fiscal_documents"] } as { username: string; pageAccess: string[] } | null,
  allowed: true,
  snapshot: { state: "connected", complete: true, reservations: [{ reference: "QA01", externalId: "stays-synthetic", primaryGuestName: "Hóspede Sintético", clientId: null }] } as unknown,
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => mocks.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: async () => mocks.allowed }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({
  getStaysHospitalitySnapshot: async () => mocks.snapshot, getVisiblePrimaryGuestNames: async () => new Map<string, string>() }));

import { clearCnpjLookupCache } from "@/gestao/lib/integrations/fiscal/brasil-api-cnpj.server";
import * as route from "./route";
import { POST } from "./route";

// Documentos de exemplo dos manuais e empresa inventada. A rede é sempre o fetch falso.
const ORIGIN = "https://example.test";
const CPF = "11144477735";
const CNPJ = "11222333000181";
const fetchMock = vi.fn<typeof fetch>();
const post = (body: unknown, origin = ORIGIN) => new NextRequest(`${ORIGIN}/gestao/api/fiscal/documento`,
  { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const company = { cnpj: CNPJ, razao_social: "EMPRESA SINTETICA DE TESTES LTDA", nome_fantasia: "Sintética Testes", descricao_situacao_cadastral: "ATIVA",
  logradouro: "RUA DAS GAIVOTAS", numero: "100", bairro: "CENTRO", municipio: "TIBAU DO SUL", uf: "RN", cep: "59178000" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  mocks.identity = { username: "synthetic-admin", pageAccess: ["fiscal_documents"] }; mocks.allowed = true;
  clearCnpjLookupCache();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /gestao/api/fiscal/documento (o documento vai no corpo, nunca no endereço)", () => {
  it("só administrador logado da área fiscal: 401 sem sessão, 403 sem permissão, e nada é consultado", async () => {
    mocks.identity = null;
    let response = await POST(post({ valor: CNPJ }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, code: "UNAUTHENTICATED", message: "Sua sessão terminou. Entre de novo para continuar." });
    mocks.identity = { username: "synthetic-viewer", pageAccess: ["reservations"] }; mocks.allowed = false;
    response = await POST(post({ valor: CNPJ }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("CPF nunca vai no endereço: a rota não tem GET (o Next responde 405), só POST", () => {
    expect(Object.keys(route)).not.toContain("GET");
    expect(typeof route.POST).toBe("function");
  });

  it("CPF pelo corpo do pedido: confere os dígitos aqui, sugere o hóspede da reserva e nunca chama serviço externo; resposta sem cache", async () => {
    const response = await POST(post({ valor: CPF, reserva: "QA01" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: true, kind: "cpf", valid: true, formatted: "111.444.777-35", name: "Hóspede Sintético", tradeName: null,
      registrationStatus: null, registrationOk: null, address: null, city: null, state: null, source: "reserva", message: "CPF válido. Confira o nome." });
    expect(await (await POST(post({ valor: CPF }))).json()).toMatchObject({ ok: true, kind: "cpf", valid: true, name: null, source: null, message: "CPF válido. Preencha o nome." });
    expect(await (await POST(post({ valor: "11144477734", reserva: "QA01" }))).json()).toMatchObject({ ok: true, kind: "cpf", valid: false, name: null, source: null, message: "CPF inválido. Confira os números." });
    expect((await POST(post({ valor: CPF, reserva: "QA01/../x" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("CNPJ: traz os dados públicos da empresa, no formato combinado com a tela", async () => {
    fetchMock.mockResolvedValueOnce(json(company));
    const response = await POST(post({ valor: CNPJ, reserva: "QA01" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({ ok: true, kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", name: "EMPRESA SINTETICA DE TESTES LTDA", tradeName: "Sintética Testes",
      registrationStatus: "ATIVA", registrationOk: true, address: "RUA DAS GAIVOTAS, 100 - CENTRO, CEP 59178-000", city: "TIBAU DO SUL", state: "RN", source: "receita",
      message: "Empresa encontrada. Confira o nome." });
    // exatamente os campos do contrato, nem um a mais
    expect(Object.keys(body).sort()).toEqual(["address", "city", "formatted", "kind", "message", "name", "ok", "registrationOk", "registrationStatus", "source", "state", "tradeName", "valid"]);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`https://brasilapi.com.br/api/cnpj/v1/${CNPJ}`, expect.anything());
  });

  it("CNPJ com empresa não ativa: 200 com alerta (não bloqueia)", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...company, descricao_situacao_cadastral: "INAPTA" }));
    expect(await (await POST(post({ valor: CNPJ }))).json()).toMatchObject({ ok: true, valid: true, registrationStatus: "INAPTA", registrationOk: false, name: "EMPRESA SINTETICA DE TESTES LTDA",
      message: "Atenção: na Receita esta empresa está com a situação \"INAPTA\". Confira antes de emitir a nota." });
  });

  it("serviço fora do ar: continua 200, válido, sem dados e sem repassar o erro", async () => {
    // a base principal e a reserva caem do mesmo jeito
    fetchMock.mockRejectedValueOnce(new Error("connect ETIMEDOUT 203.0.113.7:443")).mockRejectedValueOnce(new Error("connect ETIMEDOUT 203.0.113.8:443"));
    const response = await POST(post({ valor: CNPJ }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ ok: true, kind: "cnpj", valid: true, formatted: "11.222.333/0001-81", name: null, tradeName: null, registrationStatus: null, registrationOk: null,
      address: null, city: null, state: null, source: null, message: "Não foi possível buscar os dados agora. Preencha o nome e siga." });
    expect(JSON.stringify(body)).not.toContain("ETIMEDOUT");
    fetchMock.mockResolvedValueOnce(json({ message: "não encontrado" }, 404));
    expect(await (await POST(post({ valor: CNPJ }))).json()).toMatchObject({ ok: true, valid: true, name: null, source: null,
      message: "CNPJ válido, mas a empresa não foi encontrada na Receita. Preencha o nome e siga." });
    expect(await (await POST(post({ valor: "11222333000180" }))).json()).toMatchObject({ ok: true, kind: "cnpj", valid: false, message: "CNPJ inválido. Confira os números." });
    // 2 (as duas bases fora do ar) + 1 ("não encontrado" na primeira encerra a busca); o CNPJ inválido nem consulta
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("pedido que não é CPF nem CNPJ, ou com reserva fora do formato: 400, sem repetir o que foi digitado", async () => {
    for (const body of [{}, { valor: "" }, { valor: "123" }, { valor: "1114447773" }, { valor: "abc" }, { valor: "112223330001811" }, { valor: CNPJ, reserva: "QA01/../x" }, { reserva: "QA01" }]) {
      const response = await POST(post(body));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "INVALID_INPUT", message: "Informe o CPF (11 números) ou o CNPJ (14 números)." });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("POST /gestao/api/fiscal/documento: formatos e origem", () => {
  it("aceita o número com máscara e exige que o pedido venha da própria área", async () => {
    fetchMock.mockResolvedValueOnce(json(company));
    expect(await (await POST(post({ valor: "11.222.333/0001-81" }))).json()).toMatchObject({ ok: true, kind: "cnpj", valid: true, name: "EMPRESA SINTETICA DE TESTES LTDA", source: "receita" });
    expect(await (await POST(post({ valor: "111.444.777-35", reserva: "QA01" }))).json()).toMatchObject({ ok: true, kind: "cpf", valid: true, name: "Hóspede Sintético", source: "reserva" });
    expect((await POST(post({ valor: CPF }, "https://other.test"))).status).toBe(403);
    for (const body of ["not json", "[]", {}, { valor: 11144477735 }, { valor: CPF, reserva: 7 }, "x".repeat(500)]) {
      const response = await POST(post(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
