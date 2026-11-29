import "server-only";
import { rootCertificates } from "node:tls";

/**
 * Confiança no certificado de segurança dos servidores da SEFAZ (nota de consumo no SVRS e coleta de NF-e/CT-e no
 * Ambiente Nacional). Esses servidores podem usar cadeia ICP-Brasil, que o Node não traz de fábrica. A variável
 * opcional abaixo (PEM da cadeia do servidor, em base64) só SOMA autoridades às do Node: a conferência do servidor
 * nunca é desligada. Sem a variável, vale a confiança padrão do Node.
 */
export const SEFAZ_EXTRA_CA_ENV = "FISCAL_SEFAZ_EXTRA_CA_PEM_BASE64";

/** Erros de TLS em que este servidor não reconhece a autoridade que emitiu o certificado da SEFAZ. */
export const SEFAZ_UNTRUSTED_TLS_CODES: ReadonlySet<string> = new Set(["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_UNTRUSTED"]);

/**
 * undefined = nada configurado (usa as autoridades do Node); lista = as do Node mais as extras;
 * null = valor configurado mas ilegível (quem chama falha fechado, sem transmitir).
 */
export function sefazTrustedAuthorities(encoded: string | undefined): string[] | undefined | null {
  if (!encoded) return undefined;
  const extra = Buffer.from(encoded, "base64").toString("utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  return extra?.length ? [...rootCertificates, ...extra] : null;
}
