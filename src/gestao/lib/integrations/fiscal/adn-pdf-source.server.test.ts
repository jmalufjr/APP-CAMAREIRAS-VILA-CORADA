import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  note: null as Record<string, unknown> | null,
  events: [] as Array<{ event_type: string }>,
  reads: [] as Array<{ table: string; filters: Record<string, unknown> }>,
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => {
  const filters: Record<string, unknown> = {};
  const result = async () => {
    state.reads.push({ table, filters: { ...filters } });
    return { data: table === "properties" ? { id: "scope" } : table === "fiscal_adn_entries"
      && filters.document_type === "EVENTO" ? state.events : state.note, error: null };
  };
  const query = { select: () => query, eq: (key: string, value: unknown) => {
    filters[key] = value; return query;
  }, limit: () => query, maybeSingle: result, then: (resolve: (value: Awaited<ReturnType<typeof result>>) => unknown) => result().then(resolve) };
  return query;
} }) }));
import { getAdnPdfSource } from "./adn-pdf-source.server";
import { prepareAdnEntry } from "./adn-payload.server";

const archiveKey = randomBytes(32);
const accessKey = "1".repeat(50);

beforeEach(() => {
  state.reads = []; state.events = [];
  state.note = { ...prepareAdnEntry({ nsu: "12", accessKey, documentType: "NFSE", eventType: null,
    xmlBase64: gzipSync(Buffer.from(`<NFSe><infNFSe><emit><CNPJ>12345678000190</CNPJ></emit></infNFSe></NFSe>`)).toString("base64"),
    generatedAt: "2026-09-27T12:00:00Z" }, "12345678000190", archiveKey), access_key: accessKey, document_type: "NFSE" };
  vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", archiveKey.toString("base64"));
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
});
afterEach(() => vi.unstubAllEnvs());

describe("scoped ADN PDF source", () => {
  it("decrypts only the archived production NFS-e and checks cancellation events", async () => {
    state.events = [{ event_type: "101101" }];
    const result = await getAdnPdfSource("12");
    expect(result).toMatchObject({ key: accessKey, cancelled: true });
    expect(result?.xml).toContain("<NFSe>");
    expect(state.reads.filter(read => read.table === "fiscal_adn_entries").every(read =>
      read.filters.property_id === "scope" && read.filters.environment === "production")).toBe(true);
  });

  it("diz se a nota foi emitida pela pousada ou se é de terceiro (pousada só tomadora)", async () => {
    // A nota padrão do teste tem a pousada como emitente.
    expect((await getAdnPdfSource("12"))?.issuedByCompany).toBe(true);
    const received = prepareAdnEntry({ nsu: "13", accessKey, documentType: "NFSE", eventType: null,
      xmlBase64: gzipSync(Buffer.from(`<NFSe><infNFSe><emit><CNPJ>11222333000181</CNPJ></emit><DPS><infDPS><prest><CNPJ>11222333000181</CNPJ></prest>`
        + `<toma><CNPJ>12345678000190</CNPJ></toma></infDPS></DPS></infNFSe></NFSe>`)).toString("base64"),
      generatedAt: "2026-09-27T12:00:00Z" }, "12345678000190", archiveKey);
    expect(received.company_roles).toEqual(["recipient"]);
    state.note = { ...received, access_key: accessKey, document_type: "NFSE" };
    expect((await getAdnPdfSource("13"))?.issuedByCompany).toBe(false);
    // Entrada antiga ou estranha, sem o papel gravado: na dúvida, sem a nossa logomarca.
    for (const company_roles of [undefined, null, [], "issuer", ["intermediary"]]) {
      state.note = { ...received, company_roles, access_key: accessKey, document_type: "NFSE" };
      expect((await getAdnPdfSource("13"))?.issuedByCompany, String(company_roles)).toBe(false);
    }
  });

  it("does not read invalid identifiers or render events", async () => {
    expect(await getAdnPdfSource("0")).toBeNull();
    expect(await getAdnPdfSource("9223372036854775808")).toBeNull();
    expect(state.reads).toHaveLength(0);
    state.note = { ...state.note, document_type: "EVENTO" };
    expect(await getAdnPdfSource("12")).toBeNull();
  });
});
