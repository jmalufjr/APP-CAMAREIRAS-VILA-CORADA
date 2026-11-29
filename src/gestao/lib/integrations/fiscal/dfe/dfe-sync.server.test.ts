import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { DFE_MIN_INTERVAL_MS, type DfeCursorChanges, type DfeGap, type DfeIngestEntry, type DfeRunOutcome } from "../notes-contract";
import type { DfeAcknowledgementResult } from "./dfe-manifestation.server";
import { parseDistributionResponse, type DfeDistributionResponse, type DfeQuery } from "./dfe-messages";
import {
  DFE_ACKNOWLEDGEMENT_WINDOW_MS, DFE_INDIVIDUAL_QUERIES_WINDOW_MS, collectDfeSource, dfeRunMessage, resetDfeMemoryBlocks,
  type DfeManifestationPatch, type DfePendingNote, type DfeRunStore, type DfeSyncOptions,
} from "./dfe-sync.server";
import { COMPANY, accessKey, distributionSoap, nsu, procNFe, resNFe, type FixtureDocument } from "./dfe.test-fixture";

const ARCHIVE_KEY = Buffer.alloc(32, 9);
const START = Date.parse("2026-11-29T13:00:00Z");
const summary = (number: number): FixtureDocument => ({ nsu: number, schema: "resNFe_v1.01.xsd", xml: resNFe(accessKey("55", number)) });
const answer = (status: string, ult = 0, max = 0, documents: FixtureDocument[] = []) =>
  parseDistributionResponse(distributionSoap("nfe", { status, ult, max, documents }));

/** Banco de mentira com as mesmas regras da migration 04: trava por token, cursor conferido e NSU que só sobe. */
function fakeStore(initial: { ult?: number; gaps?: DfeGap[]; blockedUntil?: string | null; lastCheckedAt?: string | null;
  pendingAcknowledgements?: DfePendingNote[]; pendingFullFetch?: DfePendingNote[] } = {}) {
  const db = {
    ult: nsu(initial.ult ?? 0), max: nsu(initial.ult ?? 0), gaps: initial.gaps ?? [] as DfeGap[], blockedUntil: initial.blockedUntil ?? null as string | null,
    token: null as string | null, runs: 0, documents: new Map<string, DfeIngestEntry>(), ingests: [] as { changes: DfeCursorChanges; count: number }[],
    released: [] as DfeRunOutcome[], manifestations: [] as ({ accessKey: string } & DfeManifestationPatch)[], fullFetches: [] as string[],
    acknowledgementQueries: [] as { issuedSince: string; retryBefore: string; limit: number }[], fullFetchQueries: [] as string[], expired: [] as string[],
    pendingAcknowledgements: initial.pendingAcknowledgements ?? [], pendingFullFetch: initial.pendingFullFetch ?? [],
    lastCheckedAt: initial.lastCheckedAt ?? null as string | null,
    loseLock: false,
    /** Banco que para de aceitar gravação: "ingest" (lote) e/ou "release" (soltar a trava). */
    failIngest: false, failRelease: false,
  };
  const store: DfeRunStore = {
    async acquire() {
      if (db.token) return { acquired: false, reason: "running", running_since: new Date(START).toISOString(), blocked_until: db.blockedUntil, last_checked_at: null };
      if (db.blockedUntil && Date.parse(db.blockedUntil) > START) {
        return { acquired: false, reason: "blocked", running_since: null, blocked_until: db.blockedUntil, last_checked_at: db.lastCheckedAt };
      }
      db.runs += 1;
      db.token = `run-${db.runs}`;
      return { acquired: true, token: db.token, ult_nsu: db.ult, max_nsu: db.max, gaps: db.gaps, blocked_until: db.blockedUntil, last_checked_at: db.lastCheckedAt };
    },
    async ingest(token, expectedUltNsu, changes, entries) {
      if (db.loseLock || token !== db.token) throw new Error("FISCAL_DFE_LOCK_LOST");
      if (db.failIngest) throw new Error("FISCAL_STORE_FAILED");
      if (expectedUltNsu !== db.ult) throw new Error("FISCAL_CURSOR_CONFLICT");
      if (changes.ult_nsu && changes.ult_nsu > db.ult) db.ult = changes.ult_nsu;
      if (changes.max_nsu && changes.max_nsu > db.max) db.max = changes.max_nsu;
      if (db.ult > db.max) db.max = db.ult;
      if (changes.gaps) {
        if (changes.gaps.some(gap => gap.from > gap.to || gap.to > db.ult)) throw new Error("FISCAL_GAPS_INVALID");
        db.gaps = changes.gaps;
      }
      if (changes.blocked_until && (!db.blockedUntil || changes.blocked_until > db.blockedUntil)) db.blockedUntil = changes.blocked_until;
      let inserted = 0;
      for (const entry of entries) {
        if (db.documents.has(entry.nsu)) continue;
        db.documents.set(entry.nsu, entry);
        inserted += 1;
      }
      db.ingests.push({ changes, count: entries.length });
      return { ult_nsu: db.ult, max_nsu: db.max, inserted, duplicates: entries.length - inserted };
    },
    async release(token, outcome) {
      if (db.failRelease) throw new Error("FISCAL_STORE_UNAVAILABLE");
      if (token !== db.token) return false;
      db.token = null;
      db.released.push(outcome);
      // como no banco: soltar a trava registra a hora da última checagem
      db.lastCheckedAt = new Date(START).toISOString();
      if (outcome.blocked_until && (!db.blockedUntil || outcome.blocked_until > db.blockedUntil)) db.blockedUntil = outcome.blocked_until;
      return true;
    },
    async pendingAcknowledgements(issuedSince, retryBefore, limit) {
      db.acknowledgementQueries.push({ issuedSince, retryBefore, limit });
      return db.pendingAcknowledgements.splice(0, limit);
    },
    async saveManifestation(accessKeyValue, patch) { db.manifestations.push({ accessKey: accessKeyValue, ...patch }); },
    async expireAcknowledgements(issuedBefore) { db.expired.push(issuedBefore); },
    async pendingFullFetch(acknowledgedBefore, _retryBefore, limit) {
      db.fullFetchQueries.push(acknowledgedBefore);
      return db.pendingFullFetch.slice(0, limit);
    },
    async saveFullFetch(accessKeyValue) { db.fullFetches.push(accessKeyValue); },
  };
  return { db, store };
}

