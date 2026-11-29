import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({
  adnConfigured: vi.fn(), adnCollect: vi.fn(), statuses: vi.fn(), dfeEnabled: vi.fn(), dfeConfiguration: vi.fn(), acknowledgementEnabled: vi.fn(),
  openDatabase: vi.fn(), acquire: vi.fn(), release: vi.fn(), createStore: vi.fn(), collectSource: vi.fn(), soapRequest: vi.fn(),
}));
vi.mock("../adn-config.server", () => ({ adnCollectionConfigured: mock.adnConfigured }));
vi.mock("../adn-sync.server", () => ({ collectConfiguredAdnBatches: mock.adnCollect }));
vi.mock("../notes-read.server", () => ({ getDfeSourceStatuses: mock.statuses }));
vi.mock("./dfe-config.server", () => ({
  dfeCollectionEnabled: mock.dfeEnabled, dfeConfiguration: mock.dfeConfiguration, nfeAcknowledgementEnabled: mock.acknowledgementEnabled,
}));
vi.mock("./dfe-store.server", () => ({
  openDfeDatabase: mock.openDatabase,
  createCollectionLock: () => ({ acquire: mock.acquire, release: mock.release }),
  createDfeRunStore: mock.createStore,
}));
vi.mock("./dfe-transport.server", () => ({ createDfeSoapRequest: () => mock.soapRequest }));
vi.mock("./dfe-sync.server", async importOriginal => ({ ...await importOriginal<typeof import("./dfe-sync.server")>(), collectDfeSource: mock.collectSource }));

import { DFE_MIN_INTERVAL_MS, FISCAL_SOURCE_LABELS, type DfeSourceStatus, type FiscalCollectionSource } from "../notes-contract";
import { dfeSourceResult, resetDfeMemoryBlocks } from "./dfe-sync.server";
import { isCollectionDue, maybeTriggerFiscalCollection, resetOpportunisticTrigger, runFiscalCollection } from "./fiscal-collection.server";
import { COMPANY } from "./dfe.test-fixture";

