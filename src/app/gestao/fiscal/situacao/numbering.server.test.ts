import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: unknown };
const state = vi.hoisted(() => ({
  answers: {} as Record<string, { data: unknown; error: unknown }>,
  filters: [] as Array<{ table: string; column: string; value: unknown }>,
  calls: [] as string[],
  clients: 0,
  writes: 0,
  fail: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, options: { db?: { schema?: string } }) => {
    state.clients += 1;
    if (state.fail) throw new Error("rede sintética fora do ar");
    return {
      from(table: string) {
        state.calls.push(`${options.db?.schema}.${table}`);
        const write = () => { state.writes += 1; return builder; };
        const builder = {
          select: () => builder,
          eq: (column: string, value: unknown) => { state.filters.push({ table, column, value }); return builder; },
          maybeSingle: async (): Promise<Answer> => state.answers[table] ?? { data: null, error: null },
          insert: write, update: write, upsert: write, delete: write,
        };
        return builder;
      },
      rpc: () => { state.writes += 1; return Promise.resolve({ data: null, error: null }); },
    };
  },
}));

import { getNfceNumbering } from "./numbering.server";

const env = (extra: Record<string, string | undefined> = {}) => ({
  SUPABASE_URL: "https://banco.sintetico.invalid", SUPABASE_SERVICE_ROLE_KEY: "chave-sintetica", FISCAL_NFCE_ENVIRONMENT: "production", ...extra,
});
const PROPERTY = { data: { id: "11111111-1111-4111-8111-111111111111" }, error: null };

beforeEach(() => {
  state.answers = { properties: PROPERTY };
  state.filters = [];
  state.calls = [];
  state.clients = 0;
  state.writes = 0;
  state.fail = false;
});

describe("numeração da nota de consumo para a Situação", () => {
  it("lê a série configurada no ambiente configurado: último número e números pulados", async () => {
    state.answers.nfce_numbering = { data: { last_number: "37", retired_numbers: [9, "4"] }, error: null };
    expect(await getNfceNumbering(env({ FISCAL_NFCE_SERIES: "2" }))).toEqual({ available: true, environment: "production", series: 2, lastNumber: 37, retired: [9, 4] });
    expect(state.calls).toEqual(["gestao.properties", "gestao.nfce_numbering"]);
    const numbering = Object.fromEntries(state.filters.filter(filter => filter.table === "nfce_numbering").map(filter => [filter.column, filter.value]));
    expect(numbering).toEqual({ property_id: PROPERTY.data.id, environment: "production", series: 2 });
    // Só leitura: nada reserva número nem grava.
    expect(state.writes).toBe(0);
  });

  it("sem série configurada vale a série padrão (1); série que nunca emitiu é zero de verdade", async () => {
    expect(await getNfceNumbering(env({ FISCAL_NFCE_ENVIRONMENT: "homologation" }))).toEqual({ available: true, environment: "homologation", series: 1, lastNumber: 0, retired: [] });
  });

  it("sem ambiente definido (ou com série inválida) não há o que ler: não consulta o banco e não é falha", async () => {
    expect(await getNfceNumbering(env({ FISCAL_NFCE_ENVIRONMENT: undefined }))).toEqual({ available: true, environment: null, series: 1, lastNumber: null, retired: [] });
    expect(await getNfceNumbering(env({ FISCAL_NFCE_ENVIRONMENT: "producao" }))).toMatchObject({ available: true, environment: null });
    expect(await getNfceNumbering(env({ FISCAL_NFCE_SERIES: "1a" }))).toEqual({ available: true, environment: "production", series: null, lastNumber: null, retired: [] });
    expect(state.clients).toBe(0);
  });

  it("falha de leitura nunca vira “nenhuma nota ainda”: devolve available=false", async () => {
    const unread = { available: false, environment: "production", series: 1, lastNumber: null, retired: [] };
    expect(await getNfceNumbering(env({ SUPABASE_URL: undefined }))).toEqual(unread);
    state.answers.nfce_numbering = { data: null, error: { message: "erro sintético" } };
    expect(await getNfceNumbering(env())).toEqual(unread);
    state.answers = { properties: { data: null, error: null } };
    expect(await getNfceNumbering(env())).toEqual(unread);
    state.answers = { properties: PROPERTY, nfce_numbering: { data: { last_number: -3, retired_numbers: [] }, error: null } };
    expect(await getNfceNumbering(env())).toEqual(unread);
    state.fail = true;
    expect(await getNfceNumbering(env())).toEqual(unread);
  });
});
