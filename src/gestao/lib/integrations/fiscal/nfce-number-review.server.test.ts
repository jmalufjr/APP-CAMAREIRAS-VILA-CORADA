import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  numbering: null as Row | null,
  documents: [] as Row[],
  failing: false,
  rpc: [] as { name: string; args: Row }[],
  rpcError: null as string | null,
}));

// Banco em memória só com o que a revisão de número lê: o contador da série e as notas da série.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({
  from: (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let head = false;
    const run = () => {
      if (state.failing) return { data: null, error: { message: "synthetic failure" }, count: null };
      if (table === "properties") return { data: [{ id: "property-synthetic", name: "Vila Corada" }], error: null, count: 1 };
      const source = table === "nfce_numbering" ? (state.numbering ? [state.numbering] : []) : table === "nfce_documents" ? state.documents : [];
      const rows = source.filter(row => filters.every(filter => filter(row)));
      return { data: head ? null : structuredClone(rows), error: null, count: rows.length };
    };
    const query = {
      select: (_columns?: string, options?: { head?: boolean }) => { head = options?.head === true; return query; },
      eq: (column: string, value: unknown) => { if (table !== "properties") filters.push(row => String(row[column]) === String(value)); return query; },
      is: (column: string, value: unknown) => { filters.push(row => (row[column] ?? null) === value); return query; },
      order: () => query, limit: () => query,
      maybeSingle: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
      single: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
      then: (resolve: (value: ReturnType<typeof run>) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  },
  rpc: async (name: string, args: Row) => { state.rpc.push({ name, args }); return state.rpcError ? { data: null, error: { message: state.rpcError } } : { data: 6, error: null }; },
}) }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-charge.server", () => ({ listImportedConsumptionCharges: vi.fn() }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-raw-lines.server", () => ({ readConsumptionBillVersion: vi.fn(), readRawConsumptionBill: vi.fn() }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-review.server", () => ({ listConsumptionExclusions: vi.fn(), listConsumptionReviews: vi.fn() }));
vi.mock("@/gestao/lib/reservations/reservation-map-response-cache.server", () => ({ clearReservationMapResponseCache: vi.fn() }));
vi.mock("./nfce-core.server", () => ({ loadNfceCore: vi.fn() }));
vi.mock("./invoice.server", () => ({ listInvoices: vi.fn() }));
vi.mock("./notes-read.server", () => ({ getNfceDocumentPayload: vi.fn(), listNfceDocuments: vi.fn(), listProductMap: vi.fn(),
  nfceReadEnvironment: () => process.env.FISCAL_NFCE_ENVIRONMENT === "homologation" ? "homologation" : "production" }));

import { NfceError } from "./nfce-errors";
import { getNfceNumberReview, reviewNfceNumber } from "./nfce-issuance.server";

let sequence = 0;
/** Uma tentativa recusada do número pedido; por padrão transmitida e com o número já liberado. */
const rejected = (number: number, extra: Row = {}): Row => ({ property_id: "property-synthetic", environment: "production", series: 1, number, status: "rejected",
  number_released_at: "2026-12-02T10:00:00Z", transmission_started_at: "2026-12-02T09:59:00Z", rejection_code: "464",
  rejection_message: "Rejeição sintética de conteúdo", updated_at: `2026-12-02T10:00:${String(++sequence).padStart(2, "0")}Z`, ...extra });

beforeEach(() => {
  sequence = 0;
  state.numbering = { property_id: "property-synthetic", environment: "production", series: 1, retired_numbers: [], retry_grants: {} };
  state.documents = []; state.failing = false; state.rpc = []; state.rpcError = null;
  for (const [key, value] of Object.entries({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "synthetic",
    FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "production", FISCAL_NFCE_SERIES: "" })) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());

describe("número de nota de consumo recusado 3 vezes: a série para e uma pessoa decide", () => {
  it("aponta o número, quantas recusas contam e os motivos, da mais recente para a mais antiga", async () => {
    state.documents = [rejected(1), rejected(1, { rejection_code: "225", rejection_message: "Outra rejeição sintética" }), rejected(1)];
    const result = await getNfceNumberReview();
    expect(result).toMatchObject({ available: true, review: { environment: "production", series: 1, number: 1, attempts: 3 } });
    expect(result.review!.rejections).toHaveLength(3);
    expect(result.review!.rejections[1]).toMatchObject({ code: "225", message: "Outra rejeição sintética" });
  });

  it("não há revisão com menos de 3 recusas transmitidas, com tentativa que nem saiu do servidor, com número preso ou com nota viva", async () => {
    state.documents = [rejected(1), rejected(1)];
    expect((await getNfceNumberReview()).review).toBeNull();
    // a terceira foi falha antes de qualquer envio: não conta
    state.documents = [rejected(1), rejected(1), rejected(1, { rejection_code: "NOT_SENT" })];
    expect((await getNfceNumberReview()).review).toBeNull();
    state.documents = [rejected(1), rejected(1), rejected(1, { transmission_started_at: null })];
    expect((await getNfceNumberReview()).review).toBeNull();
    // uma das recusas ainda está com o número preso: o número não está na fila
    state.documents = [rejected(1), rejected(1), rejected(1), rejected(1, { number_released_at: null })];
    expect((await getNfceNumberReview()).review).toBeNull();
    // o número já está com uma nota viva (emitida)
    state.documents = [rejected(1), rejected(1), rejected(1), { ...rejected(1), status: "issued", number_released_at: null }];
    expect((await getNfceNumberReview()).review).toBeNull();
  });

  it("respeita a decisão já tomada: tentativas liberadas e número pulado", async () => {
    state.documents = [rejected(1), rejected(1), rejected(1)];
    state.numbering = { ...state.numbering!, retry_grants: { "1": 3 } };
    expect((await getNfceNumberReview()).review).toBeNull();
    state.documents = [...state.documents, rejected(1), rejected(1), rejected(1)];
    expect((await getNfceNumberReview()).review).toMatchObject({ number: 1, attempts: 6 });
    state.numbering = { ...state.numbering!, retired_numbers: [1] };
    expect((await getNfceNumberReview()).review).toBeNull();
  });

  it("olha só o ambiente e a série configurados; sem ambiente não há o que revisar; falha de leitura nunca vira 'nada em revisão'", async () => {
    state.documents = [rejected(4, { environment: "homologation" }), rejected(4, { environment: "homologation" }), rejected(4, { environment: "homologation" })];
    expect((await getNfceNumberReview()).review).toBeNull();
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    state.numbering = { ...state.numbering!, environment: "homologation" };
    expect((await getNfceNumberReview()).review).toMatchObject({ environment: "homologation", number: 4 });
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "");
    expect(await getNfceNumberReview()).toEqual({ available: true, review: null });
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    state.failing = true;
    expect(await getNfceNumberReview()).toEqual({ available: false, review: null });
  });

  it("a decisão vai para o banco com o ambiente e a série configurados, e devolve a frase para a tela", async () => {
    const retry = await reviewNfceNumber({ number: 1, decision: "retry", actor: " synthetic-admin " });
    expect(retry).toEqual({ decision: "retry", number: 1, message: "A próxima nota vai tentar de novo o número 1." });
    expect(state.rpc).toEqual([{ name: "review_nfce_number", args: { target_property: "property-synthetic", target_environment: "production", target_series: 1,
      target_number: 1, decision: "retry", actor_name: "synthetic-admin" } }]);
    const retire = await reviewNfceNumber({ number: 1, decision: "retire", actor: "synthetic-admin" });
    expect(retire.message).toBe("O número 1 foi pulado e fica sem nota. Avise a contabilidade para regularizar esse número na SEFAZ.");
  });

  it("recusa pedido inválido, chave desligada e número que já não espera decisão, sem inventar sucesso", async () => {
    const code = (promise: Promise<unknown>) => promise.then(() => "resolved", error => error instanceof NfceError ? error.code : `unexpected:${String(error)}`);
    expect(await code(reviewNfceNumber({ number: 0, decision: "retry", actor: "synthetic-admin" }))).toBe("INVALID_INPUT");
    expect(await code(reviewNfceNumber({ number: 1, decision: "outra" as "retry", actor: "synthetic-admin" }))).toBe("INVALID_INPUT");
    expect(await code(reviewNfceNumber({ number: 1, decision: "retry", actor: " " }))).toBe("INVALID_INPUT");
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "false");
    expect(await code(reviewNfceNumber({ number: 1, decision: "retry", actor: "synthetic-admin" }))).toBe("ISSUANCE_DISABLED");
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
    expect(state.rpc).toEqual([]);
    state.rpcError = "NFCE_TRANSITION_INVALID";
    expect(await code(reviewNfceNumber({ number: 1, decision: "retire", actor: "synthetic-admin" }))).toBe("NUMBER_REVIEW_CHANGED");
    state.rpcError = "connection reset";
    expect(await code(reviewNfceNumber({ number: 1, decision: "retire", actor: "synthetic-admin" }))).toBe("FISCAL_UNAVAILABLE");
  });
});
