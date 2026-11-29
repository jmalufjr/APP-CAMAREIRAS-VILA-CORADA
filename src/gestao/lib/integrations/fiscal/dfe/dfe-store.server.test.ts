import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { createCollectionLock, createDfeRunStore, openDfeDatabase, type DfeDatabase } from "./dfe-store.server";
import { accessKey, nsu } from "./dfe.test-fixture";

type Call = { method: string; args: unknown[] };
/** Cliente de mentira: registra a cadeia de filtros e devolve a resposta combinada. */
function fakeDatabase(answers: { rpc?: Record<string, { data?: unknown; error?: { message: string } | null }>; rows?: unknown[]; error?: { message: string } | null } = {}) {
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const queries: { table: string; calls: Call[] }[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return { data: null, error: null, ...answers.rpc?.[name] };
    },
    from: (table: string) => {
      const calls: Call[] = [];
      queries.push({ table, calls });
      const builder: Record<string, unknown> = {
        then: (resolve: (value: unknown) => void) => resolve({ data: answers.rows ?? [], error: answers.error ?? null }),
      };
      for (const method of ["select", "update", "eq", "in", "lt", "gte", "or", "order", "limit"]) {
        builder[method] = (...args: unknown[]) => { calls.push({ method, args }); return builder; };
      }
      return builder;
    },
  };
  return { db: { client, propertyId: "property-id" } as unknown as DfeDatabase, rpcCalls, queries };
}
const filters = (calls: Call[]) => calls.filter(call => call.method === "eq").map(call => call.args);

