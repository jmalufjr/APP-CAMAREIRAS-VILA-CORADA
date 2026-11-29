import "server-only";
import { isValidCnpj } from "./fiscal-company.server";
import type { NfceCertificate, NfceConfiguration, NfceEmitter, NfceQrConfig } from "./nfce/types";
import { nfceEmitterProblems } from "./nfce/xml";
import { nfceStartDate } from "./consumption-note-routing";
import { FISCAL_ENV, NFCE_DEFAULTS, type NfceEnvironment, type NfceServiceFeeMode } from "./notes-contract";

/**
 * Configuração da nota de consumo (NFC-e), lida só de variáveis de servidor. Falha fechado: qualquer valor ausente
 * ou fora do formato vira uma frase em "problems" e a emissão não acontece. Nenhum valor é devolvido em mensagem
 * nem registrado em log; as mensagens citam só o NOME da variável.
 */
type Env = Record<string, string | undefined>;
export type NfceConfigurationRead =
  | { ok: true; configuration: NfceConfiguration }
  | { ok: false; environment: NfceEnvironment | null; problems: string[] };

/** A emissão real só acontece com esta chave exatamente em "true". */
export function nfceIssuanceEnabled(env: Env = process.env): boolean {
  return env[FISCAL_ENV.nfceIssuanceEnabled] === "true";
}

/** Ambiente configurado para EMITIR. Ausente ou diferente dos dois valores aceitos = desligado (null). */
export function nfceIssuanceEnvironment(env: Env = process.env): NfceEnvironment | null {
  const value = env[FISCAL_ENV.nfceEnvironment];
  return value === "homologation" || value === "production" ? value : null;
}

const clean = (value: unknown) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
const digits = (value: unknown) => (typeof value === "string" || typeof value === "number") ? String(value).replace(/\D/g, "") : "";

/** Lê e confere o JSON do emitente. Devolve os campos prontos ou a lista do que está errado. */
export function parseNfceEmitter(json: string | undefined, cnpj: string): { emitter: NfceEmitter | null; problems: string[] } {
  const name = FISCAL_ENV.nfceEmitterJson;
  if (!json?.trim()) return { emitter: null, problems: [`Faltam os dados da empresa para a nota de consumo (${name}).`] };
  let raw: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    raw = parsed as Record<string, unknown>;
  } catch {
    return { emitter: null, problems: [`Os dados da empresa para a nota de consumo não estão em formato válido (${name}).`] };
  }
  const problems: string[] = [];
  const text = (field: string, label: string, min: number, max: number) => {
    const value = clean(raw[field]);
    if (value.length < min || value.length > max) problems.push(`Dados da empresa: confira ${label} (campo ${field} de ${name}).`);
    return value;
  };
  const xNome = text("xNome", "a razão social", 2, 60);
  const xFant = text("xFant", "o nome fantasia", 1, 60);
  const xLgr = text("xLgr", "o endereço (rua)", 2, 60);
  const nro = text("nro", "o número do endereço", 1, 60);
  const xBairro = text("xBairro", "o bairro", 2, 60);
  const xMun = text("xMun", "o nome do município", 2, 60);
  const cMun = digits(raw.cMun);
  const UF = clean(raw.UF).toUpperCase();
  // Esta emissão é só do Rio Grande do Norte (cUF 24, autorizador SVRS): outro estado não pode passar em silêncio.
  if (UF !== "RN") problems.push(`Dados da empresa: o estado precisa ser RN (campo UF de ${name}).`);
  if (!/^24\d{5}$/.test(cMun)) problems.push(`Dados da empresa: confira o código do município, com 7 números e começando por 24 (campo cMun de ${name}).`);
  const CEP = digits(raw.CEP);
  if (!/^\d{8}$/.test(CEP)) problems.push(`Dados da empresa: confira o CEP, com 8 números (campo CEP de ${name}).`);
  const IE = digits(raw.IE);
  if (!/^\d{2,14}$/.test(IE)) problems.push(`Dados da empresa: confira a inscrição estadual (campo IE de ${name}).`);
  const CRT = clean(typeof raw.CRT === "number" ? String(raw.CRT) : raw.CRT);
  // O núcleo da NFC-e só monta os grupos de imposto do Simples Nacional (1) e do MEI (4).
  if (CRT !== "1" && CRT !== "4") problems.push(`Dados da empresa: o regime tributário precisa ser 1 (Simples Nacional) ou 4 (MEI) (campo CRT de ${name}).`);
  const fone = raw.fone === undefined || raw.fone === null || raw.fone === "" ? undefined : digits(raw.fone);
  if (fone !== undefined && !/^\d{6,14}$/.test(fone)) problems.push(`Dados da empresa: confira o telefone, só números (campo fone de ${name}).`);
  if (problems.length) return { emitter: null, problems };
  const emitter: NfceEmitter = { cnpj, xNome, xFant, xLgr, nro, xBairro, cMun, xMun, UF, CEP, IE, CRT, ...(fone ? { fone } : {}) };
  // Última conferência com as MESMAS regras de quem monta a nota: o que passa aqui não pode falhar só na hora de emitir.
  // (O CNPJ é conferido à parte, por quem chama.)
  const remaining = nfceEmitterProblems(emitter).filter(problem => !problem.startsWith("CNPJ"));
  if (remaining.length) return { emitter: null, problems: remaining.map(problem => `Dados da empresa: ${problem} (${name})`) };
  return { emitter, problems };
}

