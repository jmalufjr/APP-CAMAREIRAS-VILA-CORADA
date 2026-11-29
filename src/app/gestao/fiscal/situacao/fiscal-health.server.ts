import "server-only";
import { X509Certificate } from "node:crypto";
import forge from "node-forge";
import { nfceStartDate } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import { isValidCnpj } from "@/gestao/lib/integrations/fiscal/fiscal-company.server";
import { getDfeSourceStatuses } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { FISCAL_ENV, NFCE_DEFAULTS, type FiscalHealth, type NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { calendarDay, dayKey, maskTaxDocument } from "../fiscal-format";

/**
 * Situação da área fiscal para a tela: certificado, chaves ligadas e o que falta configurar.
 * Só lê variáveis de ambiente e o próprio certificado; nunca devolve valor de segredo, só "presente/ausente",
 * datas de validade e o nome do titular com o documento mascarado. Não acessa a rede.
 */

type Env = Readonly<Record<string, string | undefined>>;
export type CertificateSummary = FiscalHealth["certificate"] & {
  /** Nome do titular com o CNPJ/CPF mascarado, pronto para a tela. */
  holder: string | null;
};
export type FiscalHealthView = Omit<FiscalHealth, "certificate"> & { certificate: CertificateSummary };

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRING_DAYS = 30;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function maskedHolder(subject: string): string | null {
  const name = subject.split(/\r?\n/).map(line => line.trim()).find(line => line.startsWith("CN="))?.slice(3).trim();
  if (!name) return null;
  const document = /(\d{14}|\d{11})(?!\d)/.exec(name)?.[1] ?? null;
  const label = name.replace(/[:\s-]*(\d{14}|\d{11})(?!\d)/, "").trim();
  return document ? `${label || "Titular"} · ${document.length === 14 ? "CNPJ" : "CPF"} ${maskTaxDocument(document)}` : label;
}

/** Abre o certificado configurado e devolve só validade, titular mascarado e se ele é da empresa cadastrada. */
export function readCertificate(env: Env = process.env, now: Date = new Date()): CertificateSummary {
  const empty = { holderMatches: null, validFrom: null, validTo: null, daysLeft: null, holder: null };
  const encoded = env[FISCAL_ENV.certificatePfx];
  const passphrase = env[FISCAL_ENV.certificatePassphrase];
  if (!encoded || !passphrase) return { state: "missing", ...empty };
  if (!BASE64.test(encoded)) return { state: "invalid", ...empty };
  const pfx = Buffer.from(encoded, "base64");
  if (pfx.length < 1000 || pfx.length > 48_000) return { state: "invalid", ...empty };
  try {
    const store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), false, passphrase);
    const bags = store.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
    const certificates = bags.flatMap(bag => bag.cert ? [new X509Certificate(forge.pki.certificateToPem(bag.cert))] : []);
    if (!certificates.length) return { state: "invalid", ...empty };
    const cnpj = env[FISCAL_ENV.companyCnpj] ?? "";
    const company = isValidCnpj(cnpj) ? cnpj : null;
    // O certificado da empresa é o que traz o CNPJ no titular; sem CNPJ configurado, o primeiro que não é de autoridade.
    const own = (company ? certificates.find(certificate => certificate.subject.includes(company)) : undefined)
      ?? certificates.find(certificate => !certificate.ca) ?? certificates[0];
    const from = Date.parse(own.validFrom);
    const to = Date.parse(own.validTo);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return { state: "invalid", ...empty };
    const daysLeft = Math.floor((to - now.getTime()) / DAY_MS);
    return {
      state: to <= now.getTime() ? "expired" : from > now.getTime() ? "invalid" : daysLeft < EXPIRING_DAYS ? "expiring" : "ok",
      holderMatches: company ? own.subject.includes(company) : null,
      validFrom: new Date(from).toISOString(),
      validTo: new Date(to).toISOString(),
      daysLeft: Math.max(0, daysLeft),
      holder: maskedHolder(own.subject),
    };
  } catch {
    return { state: "invalid", ...empty };
  } finally {
    pfx.fill(0);
  }
}

const keyPresent = (value: string | undefined) => Buffer.from(value ?? "", "base64").length === 32;

function nfceEnvironment(env: Env): NfceEnvironment | null {
  const value = env[FISCAL_ENV.nfceEnvironment];
  return value === "homologation" || value === "production" ? value : null;
}

function emitterConfigured(env: Env): boolean {
  try {
    const emitter = JSON.parse(env[FISCAL_ENV.nfceEmitterJson] ?? "") as Record<string, unknown>;
    return !!emitter && typeof emitter === "object" && !Array.isArray(emitter)
      && ["xNome", "xLgr", "nro", "xBairro", "cMun", "xMun", "UF", "CEP", "IE", "CRT"]
        .every(field => (typeof emitter[field] === "string" || typeof emitter[field] === "number") && String(emitter[field]).trim() !== "");
  } catch {
    return false;
  }
}