/** SEFAZ de mentira: responde na ordem do roteiro e registra o que foi pedido. */
function fakeSefaz(script: (DfeDistributionResponse | Error)[], clock?: { time: number; step: number }) {
  const queries: DfeQuery[] = [];
  const timeouts: number[] = [];
  const distribute: DfeSyncOptions["distribute"] = async (query, timeoutMs) => {
    queries.push(query);
    timeouts.push(timeoutMs);
    if (clock) clock.time += clock.step;
    const next = script.shift();
    if (!next) throw new Error("DFE_TEST_SCRIPT_ENDED");
    if (next instanceof Error) throw next;
    return next;
  };
  return { queries, timeouts, distribute };
}

const run = (store: DfeRunStore, distribute: DfeSyncOptions["distribute"], extra: Partial<DfeSyncOptions> = {}) =>
  collectDfeSource({ source: "nfe", companyCnpj: COMPANY, archiveKey: ARCHIVE_KEY, store, distribute, now: () => START, ...extra });
const blockedAt = new Date(START + DFE_MIN_INTERVAL_MS).toISOString();

beforeEach(() => resetDfeMemoryBlocks());

describe("laço da distribuição", () => {
  it("138 em dois lotes e depois 137: grava cada lote na hora, segue pelo NSU devolvido e bloqueia por 65 minutos", async () => {
    const { db, store } = fakeStore();
    const sefaz = fakeSefaz([
      answer("138", 50, 120, [summary(49), summary(50)]),
      answer("138", 100, 120, [summary(99), summary(100)]),
      answer("137", 100, 120),
    ]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries).toEqual([
      { kind: "distNSU", ultNsu: nsu(0) }, { kind: "distNSU", ultNsu: nsu(50) }, { kind: "distNSU", ultNsu: nsu(100) },
    ]);
    expect(db.ingests.map(ingest => ingest.count)).toEqual([2, 2, 0]);
    expect(db.ingests[0].changes).toEqual({ ult_nsu: nsu(50), max_nsu: nsu(120) });
    expect(db.ingests[2].changes).toEqual({ blocked_until: blockedAt });
    expect([...db.documents.keys()]).toEqual([nsu(49), nsu(50), nsu(99), nsu(100)]);
    expect(db.ult).toBe(nsu(100));
    expect(db.blockedUntil).toBe(blockedAt);
    expect(result).toMatchObject({ source: "nfe", status: "ok", statusCode: "137", documents: 4, batches: 2, hasMore: false, blockedUntil: blockedAt,
      message: "4 documentos novos." });
    expect(db.released).toEqual([{ status: "ok", status_code: "137", message: "4 documentos novos.", blocked_until: blockedAt, documents: 4, batches: 2 }]);
    expect(db.token).toBeNull();
  });

  it("fim de fila no próprio 138 (ultNSU = maxNSU): bloqueia no mesmo passo e não consulta de novo", async () => {
    const { db, store } = fakeStore({ ult: 10 });
    const sefaz = fakeSefaz([answer("138", 12, 12, [summary(11), summary(12)])]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries).toHaveLength(1);
    expect(db.ingests[0].changes).toEqual({ ult_nsu: nsu(12), max_nsu: nsu(12), blocked_until: blockedAt });
    expect(result).toMatchObject({ status: "ok", statusCode: "138", documents: 2, blockedUntil: blockedAt });
  });

  it("137 sem nada novo: situação 'vazio', bloqueio gravado e NSU maior da SEFAZ é adotado", async () => {
    const { db, store } = fakeStore({ ult: 10 });
    const result = await run(store, fakeSefaz([answer("137", 15, 15)]).distribute);
    expect(db.ult).toBe(nsu(15));
    expect(db.blockedUntil).toBe(blockedAt);
    expect(result).toMatchObject({ status: "empty", statusCode: "137", documents: 0, message: "Nenhum documento novo." });
  });

  it("656 com NSU da SEFAZ MAIOR: segue do NSU da SEFAZ, registra a lacuna e bloqueia", async () => {
    const { db, store } = fakeStore({ ult: 100 });
    const sefaz = fakeSefaz([answer("656", 180, 0)]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries).toHaveLength(1);
    expect(db.ult).toBe(nsu(180));
    expect(db.gaps).toEqual([{ from: nsu(101), to: nsu(180) }]);
    expect(db.blockedUntil).toBe(blockedAt);
    expect(result).toMatchObject({ status: "partial", statusCode: "656", hasMore: true, blockedUntil: blockedAt });
    expect(result.message).toContain("Outro sistema também consultou a SEFAZ");
    expect(result.message).not.toMatch(/NSU|656/);
  });

  it("656 com NSU MENOR, igual ou zerado: o NSU nunca volta, nada de lacuna, só o bloqueio", async () => {
    for (const fromSefaz of [90, 100, 0]) {
      const { db, store } = fakeStore({ ult: 100 });
      const result = await run(store, fakeSefaz([answer("656", fromSefaz, 0)]).distribute);
      expect(db.ult).toBe(nsu(100));
      expect(db.gaps).toEqual([]);
      expect(db.blockedUntil).toBe(blockedAt);
      expect(result).toMatchObject({ status: "blocked", statusCode: "656", documents: 0, hasMore: false, blockedUntil: blockedAt });
      expect(db.released[0]).toMatchObject({ status: "blocked", status_code: "656", blocked_until: blockedAt });
    }
  });

  it("resposta com NSU menor que o nosso nunca faz o cursor voltar e para em vez de repetir a consulta", async () => {
    const { db, store } = fakeStore({ ult: 100 });
    const sefaz = fakeSefaz([answer("138", 60, 500, [summary(60)]), answer("138", 60, 500, [summary(60)])]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries).toHaveLength(1);
    expect(db.ult).toBe(nsu(100));
    // resposta que não dá para confiar: na dúvida, a fonte espera os 65 minutos antes de consultar de novo
    expect(result).toMatchObject({ status: "failed", statusCode: "DFE_NO_PROGRESS", blockedUntil: blockedAt });
    expect(db.blockedUntil).toBe(blockedAt);
  });

  it("orçamento de tempo: para de consultar depois de 45 s, sem bloqueio, e avisa que há mais", async () => {
    const clock = { time: START, step: 20_000 };
    const { db, store } = fakeStore();
    const script = Array.from({ length: 10 }, (_, index) => answer("138", (index + 1) * 50, 5000, [summary((index + 1) * 50)]));
    const sefaz = fakeSefaz(script, clock);
    const result = await run(store, sefaz.distribute, { now: () => clock.time });
    // chamadas iniciadas em 0 s, 20 s e 40 s; aos 60 s o orçamento acabou
    expect(sefaz.queries).toHaveLength(3);
    expect(sefaz.timeouts).toEqual([20_000, 20_000, 10_000]);
    expect(db.ult).toBe(nsu(150));
    expect(db.blockedUntil).toBeNull();
    expect(result).toMatchObject({ status: "partial", statusCode: "TIME_BUDGET", documents: 3, hasMore: true, blockedUntil: null });
    expect(result.message).toBe("3 documentos novos. Ainda há mais para buscar; a próxima atualização continua de onde parou.");
    expect(db.released[0]).toMatchObject({ status: "partial", status_code: "TIME_BUDGET" });
    expect(db.released[0]).not.toHaveProperty("blocked_until");
  });

  it("recusa orçamento acima de 45 s", async () => {
    const { store } = fakeStore();
    await expect(run(store, fakeSefaz([]).distribute, { budgetMs: 46_000 })).rejects.toThrow("DFE_BUDGET_INVALID");
  });

  it("recusa clara da SEFAZ (outro cStat): situação de falha, sem bloqueio e trava solta", async () => {
    const rejected = fakeStore({ ult: 5 });
    const result = await run(rejected.store, fakeSefaz([answer("593", 0, 0)]).distribute);
    expect(result).toMatchObject({ status: "failed", statusCode: "593", blockedUntil: null,
      message: "Não foi possível buscar as notas agora. Nada foi perdido; tente de novo mais tarde." });
    expect(rejected.db.released[0]).not.toHaveProperty("blocked_until");
    expect(rejected.db.token).toBeNull();
  });

  it("consulta sem resposta clara (tempo esgotado, rede, erro desconhecido): na dúvida bloqueia por 65 minutos, sem texto cru na mensagem", async () => {
    const offline = fakeStore({ ult: 5 });
    const result = await run(offline.store, fakeSefaz([new Error("DFE_TIMEOUT")]).distribute);
    expect(result).toMatchObject({ status: "failed", statusCode: "DFE_TIMEOUT", blockedUntil: blockedAt,
      message: "Não foi possível buscar as notas agora. Nada foi perdido. Por segurança, a próxima consulta só é liberada depois das 11:05." });
    expect(offline.db.released[0]).toMatchObject({ status: "failed", status_code: "DFE_TIMEOUT", blocked_until: blockedAt });
    expect(offline.db.blockedUntil).toBe(blockedAt);
    expect(offline.db.token).toBeNull();
    expect(offline.db.ult).toBe(nsu(5));
    // a tentativa seguinte (botão ou agendador) não chega à SEFAZ
    const again = fakeSefaz([answer("137")]);
    expect(await run(offline.store, again.distribute)).toMatchObject({ status: "blocked", statusCode: "WAITING", blockedUntil: blockedAt });
    expect(again.queries).toHaveLength(0);

    const leaking = fakeStore({ ult: 5 });
    const hidden = await run(leaking.store, fakeSefaz([new Error("certificado /secreto/arquivo.pfx recusado")]).distribute);
    expect(hidden).toMatchObject({ status: "failed", statusCode: "DFE_COLLECTION_FAILED", blockedUntil: blockedAt });
    expect(JSON.stringify([hidden, leaking.db.released])).not.toContain("secreto");
  });

  it("falha em que nada saiu para a SEFAZ (certificado do servidor não reconhecido): sem bloqueio, dá para corrigir e tentar de novo", async () => {
    for (const code of ["DFE_TLS_UNTRUSTED", "DFE_EXTRA_CA_INVALID", "DFE_MESSAGE_INVALID"]) {
      const { db, store } = fakeStore({ ult: 5 });
      const result = await run(store, fakeSefaz([new Error(code)]).distribute);
      expect(result).toMatchObject({ status: "failed", statusCode: code, blockedUntil: null });
      expect(db.blockedUntil).toBeNull();
      const retry = fakeSefaz([answer("137", 5, 5)]);
      expect(await run(store, retry.distribute)).toMatchObject({ status: "empty" });
      expect(retry.queries).toHaveLength(1);
    }
  });
});

