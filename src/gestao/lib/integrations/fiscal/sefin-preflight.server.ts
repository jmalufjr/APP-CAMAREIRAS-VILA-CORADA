import "server-only";

import { request as httpsRequest } from "node:https";
import { certificateHolderIs } from "./certificate-holder.server";
import { fiscalCompanyCnpj } from "./fiscal-company.server";

const HOST = "sefin.producaorestrita.nfse.gov.br";
const PATH = "/SefinNacional/swagger/docs/v1";
const MAX_PFX_BYTES = 48 * 1024;

export type SefinPreflightState = "credentials_missing" | "credentials_invalid" | "transport_verified"
  | "transport_rejected" | "transport_unavailable";

type Certificate = { pfx: Buffer; passphrase: string };
type Probe = (certificate: Certificate) => Promise<number>;

function configuredCertificate(): Certificate | SefinPreflightState {
  const encoded = process.env.FISCAL_NFSE_PFX_BASE64;
  const passphrase = process.env.FISCAL_NFSE_PFX_PASSPHRASE;
  if (!encoded || !passphrase) return "credentials_missing";
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))
    return "credentials_invalid";
  const pfx = Buffer.from(encoded, "base64");
  if (pfx.length < 1000 || pfx.length > MAX_PFX_BYTES) return "credentials_invalid";
  return { pfx, passphrase };
}

/** Servidor de PRODUÇÃO do portal nacional: é nele que a nota de hospedagem é emitida de verdade. */
const PRODUCTION_HOST = "sefin.nfse.gov.br";

/** Fixed, read-only endpoint. Never accepts a URL or returns fiscal/API content. */
function readRestrictedSefinSpec(certificate: Certificate): Promise<number> { return readSefinSpec(HOST, certificate); }
function readProductionSefinSpec(certificate: Certificate): Promise<number> { return readSefinSpec(PRODUCTION_HOST, certificate); }
async function readSefinSpec(hostname: typeof HOST | typeof PRODUCTION_HOST, { pfx, passphrase }: Certificate): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const request = httpsRequest({
      hostname, port: 443, method: "GET", path: PATH,
      headers: { Accept: "application/json" }, pfx, passphrase,
      rejectUnauthorized: true, agent: false, timeout: 12_000,
    }, response => {
      const status = response.statusCode ?? 0;
      response.resume();
      response.on("end", () => resolve(status));
      response.on("error", () => reject(new Error("SEFIN_PREFLIGHT_RESPONSE_FAILED")));
    });
    request.on("timeout", () => request.destroy(new Error("SEFIN_PREFLIGHT_TIMEOUT")));
    request.on("error", () => reject(new Error("SEFIN_PREFLIGHT_NETWORK_FAILED")));
    request.end();
  });
}

/**
 * A mesma sonda, somente leitura, no servidor de PRODUÇÃO do portal nacional (onde a nota de hospedagem é emitida).
 * Lê só a descrição pública do serviço: não emite, não consulta nota e não devolve conteúdo nenhum.
 * "Testar conexão" deve usar esta; a do ambiente de testes (checkSefinRestrictedTransport) não prova que a
 * emissão de verdade vai conectar.
 */
export function checkSefinProductionTransport(probe: Probe = readProductionSefinSpec): Promise<SefinPreflightState> {
  return checkSefinRestrictedTransport(probe);
}

/** A successful probe validates mTLS transport, not API issuance authorization. */
export async function checkSefinRestrictedTransport(probe: Probe = readRestrictedSefinSpec): Promise<SefinPreflightState> {
  const certificate = configuredCertificate();
  if (typeof certificate === "string") return certificate;
  try {
    // O certificado tem de ser da mesma empresa de FISCAL_CNPJ; senao a emissao so falharia na primeira nota.
    let holderMatches = false;
    try {
      holderMatches = certificateHolderIs(certificate.pfx, certificate.passphrase, fiscalCompanyCnpj());
    } catch {
      holderMatches = false;
    }
    if (!holderMatches) return "credentials_invalid";
    return await probe(certificate) === 200 ? "transport_verified" : "transport_rejected";
  } catch {
    return "transport_unavailable";
  } finally {
    certificate.pfx.fill(0);
  }
}