/** O código de segurança só é exigido no modelo antigo de QR Code ("2"); no atual ("3") conta como presente. */
function cscConfigured(env: Env, environment: NfceEnvironment | null): boolean {
  if ((env[FISCAL_ENV.nfceQrVersion] ?? NFCE_DEFAULTS.qrVersion) !== "2") return true;
  const suffix = environment === "production" ? "_PRODUCTION" : "_HOMOLOGATION";
  const pairs: Array<[string | undefined, string | undefined]> = [
    [env[`${FISCAL_ENV.nfceCsc}${suffix}`], env[`${FISCAL_ENV.nfceCscId}${suffix}`]],
    [env[FISCAL_ENV.nfceCsc], env[FISCAL_ENV.nfceCscId]],
  ];
  if (environment !== "production") pairs.push([env.NFCE_HOMOLOGATION_CSC, env.NFCE_HOMOLOGATION_CSC_ID]);
  return pairs.some(([code, id]) => !!code && !!id);
}

/** Tudo o que depende só de configuração (sem banco e sem rede). Separado para poder ser testado. */
export function fiscalConfigurationHealth(env: Env = process.env, now: Date = new Date()): Omit<FiscalHealthView, "sources"> {
  const certificate = readCertificate(env, now);
  const environment = nfceEnvironment(env);
  const switches: FiscalHealth["switches"] = {
    nfseIssuance: env[FISCAL_ENV.nfseIssuanceEnabled] === "true",
    nfceIssuance: env[FISCAL_ENV.nfceIssuanceEnabled] === "true",
    nfceEnvironment: environment,
    nfseCollection: env[FISCAL_ENV.adnSyncEnabled] === "true",
    dfeCollection: env[FISCAL_ENV.dfeSyncEnabled] === "true",
    nfeAcknowledgement: env[FISCAL_ENV.nfeAcknowledgementEnabled] === "true",
  };
  const configured: FiscalHealth["configured"] = {
    companyCnpj: isValidCnpj(env[FISCAL_ENV.companyCnpj] ?? ""),
    issuanceKey: keyPresent(env[FISCAL_ENV.issuanceKey]),
    archiveKey: keyPresent(env[FISCAL_ENV.archiveKey]),
    cronSecret: !!env[FISCAL_ENV.cronSecret],
    nfceEmitter: emitterConfigured(env),
    nfceCsc: cscConfigured(env, environment),
  };
  const issuing = switches.nfseIssuance || switches.nfceIssuance;
  const collecting = switches.nfseCollection || switches.dfeCollection;
  const validTo = certificate.validTo ? calendarDay(dayKey(certificate.validTo)) : null;
  const problems: string[] = [];
  if (certificate.state === "missing") problems.push("O certificado digital da empresa não está instalado no servidor. Sem ele não é possível emitir nem buscar notas.");
  if (certificate.state === "invalid") problems.push("O certificado digital instalado não pôde ser lido. Confira o arquivo e a senha com quem cuida do servidor.");
  if (certificate.state === "expired") problems.push(`O certificado digital venceu${validTo ? ` em ${validTo}` : ""}. É preciso renovar para voltar a emitir e a buscar notas.`);
  if (certificate.state === "expiring") problems.push(`O certificado digital vence em ${certificate.daysLeft} ${certificate.daysLeft === 1 ? "dia" : "dias"}${validTo ? ` (${validTo})` : ""}. Renove antes para a emissão não parar.`);
  if (certificate.holderMatches === false) problems.push("O certificado instalado não pertence à empresa cadastrada. A SEFAZ recusaria as notas.");
  if (!configured.companyCnpj) problems.push("O CNPJ da empresa não está cadastrado no servidor.");
  if (issuing && !configured.issuanceKey) problems.push("Falta no servidor a chave que protege as notas emitidas. A emissão fica parada até ela ser cadastrada.");
  if (collecting && !configured.archiveKey) problems.push("Falta no servidor a chave que protege as notas recebidas. A busca de notas fica parada até ela ser cadastrada.");
  if (switches.nfceIssuance && !environment) problems.push("A nota de consumo está ligada, mas falta definir se ela sai em teste ou em produção. Enquanto isso, nada é enviado.");
  if (switches.nfceIssuance && !configured.nfceEmitter) problems.push("Faltam os dados da empresa (endereço e inscrição estadual) usados na nota de consumo.");
  if (switches.nfceIssuance && !configured.nfceCsc) problems.push("Falta o código de segurança da nota de consumo fornecido pela SEFAZ.");
  // Nota de consumo de verdade: duas decisões da contabilidade têm de estar escritas no servidor antes da primeira nota.
  if (switches.nfceIssuance && environment === "production" && !nfceStartDate(env))
    problems.push("Falta a data de início da nota de consumo. Conta paga antes desse dia aparece como conta antiga, para conferir antes de emitir; sem a data, nenhuma nota de consumo é emitida.");
  if (switches.nfceIssuance && environment === "production" && !["excluded", "voutro"].includes((env[FISCAL_ENV.nfceServiceFeeMode] ?? "").trim()))
    problems.push("Falta decidir com a contabilidade como a taxa de serviço sai na nota de consumo (fora da nota ou dentro dela). Sem essa decisão, nenhuma nota de consumo é emitida.");
  if (collecting && !configured.cronSecret) problems.push("A atualização automática diária não está configurada. As notas recebidas só chegam quando alguém clica em \"Atualizar agora\".");
  return { checkedAt: now.toISOString(), certificate, switches, configured, problems };
}

/** Situação completa: configuração + última coleta de cada fonte. */
export async function getFiscalHealth(now: Date = new Date()): Promise<FiscalHealthView> {
  return { ...fiscalConfigurationHealth(process.env, now), sources: await getDfeSourceStatuses(now) };
}