/** Código do QR (CSC) do ambiente pedido: nome com sufixo do ambiente; depois os nomes antigos; por fim o nome sem sufixo. */
function cscFor(environment: NfceEnvironment, env: Env): { csc: string; cscId: string } | null {
  const suffix = environment === "homologation" ? "HOMOLOGATION" : "PRODUCTION";
  const pairs: [string | undefined, string | undefined][] = [
    [env[`${FISCAL_ENV.nfceCsc}_${suffix}`], env[`${FISCAL_ENV.nfceCscId}_${suffix}`]],
    ...(environment === "homologation" ? [[env.NFCE_HOMOLOGATION_CSC, env.NFCE_HOMOLOGATION_CSC_ID] as [string | undefined, string | undefined]] : []),
    [env[FISCAL_ENV.nfceCsc], env[FISCAL_ENV.nfceCscId]],
  ];
  for (const [csc, cscId] of pairs) {
    if (!csc && !cscId) continue;
    // O código é usado byte a byte; aqui só se confere o formato, sem alterar.
    if (!csc || !cscId || !/^[A-Za-z0-9-]{16,64}$/.test(csc) || !/^\d{1,6}$/.test(cscId) || Number(cscId) === 0) return null;
    return { csc, cscId: String(Number(cscId)) };
  }
  return null;
}

/** true quando o CSC do ambiente configurado existe e tem formato válido (para a tela de Situação). */
export function nfceCscConfigured(env: Env = process.env): boolean {
  const environment = nfceIssuanceEnvironment(env);
  return !!environment && cscFor(environment, env) !== null;
}

/**
 * Configuração completa e conferida para emitir, ou tudo o que falta. Não olha a chave liga/desliga
 * (nfceIssuanceEnabled) nem o certificado (loadNfceCertificate): quem emite confere os três.
 */
