import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  note: null as Record<string, unknown> | null,
  reads: [] as Array<{ table: string; columns: string; filters: Record<string, unknown> }>,
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => {
  let columns = "";
  let head = false;
  const filters: Record<string, unknown> = {};
  const result = async () => {
    state.reads.push({ table, columns, filters: { ...filters } });
    if (table === "properties") return { data: { id: "synthetic-property" }, error: null };
    if (table === "fiscal_adn_cursors") return { data: { last_nsu: "12", last_checked_at: "2026-10-02T12:00:00Z" }, error: null };
    if (head) return { count: filters.document_type === "EVENTO" ? 0 : 1, error: null };
    if (columns.includes("payload_ciphertext")) return { data: [state.note], error: null };
    return { data: [{ nsu: "12", document_type: "NFSE", event_type: null,
      generated_at: "2026-10-02T12:00:00Z", access_key: "1".repeat(50) }], error: null };
  };
  const query = {
    select: (value: string, options?: { head?: boolean }) => { columns = value; head = options?.head ?? false; return query; },
    eq: (key: string, value: unknown) => { filters[key] = value; return query; },
    contains: () => query, order: () => query, range: () => query, in: () => query,
    maybeSingle: result,
    then: (resolve: (value: Awaited<ReturnType<typeof result>>) => unknown) => result().then(resolve),
  };
  return query;
} }) }));

import { prepareAdnEntry } from "./adn-payload.server";
import { getFiscalOverview } from "./fiscal-overview.server";

afterEach(() => vi.unstubAllEnvs());

describe("ADN list participant names", () => {
  it("decrypts only the visible NFS-e when requested and keeps every query property-scoped", async () => {
    state.reads = [];
    const key = randomBytes(32);
    const xml = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${"1".repeat(50)}"><emit><CNPJ>12345678000190</CNPJ><xNome>Prestador Sintético</xNome></emit><DPS><infDPS><toma><xNome>Tomador Sintético</xNome></toma></infDPS></DPS></infNFSe></NFSe>`;
    state.note = prepareAdnEntry({ nsu: "12", accessKey: "1".repeat(50), documentType: "NFSE", eventType: null,
      xmlBase64: gzipSync(Buffer.from(xml)).toString("base64"), generatedAt: "2026-10-02T12:00:00Z" },
    "12345678000190", key);
    vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", key.toString("base64"));
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
    const overview = await getFiscalOverview("issued", 1, true);
    expect(overview.state).toBe("ready");
    if (overview.state === "ready") expect(overview.entries[0].participants)
      .toMatchObject({ providerName: "Prestador Sintético", recipientName: "Tomador Sintético" });
    expect(state.reads.filter(read => read.table === "fiscal_adn_entries").every(read =>
      read.filters.property_id === "synthetic-property" && read.filters.environment === "production")).toBe(true);
    expect(state.reads.filter(read => read.columns.includes("payload_ciphertext"))).toHaveLength(1);
    state.reads = [];
    const metadataOnly = await getFiscalOverview("issued", 1);
    expect(metadataOnly.state === "ready" && metadataOnly.entries[0].participants).toBeNull();
    expect(state.reads.filter(read => read.columns.includes("payload_ciphertext"))).toHaveLength(0);
  });
});
