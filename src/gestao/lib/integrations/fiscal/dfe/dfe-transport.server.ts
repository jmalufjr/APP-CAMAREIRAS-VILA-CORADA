import "server-only";

import { request as httpsRequest } from "node:https";
import { SEFAZ_EXTRA_CA_ENV, SEFAZ_UNTRUSTED_TLS_CODES, sefazTrustedAuthorities } from "../sefaz-trust.server";
import type { DfeCredential } from "./dfe-certificate.server";

/**
 * Transporte SOAP 1.2 com o certificado da empresa (mTLS) para os três serviços nacionais usados na coleta.
 * Só produção: não há endereço de homologação aqui, e o endereço nunca vem de quem chama.
 * Erros levam só um código (DFE_...): nada de URL, certificado, XML ou texto da SEFAZ.
 *
 * A conferência do certificado do servidor nunca é desligada. Se o Node não reconhecer a autoridade da SEFAZ
 * (cadeia ICP-Brasil), o erro sai como DFE_TLS_UNTRUSTED e a correção é informar a cadeia do servidor na variável
 * opcional FISCAL_SEFAZ_EXTRA_CA_PEM_BASE64 (ver ../sefaz-trust.server), que só soma autoridades às do Node.
 */

const SERVICES = {
  nfeDistribution: {
    host: "www1.nfe.fazenda.gov.br",
    path: "/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
    namespace: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe",
    action: "nfeDistDFeInteresse",
  },
  nfeEvent: {
    host: "www.nfe.fazenda.gov.br",
    path: "/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx",
    namespace: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4",
    action: "nfeRecepcaoEvento",
  },
  cteDistribution: {
    host: "www1.cte.fazenda.gov.br",
    path: "/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx",
    namespace: "http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe",
    action: "cteDistDFeInteresse",
  },
} as const;

export type DfeService = keyof typeof SERVICES;
/** Envia uma mensagem (distDFeInt ou envEvento) e devolve o XML da resposta. */
export type DfeSoapRequest = (service: DfeService, message: string, timeoutMs?: number) => Promise<string>;

export const DFE_REQUEST_TIMEOUT_MS = 25_000;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

function issue(code: string): Error {
  return new Error(`DFE_${code}`);
}

/**
 * Os três corpos são diferentes: as distribuições embrulham a mensagem na operação
 * (nfeDadosMsg / cteDadosMsg) e o serviço de eventos versão 4 recebe nfeDadosMsg direto.
 */
export function soapEnvelope(service: DfeService, message: string): string {
  const target = SERVICES[service];
  if (!target) throw issue("SERVICE_INVALID");
  if (typeof message !== "string" || !message.startsWith("<") || /<\?xml|<!DOCTYPE|<!ENTITY/i.test(message)) throw issue("MESSAGE_INVALID");
  const body = service === "nfeDistribution"
    ? `<${target.action} xmlns="${target.namespace}"><nfeDadosMsg>${message}</nfeDadosMsg></${target.action}>`
    : service === "cteDistribution"
      ? `<${target.action} xmlns="${target.namespace}"><cteDadosMsg>${message}</cteDadosMsg></${target.action}>`
      : `<nfeDadosMsg xmlns="${target.namespace}">${message}</nfeDadosMsg>`;
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>${body}</soap12:Body></soap12:Envelope>`;
}

/** Sem cabeçalho SOAPAction: no SOAP 1.2 a ação vai no Content-Type. */
export function soapContentType(service: DfeService): string {
  const target = SERVICES[service];
  if (!target) throw issue("SERVICE_INVALID");
  return `application/soap+xml; charset=utf-8; action="${target.namespace}/${target.action}"`;
}

export function createDfeSoapRequest(credential: DfeCredential): DfeSoapRequest {
  if (!credential?.chainPem?.includes("BEGIN CERTIFICATE") || !credential.keyPem?.includes("PRIVATE KEY")) throw issue("CERTIFICATE_UNCONFIGURED");
  return (service, message, timeoutMs = DFE_REQUEST_TIMEOUT_MS) => {
    const target = SERVICES[service];
    const body = Buffer.from(soapEnvelope(service, message), "utf8");
    if (body.length > MAX_REQUEST_BYTES) return Promise.reject(issue("REQUEST_TOO_LARGE"));
    const timeout = Math.max(1_000, Math.min(DFE_REQUEST_TIMEOUT_MS, Math.floor(timeoutMs)));
    const ca = sefazTrustedAuthorities(process.env[SEFAZ_EXTRA_CA_ENV]);
    // Valor configurado mas ilegível: falha fechada, sem transmitir.
    if (ca === null) return Promise.reject(issue("EXTRA_CA_INVALID"));
    return new Promise<string>((resolve, reject) => {
      const req = httpsRequest({
        hostname: target.host,
        port: 443,
        method: "POST",
        path: target.path,
        cert: credential.chainPem,
        key: credential.keyPem,
        ...(ca ? { ca } : {}),
        minVersion: "TLSv1.2",
        rejectUnauthorized: true,
        agent: false,
        headers: { "Content-Type": soapContentType(service), "Content-Length": body.length },
      }, response => {
        const status = response.statusCode ?? 0;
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
        response.on("end", () => {
          const responseText = Buffer.concat(chunks).toString("utf8");
          // Rejeição da SEFAZ pode vir com HTTP de erro e cStat no corpo: quem decide é o cStat.
          if (status >= 400 && !responseText.includes("cStat")) reject(issue(`HTTP_${status}`));
          else if (status < 200 || !responseText) reject(issue("RESPONSE_EMPTY"));
          else resolve(responseText);
        });
        response.on("error", () => reject(issue("RESPONSE_FAILED")));
      });
      // Tempo total da chamada (conexão + resposta), não só de inatividade.
      const timer = setTimeout(() => req.destroy(issue("TIMEOUT")), timeout);
      req.on("close", () => clearTimeout(timer));
      req.on("error", (error: Error & { code?: unknown }) => reject(/^DFE_[A-Z0-9_]+$/.test(error.message) ? error
        : issue(typeof error.code === "string" && SEFAZ_UNTRUSTED_TLS_CODES.has(error.code) ? "TLS_UNTRUSTED" : "NETWORK")));
      req.end(body);
    });
  };
}