const NOW = Date.parse("2026-11-29T13:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const status = (source: FiscalCollectionSource, values: Partial<DfeSourceStatus> = {}): DfeSourceStatus => ({
  source, label: FISCAL_SOURCE_LABELS[source], available: true, lastCheckedAt: null, lastStatus: null, lastStatusCode: null, lastMessage: null,
  blockedUntil: null, nextAllowedAt: null, running: false, runningSince: null, ultNsu: null, maxNsu: null, pendingGaps: 0, due: true, ...values,
});
const archiveKey = () => Buffer.alloc(32, 5);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  resetOpportunisticTrigger();
  resetDfeMemoryBlocks();
  mock.adnConfigured.mockReturnValue(true);
  mock.dfeEnabled.mockReturnValue(true);
  mock.acknowledgementEnabled.mockReturnValue(false);
  mock.openDatabase.mockResolvedValue({ client: {}, propertyId: "property" });
  mock.acquire.mockResolvedValue({ acquired: true, token: "token-nfse", ult_nsu: "0".repeat(15), max_nsu: "0".repeat(15), gaps: [], blocked_until: null, last_checked_at: null });
  mock.release.mockResolvedValue(true);
  mock.adnCollect.mockResolvedValue({ state: "empty", count: 0, batches: 1, caughtUp: true });
  mock.dfeConfiguration.mockImplementation(() => ({ companyCnpj: COMPANY, credential: { certificatePem: "c", chainPem: "c", keyPem: "k", validTo: "" },
    archiveKey: archiveKey(), acknowledgementEnabled: false }));
  mock.createStore.mockImplementation((_db, source) => ({ source }));
  mock.collectSource.mockImplementation(async options => dfeSourceResult(options.source, "empty", null, { statusCode: "137" }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("coleta das três fontes", () => {
  it("roda NFS-e, NF-e e CT-e e devolve um resumo por fonte, na ordem da tela", async () => {
    mock.adnCollect.mockResolvedValue({ state: "imported", count: 2, batches: 1, caughtUp: true });
    mock.collectSource.mockImplementation(async options => options.source === "nfe"
      ? dfeSourceResult("nfe", "ok", null, { statusCode: "138", documents: 3, batches: 1 })
      : dfeSourceResult("cte", "empty", null, { statusCode: "137" }));
    const result = await runFiscalCollection({ trigger: "cron", actor: "cron" });
    expect(result.sources.map(source => [source.source, source.status, source.documents])).toEqual([["nfse", "ok", 2], ["nfe", "ok", 3], ["cte", "empty", 0]]);
    expect(result.message).toBe("Atualização concluída: 5 documentos novos.");
    expect(mock.collectSource).toHaveBeenCalledTimes(2);
    expect(mock.createStore.mock.calls.map(call => call.slice(1))).toEqual([["nfe", "cron", "cron"], ["cte", "cron", "cron"]]);
    // fim da fila da NFS-e: a trava é solta com o tempo de espera
    expect(mock.release).toHaveBeenCalledWith("token-nfse", expect.objectContaining({ status: "ok", documents: 2,
      blocked_until: new Date(NOW + DFE_MIN_INTERVAL_MS).toISOString() }));
  });

  it("chave da SEFAZ desligada: NF-e e CT-e ficam como desligadas e nada é configurado nem consultado", async () => {
    mock.dfeEnabled.mockReturnValue(false);
    const result = await runFiscalCollection({ trigger: "manual", actor: "joao:admin" });
    expect(result.sources.map(source => source.status)).toEqual(["empty", "disabled", "disabled"]);
    expect(mock.dfeConfiguration).not.toHaveBeenCalled();
    expect(mock.collectSource).not.toHaveBeenCalled();
  });

  it("configuração incompleta falha fechado, com frase clara e sem consultar a SEFAZ", async () => {
    mock.dfeConfiguration.mockImplementation(() => { throw new Error("FISCAL_CERTIFICATE_HOLDER_MISMATCH"); });
    const result = await runFiscalCollection({ trigger: "manual", actor: "joao:admin", sources: ["nfe", "cte"] });
    expect(result.sources.map(source => [source.status, source.statusCode])).toEqual([
      ["failed", "FISCAL_CERTIFICATE_HOLDER_MISMATCH"], ["failed", "FISCAL_CERTIFICATE_HOLDER_MISMATCH"]]);
    expect(result.sources[0].message).toContain("ainda não está pronta no servidor");
    expect(result.message).toBe("Não foi possível buscar as notas agora.");
    expect(mock.collectSource).not.toHaveBeenCalled();
    expect(mock.adnCollect).not.toHaveBeenCalled();
  });

  it("a ciência só é entregue ao orquestrador para a NF-e e com a chave de ambiente ligada", async () => {
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfe", "cte"] });
    expect(mock.collectSource.mock.calls.map(call => typeof call[0].acknowledge)).toEqual(["undefined", "undefined"]);
    mock.collectSource.mockClear();
    mock.dfeConfiguration.mockImplementation(() => ({ companyCnpj: COMPANY, credential: { certificatePem: "c", chainPem: "c", keyPem: "k", validTo: "" },
      archiveKey: archiveKey(), acknowledgementEnabled: true }));
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfe", "cte"] });
    expect(mock.collectSource.mock.calls.map(call => [call[0].source, typeof call[0].acknowledge])).toEqual([["nfe", "function"], ["cte", "undefined"]]);
  });

  it("a chave do acervo é zerada na memória ao terminar", async () => {
    const key = archiveKey();
    mock.dfeConfiguration.mockImplementation(() => ({ companyCnpj: COMPANY, credential: { certificatePem: "c", chainPem: "c", keyPem: "k", validTo: "" },
      archiveKey: key, acknowledgementEnabled: false }));
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfe"] });
    expect(key.equals(Buffer.alloc(32))).toBe(true);
  });

  it("NFS-e: respeita trava e bloqueio; sem a trava (migration ainda não aplicada) roda como antes", async () => {
    mock.acquire.mockResolvedValueOnce({ acquired: false, reason: "blocked", running_since: null, blocked_until: "2026-11-29T13:30:00Z", last_checked_at: null });
    const blocked = await runFiscalCollection({ trigger: "manual", actor: "joao:admin", sources: ["nfse"] });
    expect(blocked.sources[0]).toMatchObject({ status: "blocked", blockedUntil: "2026-11-29T13:30:00Z" });
    expect(blocked.message).toBe("Nada para buscar agora: as consultas foram feitas há pouco. Tente de novo mais tarde.");
    expect(mock.adnCollect).not.toHaveBeenCalled();

    mock.acquire.mockRejectedValueOnce(new Error("FISCAL_STORE_UNAVAILABLE"));
    mock.adnCollect.mockResolvedValue({ state: "imported", count: 1, batches: 1, caughtUp: true });
    const unlocked = await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(unlocked.sources[0]).toMatchObject({ status: "ok", documents: 1 });
    expect(mock.release).not.toHaveBeenCalled();
  });

  it("NFS-e: limite do serviço (429) vira espera; outra falha não bloqueia e não vaza texto", async () => {
    mock.adnCollect.mockRejectedValueOnce(new Error("ADN_HTTP_429"));
    const limited = await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(limited.sources[0]).toMatchObject({ status: "blocked", statusCode: "ADN_HTTP_429", blockedUntil: new Date(NOW + DFE_MIN_INTERVAL_MS).toISOString() });
    mock.adnCollect.mockRejectedValueOnce(new Error("detalhe sensível do certificado"));
    const failed = await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(failed.sources[0]).toMatchObject({ status: "failed", statusCode: "FISCAL_COLLECTION_FAILED", blockedUntil: null });
    expect(JSON.stringify(failed)).not.toContain("sensível");
  });

  it("NFS-e: limite do serviço (429) DEPOIS do primeiro lote também vira espera, com o que já chegou contado", async () => {
    mock.adnCollect.mockResolvedValueOnce({ state: "partial", count: 50, batches: 1, caughtUp: false, errorCode: "ADN_HTTP_429" });
    const result = await runFiscalCollection({ trigger: "manual", actor: "joao:admin", sources: ["nfse"] });
    const until = new Date(NOW + DFE_MIN_INTERVAL_MS).toISOString();
    expect(result.sources[0]).toMatchObject({ status: "blocked", statusCode: "ADN_HTTP_429", documents: 50, batches: 1, hasMore: true, blockedUntil: until,
      message: "50 documentos novos. Consulta feita há pouco. A próxima só é liberada depois das 11:05." });
    expect(mock.release).toHaveBeenCalledWith("token-nfse", expect.objectContaining({ status: "blocked", status_code: "ADN_HTTP_429", blocked_until: until, documents: 50 }));
    // gravado como bloqueada, a fonte não é chamada de novo pelo gatilho automático dois minutos depois
    expect(isCollectionDue(status("nfse", { lastCheckedAt: ago(3), lastStatus: "blocked", blockedUntil: until }), NOW)).toBe(false);
  });

  it("NFS-e: outro erro depois do primeiro lote é falha (não 'continua em dois minutos') e o gatilho automático espera o intervalo", async () => {
    mock.adnCollect.mockResolvedValueOnce({ state: "partial", count: 50, batches: 1, caughtUp: false, errorCode: "ADN_HTTP_503" });
    const result = await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(result.sources[0]).toMatchObject({ status: "failed", statusCode: "ADN_HTTP_503", documents: 50, hasMore: true, blockedUntil: null,
      message: "50 documentos novos. Não foi possível buscar as notas agora. Nada foi perdido; tente de novo mais tarde." });
    expect(mock.release).toHaveBeenCalledWith("token-nfse", expect.objectContaining({ status: "failed", status_code: "ADN_HTTP_503", documents: 50 }));
    expect(mock.release.mock.calls[0][1]).not.toHaveProperty("blocked_until");
    expect(isCollectionDue(status("nfse", { lastCheckedAt: ago(3), lastStatus: "failed" }), NOW)).toBe(false);
    expect(isCollectionDue(status("nfse", { lastCheckedAt: ago(66), lastStatus: "failed" }), NOW)).toBe(true);
    // parada por tempo, sem erro, continua sendo "parcial": retomada em dois minutos
    mock.adnCollect.mockResolvedValueOnce({ state: "imported", count: 200, batches: 4, caughtUp: false });
    const partial = await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(partial.sources[0]).toMatchObject({ status: "partial", statusCode: null, hasMore: true, blockedUntil: null });
  });

  it("NFS-e: espera que o banco não confirmou fica na memória do processo, sem pedir a trava nem consultar o portal", async () => {
    const until = new Date(NOW + DFE_MIN_INTERVAL_MS).toISOString();
    // limite do portal (429) e a trava não solta: o prazo não chegou ao banco
    mock.adnCollect.mockRejectedValueOnce(new Error("ADN_HTTP_429"));
    mock.release.mockRejectedValueOnce(new Error("FISCAL_STORE_UNAVAILABLE"));
    const limited = await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(limited.sources[0]).toMatchObject({ status: "blocked", statusCode: "ADN_HTTP_429", blockedUntil: until });
    mock.acquire.mockClear();
    mock.adnCollect.mockClear();
    const again = await runFiscalCollection({ trigger: "manual", actor: "joao:admin", sources: ["nfse"] });
    expect(again.sources[0]).toMatchObject({ status: "blocked", statusCode: "WAITING", blockedUntil: until,
      message: "Consulta feita há pouco. A próxima só é liberada depois das 11:05." });
    expect(mock.acquire).not.toHaveBeenCalled();
    expect(mock.adnCollect).not.toHaveBeenCalled();
    // vencido o prazo, volta a consultar
    vi.setSystemTime(NOW + DFE_MIN_INTERVAL_MS + 1);
    expect((await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] })).sources[0]).toMatchObject({ status: "empty" });
    expect(mock.adnCollect).toHaveBeenCalledTimes(1);
  });

  it("NFS-e: fim de fila com a trava que não solta também para na memória; a que o banco confirmou, não", async () => {
    mock.release.mockResolvedValueOnce(false);
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    mock.adnCollect.mockClear();
    expect((await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] })).sources[0]).toMatchObject({ status: "blocked", statusCode: "WAITING" });
    expect(mock.adnCollect).not.toHaveBeenCalled();

    resetDfeMemoryBlocks();
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(mock.adnCollect).toHaveBeenCalledTimes(2);
  });

  it("NFS-e sem a trava (migration ainda não aplicada): só o limite do portal fica na memória; o fim de fila segue como antes", async () => {
    mock.acquire.mockRejectedValue(new Error("FISCAL_STORE_UNAVAILABLE"));
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    expect(mock.adnCollect).toHaveBeenCalledTimes(2);
    mock.adnCollect.mockRejectedValueOnce(new Error("ADN_HTTP_429"));
    await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] });
    mock.adnCollect.mockClear();
    expect((await runFiscalCollection({ trigger: "cron", actor: "cron", sources: ["nfse"] })).sources[0]).toMatchObject({ status: "blocked", statusCode: "WAITING" });
    expect(mock.adnCollect).not.toHaveBeenCalled();
    expect(mock.release).not.toHaveBeenCalled();
  });

  it("NFS-e desligada não pede trava; banco indisponível deixa NF-e e CT-e como falha", async () => {
    mock.adnConfigured.mockReturnValue(false);
    mock.openDatabase.mockRejectedValue(new Error("FISCAL_PROPERTY_UNAVAILABLE"));
    const result = await runFiscalCollection({ trigger: "cron", actor: "cron" });
    expect(result.sources.map(source => [source.status, source.statusCode])).toEqual([
      ["disabled", null], ["failed", "FISCAL_STORE_UNAVAILABLE"], ["failed", "FISCAL_STORE_UNAVAILABLE"]]);
    expect(mock.acquire).not.toHaveBeenCalled();
    expect(mock.collectSource).not.toHaveBeenCalled();
  });

  it("o registro da execução não tem dado fiscal", async () => {
    await runFiscalCollection({ trigger: "cron", actor: "cron" });
    const logged = vi.mocked(console.info).mock.calls.map(call => String(call[0])).join("\n");
    expect(logged).toContain("\"event\":\"fiscal_collection\"");
    expect(logged).not.toContain(COMPANY);
    expect(logged).not.toMatch(/\d{44}/);
  });
});

