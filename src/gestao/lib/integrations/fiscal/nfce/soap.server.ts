import "server-only";
import { request } from "node:https";
import { rootCertificates } from "node:tls";
import type { NfceEnvironment } from "../notes-contract";
import type { NfcePemCertificate } from "./certificate.server";
import { NFE_NS } from "./text";

/**
 * Transporte SOAP 1.2 para o SVRS (autorizador da NFC-e do RN), com TLS mútuo usando o certificado A1.
 * Igual ao que autorizou em homologação: POST, "application/soap+xml; charset=utf-8", sem SOAPAction, sem
 * soap12:Header e sem declaração <?xml ?>. Os endereços são fixos: nada vindo de fora escolhe o host.
 */
export type NfceSoapService = "authorization" | "protocolQuery" | "serviceStatus" | "cancelEvent";

const HOSTS: Record<NfceEnvironment, string> = {
  production: "nfce.svrs.rs.gov.br",
  homologation: "nfce-homologacao.svrs.rs.gov.br",
};
const SERVICES: Record<NfceSoapService, { path: string; wsdl: string; timeoutMs: number; maxBytes: number }> = {
  authorization: { path: "/ws/NfeAutorizacao/NFeAutorizacao4.asmx", wsdl: "NFeAutorizacao4", timeoutMs: 30_000, maxBytes: 1_000_000 },
  protocolQuery: { path: "/ws/NfeConsulta/NfeConsulta4.asmx", wsdl: "NFeConsultaProtocolo4", timeoutMs: 25_000, maxBytes: 2_000_000 },
  serviceStatus: { path: "/ws/NfeStatusServico/NfeStatusServico4.asmx", wsdl: "NFeStatusServico4", timeoutMs: 15_000, maxBytes: 200_000 },
  cancelEvent: { path: "/ws/recepcaoevento/recepcaoevento4.asmx", wsdl: "NFeRecepcaoEvento4", timeoutMs: 30_000, maxBytes: 1_000_000 },
};
export const NFCE_SOAP_MIN_TIMEOUT_MS = 1_000;
export const NFCE_SOAP_MAX_TIMEOUT_MS = 60_000;

export function nfceSoapEndpoint(service: NfceSoapService, environment: NfceEnvironment): { hostname: string; path: string; url: string } {
  const hostname = Object.prototype.hasOwnProperty.call(HOSTS, environment) ? HOSTS[environment] : null;
  const target = Object.prototype.hasOwnProperty.call(SERVICES, service) ? SERVICES[service] : null;
  if (!hostname || !target) throw new Error("NFCE_ENDPOINT_INVALID");
  return { hostname, path: target.path, url: `https://${hostname}${target.path}` };
}

