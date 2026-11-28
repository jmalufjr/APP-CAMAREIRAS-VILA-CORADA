import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { adnContributorPath, createAdnMtlsRequest, readAdnDfe, type AdnRequest } from "./adn-readonly.server";

const syntheticDocument = {
  NSU: 12,
  ChaveAcesso: "SYNTHETIC-ACCESS-KEY",
  TipoDocumento: "NFSE",
  ArquivoXml: "PHN5bnRoZXRpYy8+",
  DataHoraGeracao: "2026-09-27T12:00:00Z",
};

function response(body: unknown, status = 200): AdnRequest {
  return vi.fn().mockResolvedValue({ status, body: JSON.stringify(body) });
}

describe("ADN NFS-e read-only", () => {
  it("reads one NSU using the official contributor path and preserves the original privately", async () => {
    const request = response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [syntheticDocument] });
    expect(await readAdnDfe("0", request)).toEqual({
      state: "documents",
      documents: [{ nsu: "12", accessKey: syntheticDocument.ChaveAcesso, documentType: "NFSE", eventType: null,
        xmlBase64: syntheticDocument.ArquivoXml, generatedAt: syntheticDocument.DataHoraGeracao }],
    });
    expect(request).toHaveBeenCalledWith("/DFe/0?lote=false");
  });

  it("distinguishes a confirmed empty response from unavailable data", async () => {
    expect(await readAdnDfe("20", response({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", LoteDFe: [] })))
      .toEqual({ state: "empty", documents: [] });
    expect(await readAdnDfe("20", response({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", LoteDFe: [] }, 404)))
      .toEqual({ state: "empty", documents: [] });
    await expect(readAdnDfe("20", response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [syntheticDocument] }, 404)))
      .rejects.toThrow("ADN_HTTP_404");
    await expect(readAdnDfe("20", response({}, 404))).rejects.toThrow("ADN_ENVELOPE_INVALID");
    await expect(readAdnDfe("20", response({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", LoteDFe: [syntheticDocument] }, 404)))
      .rejects.toThrow("ADN_ENVELOPE_CONFLICT");
    await expect(readAdnDfe("20", response({}, 503))).rejects.toThrow("ADN_HTTP_503");
  });

  it("reads a batch containing a note and a later cancellation event", async () => {
    const request = response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [
      syntheticDocument,
      { ...syntheticDocument, NSU: 13, TipoDocumento: "EVENTO", TipoEvento: "CANCELAMENTO" },
    ] });
    const result = await readAdnDfe("11", request, true);
    expect(result.state).toBe("documents");
    if (result.state === "documents") {
      expect(result.documents.map(document => [document.nsu, document.documentType, document.eventType]))
        .toEqual([["12", "NFSE", null], ["13", "EVENTO", "CANCELAMENTO"]]);
    }
    expect(request).toHaveBeenCalledWith("/DFe/11?lote=true");
  });

  it("rejects unsafe NSUs before any request", async () => {
    const request = vi.fn();
    for (const nsu of ["-1", "1/../2", "01", "9223372036854775808", "1?lote=true"]) {
      await expect(readAdnDfe(nsu, request)).rejects.toThrow("ADN_NSU_INVALID");
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("fails closed on rejection, malformed payloads and duplicate NSUs without leaking the API message", async () => {
    await expect(readAdnDfe("0", response({ StatusProcessamento: "REJEICAO", Erros: [{ Mensagem: "private message" }] })))
      .rejects.toThrow("ADN_REJECTED");
    await expect(readAdnDfe("0", response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [] })))
      .rejects.toThrow("ADN_ENVELOPE_CONFLICT");
    await expect(readAdnDfe("0", response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [syntheticDocument, syntheticDocument] })))
      .rejects.toThrow("ADN_BATCH_LIMIT");
    await expect(readAdnDfe("0", response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [syntheticDocument, syntheticDocument] }), true))
      .rejects.toThrow("ADN_DUPLICATE_NSU");
    await expect(readAdnDfe("12", response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [syntheticDocument] })))
      .rejects.toThrow("ADN_NSU_ORDER");
    await expect(readAdnDfe("0", response({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [{ ...syntheticDocument, NSU: Number.MAX_SAFE_INTEGER + 1 }] })))
      .rejects.toThrow("ADN_DOCUMENT_INVALID");
    await expect(readAdnDfe("0", vi.fn().mockResolvedValue({ status: 200, body: "not-json private message" })))
      .rejects.toThrow("ADN_JSON_INVALID");
    await expect(readAdnDfe("0", vi.fn().mockRejectedValue(new Error("private transport detail"))))
      .rejects.toThrow("ADN_NETWORK");
  });

  it("requires an mTLS certificate and allows only the one approved GET path", async () => {
    expect(() => createAdnMtlsRequest({ environment: "production", pfx: Buffer.alloc(0), companyCnpj: "12345678901234" }))
      .toThrow("ADN_CERTIFICATE_UNCONFIGURED");
    const request = createAdnMtlsRequest({ environment: "restricted", pfx: Buffer.from("synthetic-not-a-certificate"),
      companyCnpj: "12345678901234" });
    await expect(request("/NFSe/123/Eventos")).rejects.toThrow("ADN_PATH_INVALID");
    await expect(request("/DFe/0?lote=true&cnpjConsulta=other")).rejects.toThrow("ADN_PATH_INVALID");
    expect(adnContributorPath("/DFe/285?lote=true", "12345678901234"))
      .toBe("/contribuintes/DFe/285?lote=true&cnpjConsulta=12345678901234");
    expect(() => adnContributorPath("/DFe/285?lote=true", "wrong"))
      .toThrow("ADN_CNPJ_INVALID");
  });
});