describe("falha fechada: o bloqueio de 65 minutos não se perde quando a gravação falha", () => {
  const cases: [string, DfeDistributionResponse][] = [
    ["137 (nada novo)", answer("137", 100, 100)],
    ["fim de fila no 138", answer("138", 112, 112, [summary(111), summary(112)])],
    ["656 (consultas demais)", answer("656", 0, 0)],
    ["656 com NSU maior (lacuna)", answer("656", 180, 0)],
  ];

  it.each(cases)("%s com o banco recusando o lote: termina em erro, para na memória e o prazo é gravado ao soltar a trava", async (_name, response) => {
    const { db, store } = fakeStore({ ult: 100 });
    db.failIngest = true;
    const sefaz = fakeSefaz([response]);
    const result = await run(store, sefaz.distribute);
    expect(result).toMatchObject({ status: "failed", statusCode: "FISCAL_STORE_FAILED", blockedUntil: blockedAt,
      message: "Não foi possível gravar os documentos agora. Nada foi perdido. Por segurança, a próxima consulta só é liberada depois das 11:05." });
    expect(db.ingests).toHaveLength(0);
    expect(db.released).toEqual([expect.objectContaining({ status: "failed", status_code: "FISCAL_STORE_FAILED", blocked_until: blockedAt })]);
    expect(db.blockedUntil).toBe(blockedAt);
    // "Atualizar agora" ou o agendador logo em seguida, neste processo: a guarda em memória responde antes de
    // pedir a trava (mesmo com a segunda gravação tendo dado certo) e a SEFAZ não é consultada
    db.failIngest = false;
    const acquire = vi.spyOn(store, "acquire");
    const again = fakeSefaz([answer("137")]);
    expect(await run(store, again.distribute)).toMatchObject({ status: "blocked", statusCode: "WAITING", blockedUntil: blockedAt });
    expect(acquire).not.toHaveBeenCalled();
    // em outro processo (sem a memória), quem responde bloqueado é o banco
    resetDfeMemoryBlocks();
    expect(await run(store, again.distribute)).toMatchObject({ status: "blocked", statusCode: "WAITING", blockedUntil: blockedAt });
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(again.queries).toHaveLength(0);
    expect(sefaz.queries).toHaveLength(1);
  });

  it("nem o lote nem a trava gravam: a fonte fica parada na memória do processo até o prazo, sem pedir a trava", async () => {
    const { db, store } = fakeStore({ ult: 100 });
    db.failIngest = true;
    db.failRelease = true;
    const result = await run(store, fakeSefaz([answer("137", 100, 100)]).distribute);
    expect(result).toMatchObject({ status: "failed", statusCode: "FISCAL_STORE_FAILED", blockedUntil: blockedAt });
    expect(db.blockedUntil).toBeNull();

    // banco de volta e sem nenhum bloqueio gravado: mesmo assim este processo não consulta
    const fresh = fakeStore({ ult: 100 });
    const acquire = vi.spyOn(fresh.store, "acquire");
    const again = fakeSefaz([answer("137", 100, 100)]);
    expect(await run(fresh.store, again.distribute)).toMatchObject({ status: "blocked", statusCode: "WAITING", blockedUntil: blockedAt,
      message: "Consulta feita há pouco. A próxima só é liberada depois das 11:05." });
    expect(await run(fresh.store, again.distribute, { now: () => START + DFE_MIN_INTERVAL_MS - 1 })).toMatchObject({ status: "blocked" });
    expect(acquire).not.toHaveBeenCalled();
    expect(again.queries).toHaveLength(0);
    // a guarda é por fonte: o CT-e segue normalmente
    const cte = fakeStore();
    const cteSefaz = fakeSefaz([parseDistributionResponse(distributionSoap("cte", { status: "137" }))]);
    expect(await run(cte.store, cteSefaz.distribute, { source: "cte" })).toMatchObject({ source: "cte", status: "empty" });
    // vencido o prazo, volta a consultar
    const later = START + DFE_MIN_INTERVAL_MS + 1;
    expect(await run(fresh.store, again.distribute, { now: () => later })).toMatchObject({ status: "empty", statusCode: "137" });
    expect(again.queries).toHaveLength(1);
  });

  it("bloqueio gravado no lote mas a trava não solta: nada de guarda em memória, o banco já tem o prazo", async () => {
    const { db, store } = fakeStore({ ult: 100 });
    db.failRelease = true;
    const result = await run(store, fakeSefaz([answer("137", 100, 100)]).distribute);
    expect(result).toMatchObject({ status: "empty", statusCode: "RELEASE_FAILED", blockedUntil: blockedAt });
    expect(db.blockedUntil).toBe(blockedAt);
    // outra instância (outro banco de mentira, sem bloqueio) não é afetada por memória nenhuma
    const other = fakeStore({ ult: 100 });
    const sefaz = fakeSefaz([answer("137", 100, 100)]);
    await run(other.store, sefaz.distribute);
    expect(sefaz.queries).toHaveLength(1);
  });

  it("consulta sem resposta e trava que não solta: também fica parada na memória", async () => {
    const { db, store } = fakeStore({ ult: 100 });
    db.failRelease = true;
    expect(await run(store, fakeSefaz([new Error("DFE_NETWORK")]).distribute)).toMatchObject({ status: "failed", statusCode: "DFE_NETWORK", blockedUntil: blockedAt });
    const again = fakeSefaz([answer("137")]);
    expect(await run(fakeStore({ ult: 100 }).store, again.distribute)).toMatchObject({ status: "blocked" });
    expect(again.queries).toHaveLength(0);
  });

  it("lote do meio da fila que o banco recusa: erro sem bloqueio (a SEFAZ avisou que ainda há mais)", async () => {
    const { db, store } = fakeStore({ ult: 100 });
    db.failIngest = true;
    const result = await run(store, fakeSefaz([answer("138", 150, 500, [summary(150)])]).distribute);
    expect(result).toMatchObject({ status: "failed", statusCode: "FISCAL_STORE_FAILED", blockedUntil: null,
      message: "Não foi possível gravar os documentos agora. Nada foi perdido; tente de novo em alguns minutos." });
    expect(db.released[0]).not.toHaveProperty("blocked_until");
    expect(db.blockedUntil).toBeNull();
  });
});