describe("gatilho oportunista", () => {
  it("vale coletar: nunca coletou, passou de 65 minutos ou a última leitura parou no meio", () => {
    expect(isCollectionDue(status("nfe"), NOW)).toBe(true);
    expect(isCollectionDue(status("nfe", { lastCheckedAt: ago(66) }), NOW)).toBe(true);
    expect(isCollectionDue(status("nfe", { lastCheckedAt: ago(64) }), NOW)).toBe(false);
    expect(isCollectionDue(status("nfe", { lastCheckedAt: ago(5), lastStatus: "partial" }), NOW)).toBe(true);
    expect(isCollectionDue(status("nfe", { lastCheckedAt: ago(1), lastStatus: "partial" }), NOW)).toBe(false);
    expect(isCollectionDue(status("nfe", { lastCheckedAt: ago(90), blockedUntil: new Date(NOW + 60_000).toISOString() }), NOW)).toBe(false);
    expect(isCollectionDue(status("nfe", { lastCheckedAt: ago(90), running: true }), NOW)).toBe(false);
    expect(isCollectionDue(status("nfe", { available: false }), NOW)).toBe(false);
  });

  it("dispara só as fontes ligadas e atrasadas, como coleta oportunista", async () => {
    mock.statuses.mockResolvedValue([status("nfse"), status("nfe", { lastCheckedAt: ago(10) }), status("cte", { lastCheckedAt: ago(70) })]);
    const result = await maybeTriggerFiscalCollection();
    expect(result?.sources.map(source => source.source)).toEqual(["nfse", "cte"]);
    expect(mock.collectSource).toHaveBeenCalledTimes(1);
    expect(mock.collectSource.mock.calls[0][0]).toMatchObject({ source: "cte", budgetMs: 30_000 });
    expect(mock.createStore.mock.calls[0].slice(1)).toEqual(["cte", "opportunistic", "sistema"]);
  });

  it("nada atrasado, tudo desligado ou conferido há menos de um minuto: não faz nada", async () => {
    mock.statuses.mockResolvedValue([status("nfse", { lastCheckedAt: ago(5) }), status("nfe", { lastCheckedAt: ago(5) }), status("cte", { lastCheckedAt: ago(5) })]);
    expect(await maybeTriggerFiscalCollection()).toBeNull();
    expect(mock.statuses).toHaveBeenCalledTimes(1);
    // mesma instância, menos de um minuto depois: nem lê a situação
    mock.statuses.mockResolvedValue([status("nfse"), status("nfe"), status("cte")]);
    expect(await maybeTriggerFiscalCollection()).toBeNull();
    expect(mock.statuses).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + 61_000);
    expect((await maybeTriggerFiscalCollection())?.sources).toHaveLength(3);

    resetOpportunisticTrigger();
    mock.adnConfigured.mockReturnValue(false);
    mock.dfeEnabled.mockReturnValue(false);
    mock.statuses.mockClear();
    expect(await maybeTriggerFiscalCollection()).toBeNull();
    expect(mock.statuses).not.toHaveBeenCalled();
  });

  it("fonte desligada não é disparada e erro de leitura nunca chega à página", async () => {
    mock.dfeEnabled.mockReturnValue(false);
    mock.statuses.mockResolvedValue([status("nfse"), status("nfe"), status("cte")]);
    expect((await maybeTriggerFiscalCollection())?.sources.map(source => source.source)).toEqual(["nfse"]);
    resetOpportunisticTrigger();
    mock.statuses.mockRejectedValue(new Error("FISCAL_UNAVAILABLE"));
    await expect(maybeTriggerFiscalCollection()).resolves.toBeNull();
  });
});
