import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { collectAdnBatches, syncAdnBatch, syncConfiguredAdnBatch, type AdnCursorStore } from "./adn-sync.server";

const company = "12345678000190";
const xml = `<NFSe><infNFSe><emit><CNPJ>${company}</CNPJ></emit></infNFSe></NFSe>`;
const apiEntry = (nsu: number) => ({ NSU: nsu, ChaveAcesso: `synthetic-${nsu}`, TipoDocumento: "NFSE",
  ArquivoXml: gzipSync(Buffer.from(xml)).toString("base64"), DataHoraGeracao: "2026-09-27T12:00:00Z" });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ADN single-batch synchronization", () => {
  it("encrypts every item and commits the last NSU exactly once", async () => {
    const commit = vi.fn().mockResolvedValue("2");
    const store: AdnCursorStore = { current: vi.fn().mockResolvedValue("0"), commit };
    const request = vi.fn().mockResolvedValue({ status: 200, body: JSON.stringify({
      StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [apiEntry(1), apiEntry(2)],
    }) });
    const result = await syncAdnBatch({ request, store, companyCnpj: company, archiveKey: randomBytes(32) });
    expect(result).toEqual({ state: "imported", count: 2, lastNsu: "2" });
    expect(request).toHaveBeenCalledWith("/DFe/0?lote=true");
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0]).toBe("0");
    expect(commit.mock.calls[0][1].map((entry: { nsu: string }) => entry.nsu)).toEqual(["1", "2"]);
    expect(commit.mock.calls[0][1][0].payload_ciphertext).not.toContain("NFSe");
  });

  it("does not advance the cursor if one document fails validation", async () => {
    const commit = vi.fn();
    const request = vi.fn().mockResolvedValue({ status: 200, body: JSON.stringify({
      StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [apiEntry(1), { ...apiEntry(2), ArquivoXml: "broken" }],
    }) });
    await expect(syncAdnBatch({ request, store: { current: async () => "0", commit },
      companyCnpj: company, archiveKey: randomBytes(32) })).rejects.toThrow("ADN_PAYLOAD_BASE64_INVALID");
    expect(commit).not.toHaveBeenCalled();
  });

  it("records an empty poll without inventing a document", async () => {
    const commit = vi.fn().mockResolvedValue("2");
    const request = vi.fn().mockResolvedValue({ status: 200, body: JSON.stringify({
      StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", LoteDFe: [],
    }) });
    expect(await syncAdnBatch({ request, store: { current: async () => "2", commit },
      companyCnpj: company, archiveKey: randomBytes(32) }))
      .toEqual({ state: "empty", count: 0, lastNsu: "2" });
    expect(commit).toHaveBeenCalledWith("2", []);
  });

  it("is disabled without explicit server configuration", async () => {
    vi.stubEnv("FISCAL_ADN_SYNC_ENABLED", "false");
    await expect(syncConfiguredAdnBatch()).rejects.toThrow("FISCAL_SYNC_DISABLED");
  });

  it("collects successive batches and stops on the first confirmed empty response", async () => {
    const sync = vi.fn()
      .mockResolvedValueOnce({ state: "imported", count: 2, lastNsu: "2" })
      .mockResolvedValueOnce({ state: "empty", count: 0, lastNsu: "2" });
    expect(await collectAdnBatches(sync)).toEqual({ state: "imported", count: 2, batches: 2, caughtUp: true });
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it("reports a partial import if a later page fails", async () => {
    const sync = vi.fn()
      .mockResolvedValueOnce({ state: "imported", count: 2, lastNsu: "2" })
      .mockRejectedValueOnce(new Error("private upstream response"));
    expect(await collectAdnBatches(sync)).toEqual({ state: "partial", count: 2, batches: 1,
      caughtUp: false, errorCode: "FISCAL_COLLECTION_FAILED" });
  });

  it("leaves the cursor open when the bounded run ends before an empty response", async () => {
    const sync = vi.fn().mockResolvedValue({ state: "imported", count: 50, lastNsu: "50" });
    expect(await collectAdnBatches(sync, 2)).toEqual({ state: "imported", count: 100, batches: 2, caughtUp: false });
    expect(sync).toHaveBeenCalledTimes(2);
  });
});