describe("trava e bloqueio", () => {
  it("fonte em execução ou bloqueada: nenhuma consulta à SEFAZ", async () => {
    const running = fakeStore();
    running.db.token = "outra-execucao";
    const sefaz = fakeSefaz([answer("137")]);
    expect(await run(running.store, sefaz.distribute)).toMatchObject({ status: "running", statusCode: "RUNNING", message: "Já existe uma atualização em andamento. Aguarde alguns minutos." });
    const blocked = fakeStore({ blockedUntil: "2026-11-29T13:40:00Z" });
    expect(await run(blocked.store, sefaz.distribute)).toMatchObject({ status: "blocked", statusCode: "WAITING", blockedUntil: "2026-11-29T13:40:00Z",
      message: "Consulta feita há pouco. A próxima só é liberada depois das 10:40." });
    expect(sefaz.queries).toHaveLength(0);
    expect(running.db.released).toHaveLength(0);
  });

  it("duas execuções ao mesmo tempo: só uma consulta a SEFAZ", async () => {
    const { db, store } = fakeStore();
    const sefaz = fakeSefaz([answer("137", 0, 0)]);
    const results = await Promise.all([run(store, sefaz.distribute), run(store, sefaz.distribute)]);
    expect(results.map(result => result.status).sort()).toEqual(["empty", "running"]);
    expect(sefaz.queries).toHaveLength(1);
    expect(db.runs).toBe(1);
  });

  it("trava indisponível (banco fora do ar) não consulta a SEFAZ", async () => {
    const { store } = fakeStore();
    const sefaz = fakeSefaz([answer("137")]);
    const result = await run({ ...store, acquire: async () => { throw new Error("FISCAL_STORE_UNAVAILABLE"); } }, sefaz.distribute);
    expect(result).toMatchObject({ status: "failed", statusCode: "FISCAL_STORE_UNAVAILABLE" });
    expect(sefaz.queries).toHaveLength(0);
  });

  it("trava perdida no meio: para na hora, não manifesta nada e não solta a trava de outra execução", async () => {
    const { db, store } = fakeStore({ pendingAcknowledgements: [{ accessKey: accessKey("55", 1), attempts: 0 }] });
    db.loseLock = true;
    const acknowledge = vi.fn();
    const sefaz = fakeSefaz([answer("138", 50, 120, [summary(50)]), answer("137")]);
    const result = await run(store, sefaz.distribute, { acknowledge });
    expect(result).toMatchObject({ status: "failed", statusCode: "FISCAL_DFE_LOCK_LOST" });
    expect(sefaz.queries).toHaveLength(1);
    expect(acknowledge).not.toHaveBeenCalled();
    expect(db.documents.size).toBe(0);
  });
});