describe("banco da coleta", () => {
  it("sem endereço ou chave do banco falha fechado", async () => {
    await expect(openDfeDatabase({})).rejects.toThrow("FISCAL_STORE_UNCONFIGURED");
  });

  it("pede e solta a trava pelas funções do banco, com o nome de quem pediu", async () => {
    const acquired = { acquired: true, token: "run", ult_nsu: nsu(1), max_nsu: nsu(1), gaps: [], blocked_until: null, last_checked_at: null };
    const { db, rpcCalls } = fakeDatabase({ rpc: { acquire_fiscal_dfe_run: { data: acquired }, release_fiscal_dfe_run: { data: true } } });
    const lock = createCollectionLock(db, "nfse", "manual", "  joao:admin  ");
    expect(await lock.acquire()).toEqual(acquired);
    expect(await lock.release("run", { status: "ok", status_code: null, message: "x".repeat(400), documents: 2, batches: 1 })).toBe(true);
    expect(rpcCalls[0]).toEqual({ name: "acquire_fiscal_dfe_run", args: { target_property: "property-id", target_source: "nfse", trigger_name: "manual", actor_name: "joao:admin" } });
    expect(rpcCalls[1]).toEqual({ name: "release_fiscal_dfe_run", args: { target_property: "property-id", target_source: "nfse", run_token: "run",
      outcome: { status: "ok", message: "x".repeat(300), documents: 2, batches: 1 } } });
  });

  it("erro do banco vira só um código: o conhecido é repassado, o resto não", async () => {
    const known = fakeDatabase({ rpc: { ingest_fiscal_dfe_batch: { error: { message: "FISCAL_DFE_LOCK_LOST" } } } });
    await expect(createDfeRunStore(known.db, "nfe", "cron", "cron").ingest("run", nsu(0), {}, [])).rejects.toThrow("FISCAL_DFE_LOCK_LOST");
    const raw = fakeDatabase({ rpc: { ingest_fiscal_dfe_batch: { error: { message: "relation gestao.fiscal_dfe_cursors does not exist" } } } });
    await expect(createDfeRunStore(raw.db, "nfe", "cron", "cron").ingest("run", nsu(0), {}, [])).rejects.toThrow(/^FISCAL_STORE_FAILED$/);
    const unavailable = fakeDatabase({ rpc: { acquire_fiscal_dfe_run: { error: { message: "permission denied" } } } });
    await expect(createCollectionLock(unavailable.db, "cte", "cron", "cron").acquire()).rejects.toThrow(/^FISCAL_STORE_UNAVAILABLE$/);
  });

  it("grava o lote com cursor esperado e devolve o cursor do banco", async () => {
    const { db, rpcCalls } = fakeDatabase({ rpc: { ingest_fiscal_dfe_batch: { data: { ult_nsu: nsu(50), max_nsu: nsu(120), inserted: 2, duplicates: 1 } } } });
    const saved = await createDfeRunStore(db, "cte", "cron", "cron").ingest("run", nsu(10), { ult_nsu: nsu(50), max_nsu: nsu(120) }, []);
    expect(saved).toEqual({ ult_nsu: nsu(50), max_nsu: nsu(120), inserted: 2, duplicates: 1 });
    expect(rpcCalls[0].args).toEqual({ target_property: "property-id", target_source: "cte", run_token: "run", expected_ult_nsu: nsu(10),
      cursor_changes: { ult_nsu: nsu(50), max_nsu: nsu(120) }, payload: [] });
  });

  it("pendentes de ciência: só resumo válido da pousada, sem repetir a mesma nota", async () => {
    const key = accessKey("55", 5);
    const { db, queries } = fakeDatabase({ rows: [
      { access_key: key, manifestation_attempts: 2 }, { access_key: key, manifestation_attempts: 2 }, { access_key: "x", manifestation_attempts: 0 },
      { access_key: accessKey("55", 6), manifestation_attempts: null },
    ] });
    const pending = await createDfeRunStore(db, "nfe", "cron", "cron").pendingAcknowledgements("2026-11-19T13:00:00.000Z", "2026-11-29T07:00:00.000Z", 20);
    expect(pending).toEqual([{ accessKey: key, attempts: 2 }, { accessKey: accessKey("55", 6), attempts: 0 }]);
    expect(queries[0].table).toBe("fiscal_dfe_documents");
    expect(filters(queries[0].calls)).toEqual([["property_id", "property-id"], ["source", "nfe"], ["kind", "summary"], ["is_current", true], ["situation", "authorized"]]);
    expect(queries[0].calls).toContainEqual({ method: "in", args: ["manifestation_state", ["none", "failed"]] });
    expect(queries[0].calls).toContainEqual({ method: "gte", args: ["issued_at", "2026-11-19T13:00:00.000Z"] });
    expect(queries[0].calls).toContainEqual({ method: "or", args: ["manifestation_at.is.null,manifestation_at.lt.\"2026-11-29T07:00:00.000Z\""] });
  });

  it("manifestação e tentativa de busca só mexem nas colunas liberadas, presas à pousada, à fonte e à chave", async () => {
    const key = accessKey("55", 7);
    const { db, queries } = fakeDatabase();
    const store = createDfeRunStore(db, "nfe", "cron", "cron");
    await store.saveManifestation(key, { state: "acknowledged", code: "135", at: "2026-11-29T13:00:00.000Z", attempts: 1 });
    await store.saveFullFetch(key, 3, "2026-11-29T13:00:00.000Z");
    await store.expireAcknowledgements("2026-11-19T13:00:00.000Z", "2026-11-29T13:00:00.000Z");
    expect(queries[0].calls[0]).toEqual({ method: "update", args: [{ manifestation_state: "acknowledged", manifestation_code: "135",
      manifestation_at: "2026-11-29T13:00:00.000Z", manifestation_attempts: 1 }] });
    expect(filters(queries[0].calls)).toEqual([["property_id", "property-id"], ["source", "nfe"], ["access_key", key]]);
    expect(queries[1].calls[0]).toEqual({ method: "update", args: [{ full_fetch_attempts: 3, full_fetch_at: "2026-11-29T13:00:00.000Z" }] });
    expect(filters(queries[1].calls)).toEqual([["property_id", "property-id"], ["source", "nfe"], ["access_key", key]]);
    expect(queries[2].calls[0]).toEqual({ method: "update", args: [{ manifestation_state: "expired", manifestation_at: "2026-11-29T13:00:00.000Z" }] });
    const allowed = new Set(["manifestation_state", "manifestation_code", "manifestation_at", "manifestation_attempts", "full_fetch_attempts", "full_fetch_at"]);
    for (const query of queries) for (const column of Object.keys(query.calls[0].args[0] as object)) expect(allowed.has(column)).toBe(true);
    const failing = fakeDatabase({ error: { message: "permission denied for column x" } });
    await expect(createDfeRunStore(failing.db, "nfe", "cron", "cron").saveFullFetch(key, 1, "2026-11-29T13:00:00.000Z")).rejects.toThrow(/^FISCAL_STORE_FAILED$/);
  });

  it("busca por chave: só notas ainda em resumo, com ciência registrada antes do corte", async () => {
    const { db, queries } = fakeDatabase({ rows: [{ access_key: accessKey("55", 8), full_fetch_attempts: 1 }] });
    const pending = await createDfeRunStore(db, "nfe", "cron", "cron").pendingFullFetch("2026-11-29T09:00:00.000Z", "2026-11-29T07:00:00.000Z", 10);
    expect(pending).toEqual([{ accessKey: accessKey("55", 8), attempts: 1 }]);
    expect(filters(queries[0].calls)).toContainEqual(["manifestation_state", "acknowledged"]);
    expect(queries[0].calls).toContainEqual({ method: "lt", args: ["manifestation_at", "2026-11-29T09:00:00.000Z"] });
  });
});
