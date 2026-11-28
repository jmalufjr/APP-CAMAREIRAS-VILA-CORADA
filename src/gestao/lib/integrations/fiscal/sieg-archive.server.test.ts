import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ reads: [] as Array<{ table: string; filters: Record<string, unknown> }> }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => {
  let head = false;
  let start = 0;
  let end = 49;
  const filters: Record<string, unknown> = {};
  const query = {
    select: (_columns: string, options?: { head?: boolean }) => { head = options?.head ?? false; return query; },
    eq: (key: string, value: unknown) => { filters[key] = value; return query; },
    in: (key: string, values: string[]) => { filters[key] = values; return query; },
    order: () => query,
    range: (first: number, last: number) => { start = first; end = last; return query; },
    maybeSingle: async () => table === "properties"
      ? { data: { id: "synthetic-property" }, error: null }
      : { data: { model: "NFSE", pdf_available: true }, error: null },
    then: (resolve: (value: unknown) => unknown) => {
      state.reads.push({ table, filters: { ...filters } });
      if (table === "fiscal_sieg_coverage") return Promise.resolve(resolve({ data: [], error: null }));
      const rows = [{ model: "NFE", id: "synthetic-nfe" }, { model: "NFSE", id: "synthetic-nfse" },
        { model: "CTE", id: "synthetic-cte" }].filter(row =>
        (!filters.model || (Array.isArray(filters.model) ? filters.model.includes(row.model) : filters.model === row.model)));
      return Promise.resolve(resolve(head ? { count: rows.length, error: null }
        : { data: rows.slice(start, end + 1), error: null }));
    },
  };
  return query;
} }) }));

import { getSiegOriginal, getSiegOverview, siegDisplayModel } from "./sieg-archive.server";

afterEach(() => { vi.unstubAllEnvs(); state.reads = []; });

it("excludes archived NFS-e from SIEG counts, pagination and results", async () => {
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  expect(siegDisplayModel("NFSE")).toBe("all");
  const overview = await getSiegOverview(siegDisplayModel("NFSE"), "all", 1);
  expect(overview).toMatchObject({ state: "ready", total: 2, pageCount: 1 });
  if (overview.state === "ready") expect(overview.entries.map(entry => entry.model)).toEqual(["NFE", "CTE"]);
  expect(state.reads.filter(read => read.table === "fiscal_sieg_documents"))
    .toEqual(Array.from({ length: 2 }, () => ({ table: "fiscal_sieg_documents",
      filters: { property_id: "synthetic-property", model: ["NFE", "CTE"] } })));
});

it("does not serve an old SIEG NFS-e original through the document viewer", async () => {
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(32, 1).toString("base64"));
  expect(await getSiegOriginal("00000000-0000-4000-8000-000000000001", "pdf")).toBeNull();
});