describe("lacunas", () => {
  it("busca um NSU por consulta antes da distribuição e grava o que sobrou da lacuna", async () => {
    const { db, store } = fakeStore({ ult: 200, gaps: [{ from: nsu(101), to: nsu(103) }] });
    const sefaz = fakeSefaz([
      answer("138", 0, 0, [summary(101)]), answer("137"), answer("138", 0, 0, [summary(103)]),
      answer("137", 200, 200),
    ]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries).toEqual([
      { kind: "consNSU", nsu: nsu(101) }, { kind: "consNSU", nsu: nsu(102) }, { kind: "consNSU", nsu: nsu(103) },
      { kind: "distNSU", ultNsu: nsu(200) },
    ]);
    expect(db.gaps).toEqual([]);
    expect([...db.documents.keys()]).toEqual([nsu(101), nsu(103)]);
    expect(db.ult).toBe(nsu(200));
    expect(result).toMatchObject({ status: "ok", documents: 2, hasMore: false });
  });

  it("656 na lacuna: bloqueia, guarda o que falta e não chama a distribuição", async () => {
    const { db, store } = fakeStore({ ult: 200, gaps: [{ from: nsu(101), to: nsu(103) }] });
    const sefaz = fakeSefaz([answer("137"), answer("656", 200, 0)]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries.map(query => query.kind)).toEqual(["consNSU", "consNSU"]);
    expect(db.gaps).toEqual([{ from: nsu(102), to: nsu(103) }]);
    expect(db.blockedUntil).toBe(blockedAt);
    expect(result).toMatchObject({ status: "blocked", statusCode: "656", hasMore: true });
  });

  it("no máximo 15 consultas individuais por execução e só até metade do tempo", async () => {
    const many = fakeStore({ ult: 500, gaps: [{ from: nsu(1), to: nsu(400) }] });
    const sefaz = fakeSefaz([...Array.from({ length: 15 }, () => answer("137")), answer("137", 500, 500)]);
    await run(many.store, sefaz.distribute);
    expect(sefaz.queries.filter(query => query.kind === "consNSU")).toHaveLength(15);
    expect(many.db.gaps).toEqual([{ from: nsu(16), to: nsu(400) }]);

    const clock = { time: START, step: 12_000 };
    const slow = fakeStore({ ult: 500, gaps: [{ from: nsu(1), to: nsu(400) }] });
    const slowSefaz = fakeSefaz([answer("137"), answer("137"), answer("137", 500, 500)], clock);
    await run(slow.store, slowSefaz.distribute, { now: () => clock.time });
    // 0 s e 12 s; aos 24 s passou da metade dos 45 s
    expect(slowSefaz.queries.map(query => query.kind)).toEqual(["consNSU", "consNSU", "distNSU"]);
    expect(slow.db.gaps).toEqual([{ from: nsu(3), to: nsu(400) }]);
  });

  it("resposta instável na lacuna não avança: a mesma posição é tentada de novo depois", async () => {
    const { db, store } = fakeStore({ ult: 200, gaps: [{ from: nsu(101), to: nsu(103) }] });
    await run(store, fakeSefaz([answer("999"), answer("137", 200, 200)]).distribute);
    expect(db.gaps).toEqual([{ from: nsu(101), to: nsu(103) }]);
  });

  it("o teto de consultas individuais é por hora: duas execuções seguidas não somam mais de 15", async () => {
    const { db, store } = fakeStore({ ult: 500, gaps: [{ from: nsu(1), to: nsu(400) }] });
    // execução A: 15 consultas individuais e, depois, a distribuição recusada (sem bloqueio)
    const first = fakeSefaz([...Array.from({ length: 15 }, () => answer("137")), answer("593")]);
    expect(await run(store, first.distribute)).toMatchObject({ status: "failed", statusCode: "593", blockedUntil: null });
    expect(first.queries.filter(query => query.kind === "consNSU")).toHaveLength(15);
    expect(db.gaps).toEqual([{ from: nsu(16), to: nsu(400) }]);
    // execução B logo em seguida ("Atualizar agora"): vai direto para a distribuição, sem consulta individual
    const second = fakeSefaz([answer("138", 550, 900, [summary(550)]), answer("593")]);
    const result = await run(store, second.distribute);
    expect(second.queries.map(query => query.kind)).toEqual(["distNSU", "distNSU"]);
    expect(db.gaps).toEqual([{ from: nsu(16), to: nsu(400) }]);
    expect(result.documents).toBe(1);
    expect(DFE_INDIVIDUAL_QUERIES_WINDOW_MS).toBe(60 * 60_000);
  });

  it("consultas individuais só quando a última execução terminou há pelo menos uma hora (data ilegível = não consulta)", async () => {
    const ago = (minutes: number) => new Date(START - minutes * 60_000).toISOString();
    for (const [lastCheckedAt, expected] of [[ago(59), 0], [ago(60), 1], [ago(600), 1], ["ontem", 0]] as const) {
      const { store } = fakeStore({ ult: 200, gaps: [{ from: nsu(101), to: nsu(101) }], lastCheckedAt });
      const sefaz = fakeSefaz([answer("137"), answer("137", 200, 200)]);
      const result = await run(store, sefaz.distribute);
      expect(sefaz.queries.filter(query => query.kind === "consNSU")).toHaveLength(expected);
      // lacuna que ficou para depois continua avisada
      expect(result.hasMore).toBe(expected === 0);
    }
  });
});