export function readNfceConfiguration(env: Env = process.env): NfceConfigurationRead {
  const problems: string[] = [];
  const environment = nfceIssuanceEnvironment(env);
  if (!environment) problems.push(`Falta escolher o ambiente da nota de consumo: teste ou produção (${FISCAL_ENV.nfceEnvironment}).`);

  const cnpj = env[FISCAL_ENV.companyCnpj] ?? "";
  const cnpjValid = isValidCnpj(cnpj);
  if (!cnpjValid) problems.push(`Falta o CNPJ da empresa, ou ele está incorreto (${FISCAL_ENV.companyCnpj}).`);
  const parsedEmitter = parseNfceEmitter(env[FISCAL_ENV.nfceEmitterJson], cnpj);
  problems.push(...parsedEmitter.problems);

  const seriesText = env[FISCAL_ENV.nfceSeries]?.trim() || String(NFCE_DEFAULTS.series);
  const series = Number(seriesText);
  // De 890 a 999 a série é reservada e a SEFAZ recusa.
  if (!/^\d{1,3}$/.test(seriesText) || series < 1 || series > 889)
    problems.push(`A série da nota de consumo precisa ser um número de 1 a 889 (${FISCAL_ENV.nfceSeries}).`);

  const feeText = env[FISCAL_ENV.nfceServiceFeeMode]?.trim();
  const serviceFeeMode = (feeText || NFCE_DEFAULTS.serviceFeeMode) as NfceServiceFeeMode;
  if (serviceFeeMode !== "excluded" && serviceFeeMode !== "voutro")
    problems.push(`O tratamento da taxa de serviço precisa ser "excluded" ou "voutro" (${FISCAL_ENV.nfceServiceFeeMode}).`);
  // Em produção não há padrão silencioso: como a taxa de serviço sai na nota é decisão da contabilidade, escrita no servidor.
  else if (environment === "production" && !feeText)
    problems.push(`Falta decidir com a contabilidade como a taxa de serviço sai na nota de consumo: fora da nota ("excluded") ou dentro dela ("voutro") (${FISCAL_ENV.nfceServiceFeeMode}).`);

  // A data de início não manda mais consumo para a nota de hospedagem. Ela continua pedida em produção porque marca
  // as contas antigas: a tela avisa "conta antiga: confira antes de emitir" e reconhece o consumo de nota antiga.
  if (environment === "production" && !nfceStartDate(env))
    problems.push(`Falta a data de início da nota de consumo, no formato AAAA-MM-DD. Conta paga antes desse dia aparece como conta antiga, para conferir antes de emitir (${FISCAL_ENV.nfceStartDate}).`);

  const urlChave = (env[FISCAL_ENV.nfceUrlChave]?.trim() || NFCE_DEFAULTS.urlChave).replace(/^https?:\/\//i, "");
  if (!/^[A-Za-z0-9.-]+(\/[A-Za-z0-9._~/-]*)?$/.test(urlChave) || urlChave.length > 85)
    problems.push(`O endereço de consulta da nota pela chave está em formato inválido (${FISCAL_ENV.nfceUrlChave}).`);
  const urlQr = env[FISCAL_ENV.nfceUrlQr]?.trim() || NFCE_DEFAULTS.urlQr;
  if (!/^https?:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~/-]*)?$/.test(urlQr) || urlQr.length > 200)
    problems.push(`O endereço do QR Code da nota está em formato inválido (${FISCAL_ENV.nfceUrlQr}).`);

  const qrVersion = env[FISCAL_ENV.nfceQrVersion]?.trim() || NFCE_DEFAULTS.qrVersion;
  let qr: NfceQrConfig | null = null;
  if (qrVersion === "3") qr = { version: "3", urlQr };
  else if (qrVersion === "2") {
    const csc = environment ? cscFor(environment, env) : null;
    if (csc) qr = { version: "2", urlQr, ...csc };
    else if (environment) {
      const suffix = environment === "homologation" ? "HOMOLOGATION" : "PRODUCTION";
      problems.push(`Falta o código de segurança do QR Code deste ambiente, ou ele está em formato inválido (${FISCAL_ENV.nfceCsc}_${suffix} e ${FISCAL_ENV.nfceCscId}_${suffix}).`);
    }
  } else problems.push(`A versão do QR Code precisa ser 2 ou 3 (${FISCAL_ENV.nfceQrVersion}).`);

  if (problems.length || !environment || !parsedEmitter.emitter || !qr) return { ok: false, environment, problems };
  return { ok: true, configuration: { environment, series, emitter: parsedEmitter.emitter, qr, urlChave, serviceFeeMode } };
}

/**
 * Certificado A1 em memória (o mesmo e-CNPJ da nota de hospedagem). Quem chama zera o buffer ao terminar
 * (certificate.pfx.fill(0)). Erros: CERTIFICATE_MISSING, CERTIFICATE_INVALID, FISCAL_ENVIRONMENT_UNCONFIGURED.
 */
export function loadNfceCertificate(env: Env = process.env): NfceCertificate {
  const encoded = env[FISCAL_ENV.certificatePfx];
  const passphrase = env[FISCAL_ENV.certificatePassphrase];
  if (!encoded || !passphrase) throw new Error("CERTIFICATE_MISSING");
  const cnpj = env[FISCAL_ENV.companyCnpj] ?? "";
  if (!isValidCnpj(cnpj)) throw new Error("FISCAL_ENVIRONMENT_UNCONFIGURED");
  const pfx = Buffer.from(encoded, "base64");
  if (pfx.length < 1000 || pfx.length > 48000) { pfx.fill(0); throw new Error("CERTIFICATE_INVALID"); }
  return { pfx, passphrase, cnpj };
}

/** Tudo o que impede emitir agora, em frases para a tela. Lista vazia = pode emitir. */
export function nfceIssuanceProblems(env: Env = process.env): string[] {
  const problems: string[] = [];
  if (!nfceIssuanceEnabled(env)) problems.push("A emissão de notas de consumo ainda não foi ligada no servidor.");
  const configuration = readNfceConfiguration(env);
  if (!configuration.ok) problems.push(...configuration.problems);
  if (!env[FISCAL_ENV.certificatePfx] || !env[FISCAL_ENV.certificatePassphrase]) problems.push("Falta o certificado digital da empresa no servidor.");
  if (Buffer.from(env[FISCAL_ENV.issuanceKey] ?? "", "base64").length !== 32) problems.push("Falta a chave que protege as notas guardadas no servidor.");
  return problems;
}
