import "server-only";

import { request as httpsRequest } from "node:https";

const HOSTS = {
  production: "adn.nfse.gov.br",
  restricted: "adn.producaorestrita.nfse.gov.br",
} as const;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_SIGNED_INT64 = "9223372036854775807";

export type AdnEnvironment = keyof typeof HOSTS;
export type AdnRequest = (path: string) => Promise<{ status: number; body: string }>;

/** Contains the original fiscal document. Keep this object server-side and out of logs. */
export type AdnDfe = {
  nsu: string;
  accessKey: string;
  documentType: "NFSE" | "EVENTO";
  eventType: string | null;
  xmlBase64: string;
  generatedAt: string;
};

export type AdnDfeResult =
  | { state: "documents"; documents: AdnDfe[] }
  | { state: "empty"; documents: [] };

function issue(code: string): Error {
  // Never add request URLs, certificate details, API messages or XML to errors.
  return new Error(`ADN_${code}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validNsu(nsu: string): boolean {
  if (!/^(0|[1-9]\d{0,18})$/.test(nsu)) return false;
  return nsu.length < MAX_SIGNED_INT64.length
    || (nsu.length === MAX_SIGNED_INT64.length && nsu <= MAX_SIGNED_INT64);
}

export function adnContributorPath(path: string, companyCnpj: string): string {
  if (!/^\/DFe\/(0|[1-9]\d{0,18})\?lote=(?:false|true)$/.test(path)) throw issue("PATH_INVALID");
  if (!/^\d{14}$/.test(companyCnpj)) throw issue("CNPJ_INVALID");
  return `/contribuintes${path}&cnpjConsulta=${companyCnpj}`;
}

/**
 * Creates a bounded, GET-only mTLS transport to the official contributor API.
 * The PFX must be supplied by a private server-side secret store; this module
 * does not read local files or configure a production certificate.
 */
export function createAdnMtlsRequest(options: {
  environment: AdnEnvironment;
  pfx: Buffer;
  passphrase?: string;
  companyCnpj: string;
}): AdnRequest {
  if (!Buffer.isBuffer(options.pfx) || options.pfx.length === 0) throw issue("CERTIFICATE_UNCONFIGURED");
  const host = HOSTS[options.environment];
  if (!host) throw issue("ENVIRONMENT_INVALID");

  return async (path: string) => {
    const requestPath = adnContributorPath(path, options.companyCnpj);
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpsRequest({
        hostname: host,
        port: 443,
        method: "GET",
        path: requestPath,
        headers: { Accept: "application/json" },
        pfx: options.pfx,
        passphrase: options.passphrase,
        rejectUnauthorized: true,
        agent: false,
        timeout: 12_000,
      }, response => {
        const status = response.statusCode ?? 0;
        // The ADN also uses HTTP 404 with a JSON NENHUM_DOCUMENTO_LOCALIZADO
        // envelope at the end of distribution. Inspect only that bounded body.
        if (status !== 200 && status !== 404) {
          response.resume();
          resolve({ status, body: "" });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(issue("RESPONSE_TOO_LARGE"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => resolve({ status, body: Buffer.concat(chunks).toString("utf8") }));
        response.on("error", () => reject(issue("RESPONSE_FAILED")));
      });
      req.on("timeout", () => req.destroy(issue("TIMEOUT")));
      req.on("error", error => reject(error.message.startsWith("ADN_") ? error : issue("NETWORK")));
      req.end();
    });
  };
}

/** Reads one bounded API response. No scanning, persistence, XML decoding or financial effect. */
export async function readAdnDfe(nsu: string, request: AdnRequest, batch = false): Promise<AdnDfeResult> {
  if (!validNsu(nsu)) throw issue("NSU_INVALID");
  let response: { status: number; body: string };
  try {
    response = await request(`/DFe/${nsu}?lote=${batch}`);
  } catch (caught) {
    if (caught instanceof Error && /^ADN_[A-Z_]+$/.test(caught.message)) throw caught;
    throw issue("NETWORK");
  }
  if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) throw issue("HTTP_INVALID");
  if (response.status !== 200 && response.status !== 404) throw issue(`HTTP_${response.status}`);

  let body: unknown;
  try {
    body = JSON.parse(response.body);
  } catch {
    throw issue("JSON_INVALID");
  }
  if (!isRecord(body) || !["DOCUMENTOS_LOCALIZADOS", "NENHUM_DOCUMENTO_LOCALIZADO", "REJEICAO"].includes(String(body.StatusProcessamento))) {
    throw issue("ENVELOPE_INVALID");
  }
  if (response.status === 404 && body.StatusProcessamento !== "NENHUM_DOCUMENTO_LOCALIZADO") throw issue("HTTP_404");
  if (body.StatusProcessamento === "REJEICAO") throw issue("REJECTED");
  const items = body.LoteDFe == null ? [] : body.LoteDFe;
  if (!Array.isArray(items)) throw issue("DOCUMENTS_INVALID");
  if (body.StatusProcessamento === "NENHUM_DOCUMENTO_LOCALIZADO") {
    if (items.length !== 0) throw issue("ENVELOPE_CONFLICT");
    return { state: "empty", documents: [] };
  }
  if (items.length === 0) throw issue("ENVELOPE_CONFLICT");
  if (items.length > (batch ? 100 : 1)) throw issue("BATCH_LIMIT");

  const seen = new Set<string>();
  const documents: AdnDfe[] = [];
  let previousNsu = nsu;
  for (const item of items) {
    if (!isRecord(item) || !Number.isSafeInteger(item.NSU) || Number(item.NSU) < 0
      || typeof item.ChaveAcesso !== "string" || !item.ChaveAcesso
      || (item.TipoDocumento !== "NFSE" && item.TipoDocumento !== "EVENTO")
      || (item.TipoDocumento === "EVENTO" && (typeof item.TipoEvento !== "string" || !item.TipoEvento))
      || typeof item.ArquivoXml !== "string" || !item.ArquivoXml
      || typeof item.DataHoraGeracao !== "string" || !Number.isFinite(Date.parse(item.DataHoraGeracao))) {
      throw issue("DOCUMENT_INVALID");
    }
    const documentNsu = String(item.NSU);
    if (seen.has(documentNsu)) throw issue("DUPLICATE_NSU");
    if (documentNsu.length < previousNsu.length
      || (documentNsu.length === previousNsu.length && documentNsu <= previousNsu)) throw issue("NSU_ORDER");
    seen.add(documentNsu);
    previousNsu = documentNsu;
    documents.push({
      nsu: documentNsu,
      accessKey: item.ChaveAcesso,
      documentType: item.TipoDocumento,
      eventType: item.TipoDocumento === "EVENTO" ? item.TipoEvento as string : null,
      xmlBase64: item.ArquivoXml,
      generatedAt: item.DataHoraGeracao,
    });
  }
  return { state: "documents", documents };
}