describe("ciência da operação e busca por chave", () => {
  const KEY_A = accessKey("55", 701);
  const KEY_B = accessKey("55", 702);
  const acknowledged = (codes: Record<string, string>, lotStatusCode = "128"): DfeAcknowledgementResult => ({
    lotStatusCode, events: Object.entries(codes).map(([key, statusCode]) => ({ accessKey: key, statusCode, protocol: null, registeredAt: null })),
  });

  it("sem a chave de ambiente (sem 'acknowledge') nada é manifestado nem consultado por chave", async () => {
    const { db, store } = fakeStore({ lastCheckedAt: "2026-11-28T10:00:00Z", pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }],
      pendingFullFetch: [{ accessKey: KEY_B, attempts: 0 }] });
    const sefaz = fakeSefaz([answer("137")]);
    const result = await run(store, sefaz.distribute);
    expect(sefaz.queries.map(query => query.kind)).toEqual(["distNSU"]);
    expect(db.acknowledgementQueries).toHaveLength(0);
    expect(db.fullFetchQueries).toHaveLength(0);
    expect(db.manifestations).toHaveLength(0);
    expect(result.acknowledged).toBe(0);
  });

  it("CT-e nunca manifesta, mesmo recebendo 'acknowledge'", async () => {
    const { db, store } = fakeStore({ pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }] });
    const acknowledge = vi.fn();
    await run(store, fakeSefaz([answer("137")]).distribute, { source: "cte", acknowledge });
    expect(acknowledge).not.toHaveBeenCalled();
    expect(db.acknowledgementQueries).toHaveLength(0);
  });

  it("com a chave ligada: só notas dos últimos 10 dias, e o resultado de cada uma fica gravado", async () => {
    const { db, store } = fakeStore({ pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }, { accessKey: KEY_B, attempts: 2 }] });
    const requested: string[][] = [];
    const acknowledge = vi.fn(async (accessKeys: string[]) => {
      requested.push(accessKeys);
      return acknowledged({ [KEY_A]: "135", [KEY_B]: "596" });
    });
    const result = await run(store, fakeSefaz([answer("137")]).distribute, { acknowledge });
    expect(db.acknowledgementQueries[0]).toEqual({ issuedSince: new Date(START - DFE_ACKNOWLEDGEMENT_WINDOW_MS).toISOString(),
      retryBefore: new Date(START - 6 * 3600_000).toISOString(), limit: 20 });
    expect(DFE_ACKNOWLEDGEMENT_WINDOW_MS).toBe(10 * 24 * 3600_000);
    expect(db.expired).toEqual([new Date(START - DFE_ACKNOWLEDGEMENT_WINDOW_MS).toISOString()]);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(requested).toEqual([[KEY_A, KEY_B]]);
    expect(db.manifestations).toEqual([
      { accessKey: KEY_A, state: "acknowledged", code: "135", at: new Date(START).toISOString(), attempts: 1 },
      { accessKey: KEY_B, state: "expired", code: "596", at: new Date(START).toISOString(), attempts: 3 },
    ]);
    expect(result).toMatchObject({ status: "empty", acknowledged: 1 });
  });

  it("lote recusado ou evento recusado conta como tentativa; duplicidade (573) vale como registrada", async () => {
    const refused = fakeStore({ pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }] });
    await run(refused.store, fakeSefaz([answer("137")]).distribute, { acknowledge: async () => acknowledged({}, "215") });
    expect(refused.db.manifestations).toEqual([{ accessKey: KEY_A, state: "failed", code: "215", at: new Date(START).toISOString(), attempts: 1 }]);
    const mixed = fakeStore({ pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }, { accessKey: KEY_B, attempts: 0 }] });
    const result = await run(mixed.store, fakeSefaz([answer("137")]).distribute, { acknowledge: async () => acknowledged({ [KEY_A]: "573", [KEY_B]: "650" }) });
    expect(mixed.db.manifestations.map(item => [item.state, item.code])).toEqual([["acknowledged", "573"], ["failed", "650"]]);
    expect(result.acknowledged).toBe(1);
  });

  it("a ciência é outro serviço: roda mesmo com a leitura bloqueada (656), e falha nela não muda o resultado da leitura", async () => {
    const blocked = fakeStore({ ult: 100, pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }] });
    const result = await run(blocked.store, fakeSefaz([answer("656", 0, 0)]).distribute, { acknowledge: async () => acknowledged({ [KEY_A]: "135" }) });
    expect(result).toMatchObject({ status: "blocked", statusCode: "656", acknowledged: 1 });
    const failing = fakeStore({ pendingAcknowledgements: [{ accessKey: KEY_A, attempts: 0 }] });
    const kept = await run(failing.store, fakeSefaz([answer("137")]).distribute, { acknowledge: async () => { throw new Error("DFE_TIMEOUT"); } });
    expect(kept).toMatchObject({ status: "empty", statusCode: "137", acknowledged: 0 });
    expect(failing.db.manifestations).toHaveLength(0);
  });

  it("busca por chave só depois da ciência e de uma leitura sem a nota completa; a completa entra sem mexer no cursor", async () => {
    const { db, store } = fakeStore({ ult: 300, lastCheckedAt: "2026-11-29T10:00:00Z", pendingFullFetch: [{ accessKey: KEY_A, attempts: 1 }] });
    const full: FixtureDocument = { nsu: 320, schema: "procNFe_v4.00.xsd", xml: procNFe(KEY_A) };
    const sefaz = fakeSefaz([answer("138", 0, 0, [full]), answer("137", 300, 300)]);
    const result = await run(store, sefaz.distribute, { acknowledge: async () => acknowledged({}) });
    expect(sefaz.queries).toEqual([{ kind: "consChNFe", accessKey: KEY_A }, { kind: "distNSU", ultNsu: nsu(300) }]);
    // só notas com ciência registrada pelo menos uma hora antes da última leitura concluída
    expect(db.fullFetchQueries).toEqual(["2026-11-29T09:00:00.000Z"]);
    expect(db.fullFetches).toEqual([KEY_A]);
    expect(db.documents.get(nsu(320))).toMatchObject({ kind: "full", access_key: KEY_A });
    expect(db.ult).toBe(nsu(300));
    expect(result).toMatchObject({ status: "ok", documents: 1, completed: 1 });
  });

  it("primeira leitura (sem leitura anterior) não busca por chave; 656 na busca por chave bloqueia e pula a distribuição", async () => {
    const first = fakeStore({ pendingFullFetch: [{ accessKey: KEY_A, attempts: 0 }] });
    const firstSefaz = fakeSefaz([answer("137")]);
    await run(first.store, firstSefaz.distribute, { acknowledge: async () => acknowledged({}) });
    expect(firstSefaz.queries.map(query => query.kind)).toEqual(["distNSU"]);

    const overuse = fakeStore({ ult: 300, lastCheckedAt: "2026-11-29T10:00:00Z", pendingFullFetch: [{ accessKey: KEY_A, attempts: 0 }, { accessKey: KEY_B, attempts: 0 }] });
    const sefaz = fakeSefaz([answer("656", 300, 0)]);
    const result = await run(overuse.store, sefaz.distribute, { acknowledge: async () => acknowledged({}) });
    expect(sefaz.queries).toEqual([{ kind: "consChNFe", accessKey: KEY_A }]);
    expect(overuse.db.blockedUntil).toBe(blockedAt);
    expect(result).toMatchObject({ status: "blocked", statusCode: "656" });
  });

  it("a busca por chave entra no mesmo teto por hora das consultas individuais", async () => {
    const { db, store } = fakeStore({ ult: 300, lastCheckedAt: new Date(START - 30 * 60_000).toISOString(), pendingFullFetch: [{ accessKey: KEY_A, attempts: 1 }] });
    const sefaz = fakeSefaz([answer("137", 300, 300)]);
    await run(store, sefaz.distribute, { acknowledge: async () => acknowledged({}) });
    expect(sefaz.queries.map(query => query.kind)).toEqual(["distNSU"]);
    expect(db.fullFetchQueries).toHaveLength(0);
    expect(db.fullFetches).toHaveLength(0);
  });
});

describe("mensagens para a tela", () => {
  it("são frases simples, sem jargão", () => {
    const messages = [
      dfeRunMessage("ok", null, 1, null), dfeRunMessage("empty", null, 0, null), dfeRunMessage("partial", "time", 0, null),
      dfeRunMessage("partial", "gap", 2, null), dfeRunMessage("blocked", "wait", 0, null), dfeRunMessage("failed", "store", 0, null),
      dfeRunMessage("failed", "network", 0, null), dfeRunMessage("running", null, 0, null), dfeRunMessage("disabled", null, 0, null),
      dfeRunMessage("failed", "network", 2, blockedAt), dfeRunMessage("failed", "store", 0, blockedAt), dfeRunMessage("blocked", "wait", 0, blockedAt),
    ];
    expect(messages[9]).toBe("2 documentos novos. Não foi possível buscar as notas agora. Nada foi perdido. Por segurança, a próxima consulta só é liberada depois das 11:05.");
    expect(messages[0]).toBe("1 documento novo.");
    for (const message of messages) {
      expect(message).not.toMatch(/NSU|cStat|mTLS|SOAP|DFe|lote|\d{3}\b/);
      expect(message.length).toBeLessThanOrEqual(300);
    }
  });
});