/** Envelope numa linha só; `payloadXml` é o elemento da NF-e (enviNFe, consSitNFe, consStatServ, envEvento). */
export function nfceSoapEnvelope(service: NfceSoapService, payloadXml: string): string {
  const target = SERVICES[service];
  if (!target || typeof payloadXml !== "string" || !payloadXml.startsWith("<") || payloadXml.startsWith("<?xml") || /<!DOCTYPE|<!ENTITY/i.test(payloadXml)) throw new Error("NFCE_ENVELOPE_INVALID");
  return `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="${NFE_NS}/wsdl/${target.wsdl}">${payloadXml}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
}

/** Falha de transporte: nenhuma resposta utilizável. `detail` é um código curto, nunca conteúdo sensível. */
export class NfceTransportError extends Error {
  readonly reason: "timeout" | "network" | "invalid_response";
  readonly detail: string;
  constructor(reason: "timeout" | "network" | "invalid_response", detail: string) {
    super(`NFCE_TRANSPORT_${reason.toUpperCase()}`);
    this.name = "NfceTransportError";
    this.reason = reason;
    this.detail = detail;
  }
}

/** Erros de TLS em que este servidor não reconhece a autoridade que emitiu o certificado da SEFAZ. */
const UNTRUSTED = new Set(["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_UNTRUSTED"]);

/** Frase em português simples para uma falha de transporte. */
export function nfceTransportMessage(error: NfceTransportError): string {
  if (error.reason === "timeout") return "A SEFAZ não respondeu a tempo.";
  if (error.reason === "invalid_response") return "A resposta da SEFAZ veio grande demais ou incompleta.";
  if (UNTRUSTED.has(error.detail)) return `Este servidor não reconheceu o certificado de segurança da SEFAZ (${error.detail}).`;
  return `Não foi possível falar com a SEFAZ (${error.detail}).`;
}

/**
 * Autoridades extras (PEM em base64) somadas às do Node, para o caso de o SVRS usar cadeia ICP-Brasil que o Node
 * não traz. Só acrescenta confiança a uma cadeia informada de propósito: a conferência do servidor nunca é desligada.
 */
function trustedAuthorities(): string[] | undefined {
  const encoded = process.env.FISCAL_NFCE_EXTRA_CA_PEM_BASE64;
  if (!encoded) return undefined;
  const extra = Buffer.from(encoded, "base64").toString("utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  if (!extra?.length) throw new NfceTransportError("network", "EXTRA_CA_INVALID");
  return [...rootCertificates, ...extra];
}

const errorCode = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{2,60}$/.test(code) ? code : "CONNECTION_FAILED";
};

/**
 * Um POST, uma resposta. Lança NfceTransportError em timeout, falha de rede/TLS ou resposta acima do limite.
 * Qualquer status HTTP com corpo é devolvido: quem chama decide o que fazer com ele.
 */
export async function nfceSoapRequest(service: NfceSoapService, environment: NfceEnvironment, payloadXml: string, certificate: NfcePemCertificate,
  options: { timeoutMs?: number; maxBytes?: number } = {}): Promise<{ status: number; body: string }> {
  const endpoint = nfceSoapEndpoint(service, environment);
  const defaults = SERVICES[service];
  const requested = options.timeoutMs ?? defaults.timeoutMs;
  const timeoutMs = Math.min(NFCE_SOAP_MAX_TIMEOUT_MS, Math.max(NFCE_SOAP_MIN_TIMEOUT_MS, Number.isFinite(requested) ? Math.floor(requested) : defaults.timeoutMs));
  const maxBytes = Math.min(defaults.maxBytes, Math.max(1_000, options.maxBytes ?? defaults.maxBytes));
  const body = Buffer.from(nfceSoapEnvelope(service, payloadXml), "utf8");
  const ca = trustedAuthorities();
  return new Promise((resolve, reject) => {
    let settled = false;
    const watch: { timer?: ReturnType<typeof setTimeout> } = {};
    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      if (watch.timer) clearTimeout(watch.timer);
      action();
    };
    const req = request({
      hostname: endpoint.hostname, port: 443, path: endpoint.path, method: "POST",
      key: certificate.keyPem, cert: [certificate.certPem, ...certificate.chainPem].join("\n"), ...(ca ? { ca } : {}),
      rejectUnauthorized: true, minVersion: "TLSv1.2", agent: false,
      headers: { "Content-Type": "application/soap+xml; charset=utf-8", "Content-Length": body.length },
    }, res => {
      const chunks: Buffer[] = [];
      let length = 0;
      res.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > maxBytes) {
          settle(() => reject(new NfceTransportError("invalid_response", "RESPONSE_LIMIT")));
          req.destroy();
        } else chunks.push(chunk);
      });
      res.on("end", () => settle(() => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") })));
      res.on("error", error => settle(() => reject(new NfceTransportError("network", errorCode(error)))));
      res.on("close", () => settle(() => reject(new NfceTransportError("network", "CONNECTION_CLOSED"))));
    });
    watch.timer = setTimeout(() => {
      settle(() => reject(new NfceTransportError("timeout", "TIMEOUT")));
      req.destroy();
    }, timeoutMs);
    req.on("error", error => settle(() => reject(new NfceTransportError("network", errorCode(error)))));
    req.end(body);
  });
}
