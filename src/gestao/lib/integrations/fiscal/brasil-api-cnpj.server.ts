import "server-only";
import { isValidCnpj, onlyDigits } from "./tax-id";

/**
 * Consulta de CNPJ na base pública da Receita Federal, pelo serviço aberto BrasilAPI (sem chave, sem cadastro).
 *
 * Regras deste arquivo:
 *  - só CNPJ (dado público de empresa) sai daqui; CPF NUNCA é enviado a serviço externo, por nenhum caminho;
 *  - só é consultado um CNPJ com os dois dígitos verificadores certos, e ele entra na URL só como 14 números;
 *  - a resposta tem limite de tempo (6 s, contando a leitura) e de tamanho; redirecionamento não é seguido;
 *  - nada do que o serviço responde é repassado cru: cada campo é conferido, limpo e cortado; erro vira só um motivo;
 *  - o resultado fica em memória por 24 h (falha nunca é guardada), para não repetir a consulta a cada tecla;
 *  - nada é escrito em log.
 * A emissão de nota NUNCA depende desta consulta: quem chama trata "unavailable" como "preencha à mão e siga".
 */

export const BRASIL_API_CNPJ_URL = "https://brasilapi.com.br/api/cnpj/v1/";
/** Reserva: mesma base pública da Receita, mesmo formato de resposta. Usada quando a primeira recusa, cai ou demora. */
export const MINHA_RECEITA_CNPJ_URL = "https://minhareceita.org/";
export const CNPJ_LOOKUP_SOURCES = [BRASIL_API_CNPJ_URL, MINHA_RECEITA_CNPJ_URL] as const;
export const CNPJ_LOOKUP_TIMEOUT_MS = 6_000;
export const CNPJ_LOOKUP_MAX_BYTES = 256 * 1024;
export const CNPJ_LOOKUP_CACHE_MS = 24 * 60 * 60 * 1000;
/** "Não encontrado" vale por menos tempo: empresa recém-aberta aparece na base em poucos dias. */
export const CNPJ_LOOKUP_MISS_CACHE_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

export type CnpjCompany = {
  /** 14 números. */
  cnpj: string;
  /** Razão social. */
  name: string;
  /** Nome fantasia, quando a empresa tem. */
  tradeName: string | null;
  /** Situação cadastral como a Receita escreve: "ATIVA", "BAIXADA", "INAPTA", "SUSPENSA", "NULA". */
  registrationStatus: string | null;
  /** true só quando a situação é ATIVA; null quando a base não informou a situação. */
  registrationOk: boolean | null;
  /** "Rua, número - bairro, CEP 00000-000", com o que a base tiver. */
  address: string | null;
  city: string | null;
  /** Sigla do estado (UF). */
  state: string | null;
};
export type CnpjLookupFailure = "timeout" | "network" | "http" | "too_large" | "invalid_response" | "invalid_request";
export type CnpjLookupResult =
  | { state: "found"; company: CnpjCompany }
  /** A base respondeu que não conhece este CNPJ. */
  | { state: "not_found" }
  /** Não deu para saber agora. reason é só para teste e diagnóstico: nunca texto do serviço. */
  | { state: "unavailable"; reason: CnpjLookupFailure };

export type CnpjLookupOptions = {
  /** Só para teste: o fetch a usar (padrão: o global). */
  fetchImpl?: typeof fetch;
  /** Bases a consultar, na ordem. Padrão: todas (CNPJ_LOOKUP_SOURCES); com fetchImpl injetado e sem esta opção, só a primeira. */
  sources?: readonly string[];
  /** Só para teste: relógio do cache. */
  now?: () => number;
  timeoutMs?: number;
};

const cache = new Map<string, { expiresAt: number; result: Exclude<CnpjLookupResult, { state: "unavailable" }> }>();
const inflight = new Map<string, Promise<CnpjLookupResult>>();
/** Só para teste. */
export function clearCnpjLookupCache() { cache.clear(); inflight.clear(); }

/** Texto de uma linha, sem caractere de controle, cortado; qualquer outra coisa vira null. Número só vale onde é esperado (numeric). */
function clean(value: unknown, max: number, numeric = false): string | null {
  const text = numeric && typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value : "";
  const out = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return out || null;
}

function companyFrom(payload: unknown, cnpj: string): CnpjCompany | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const row = payload as Record<string, unknown>;
  const name = clean(row.razao_social, 150);
  // Sem razão social, ou com o CNPJ de OUTRA empresa na resposta, nada é aproveitado.
  if (!name || name.length < 2) return null;
  if (row.cnpj !== undefined && row.cnpj !== null && onlyDigits(String(row.cnpj)) !== cnpj) return null;
  const status = clean(row.descricao_situacao_cadastral, 40)?.toUpperCase() ?? null;
  const street = clean(row.logradouro, 120);
  const number = clean(row.numero, 20, true);
  const district = clean(row.bairro, 80);
  // CEP que chega como número perde o zero da frente (São Paulo começa com 0): ele volta aqui.
  const cepDigits = onlyDigits(clean(row.cep, 12, true) ?? "");
  const cep = typeof row.cep === "number" && cepDigits.length === 7 ? `0${cepDigits}` : cepDigits;
  const place = [[street, number].filter(Boolean).join(", "), district].filter(Boolean).join(" - ");
  const address = [place, /^\d{8}$/.test(cep) ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : ""].filter(Boolean).join(", ");
  // Só a sigla de duas letras; texto maior não é cortado para "parecer" uma sigla.
  const state = clean(row.uf, 10)?.toUpperCase() ?? null;
  return {
    cnpj, name, tradeName: clean(row.nome_fantasia, 150), registrationStatus: status, registrationOk: status === null ? null : status === "ATIVA",
    address: address || null, city: clean(row.municipio, 80), state: state && /^[A-Z]{2}$/.test(state) ? state : null,
  };
}

/** Lê o corpo até o limite de tamanho; null quando passa do limite. */
async function limitedText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!response.body) {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") > maxBytes ? null : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => undefined); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function requestFrom(base: string, cnpj: string, options: CnpjLookupOptions): Promise<CnpjLookupResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? CNPJ_LOOKUP_TIMEOUT_MS);
  try {
    const response = await (options.fetchImpl ?? fetch)(`${base}${cnpj}`, {
      method: "GET", headers: { Accept: "application/json" }, signal: controller.signal, redirect: "error", cache: "no-store",
    });
    // 404 = a base não conhece o CNPJ; 400 = a base não aceitou o número. Nos dois casos não há empresa a mostrar.
    if (response.status === 404 || response.status === 400) { await response.body?.cancel().catch(() => undefined); return { state: "not_found" }; }
    if (response.status !== 200) { await response.body?.cancel().catch(() => undefined); return { state: "unavailable", reason: "http" }; }
    const text = await limitedText(response, CNPJ_LOOKUP_MAX_BYTES);
    if (text === null) return { state: "unavailable", reason: "too_large" };
    let payload: unknown;
    try { payload = JSON.parse(text); } catch { return { state: "unavailable", reason: "invalid_response" }; }
    const company = companyFrom(payload, cnpj);
    return company ? { state: "found", company } : { state: "unavailable", reason: "invalid_response" };
  } catch {
    // O erro em si (endereço, texto do serviço) nunca sai daqui.
    return { state: "unavailable", reason: timedOut ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

/** Tenta cada base na ordem; só passa para a próxima quando a anterior não respondeu (recusa, erro, demora). */
async function request(cnpj: string, options: CnpjLookupOptions): Promise<CnpjLookupResult> {
  let last: CnpjLookupResult = { state: "unavailable", reason: "network" };
  const sources = options.sources ?? (options.fetchImpl ? [BRASIL_API_CNPJ_URL] : CNPJ_LOOKUP_SOURCES);
  for (const base of sources) {
    last = await requestFrom(base, cnpj, options);
    if (last.state !== "unavailable") return last;
  }
  return last;
}

/**
 * Dados públicos de uma empresa pelo CNPJ (14 números, sem máscara). Nunca lança: devolve a empresa, "não
 * encontrada" ou "não deu para saber agora".
 */
export async function lookupCnpj(cnpjInput: string, options: CnpjLookupOptions = {}): Promise<CnpjLookupResult> {
  if (typeof cnpjInput !== "string" || !isValidCnpj(cnpjInput)) return { state: "unavailable", reason: "invalid_request" };
  const cnpj = cnpjInput;
  const now = (options.now ?? Date.now)();
  const cached = cache.get(cnpj);
  if (cached && cached.expiresAt > now) return cached.result;
  if (cached) cache.delete(cnpj);
  const running = inflight.get(cnpj);
  if (running) return running;
  const pending = request(cnpj, options).then(result => {
    if (result.state !== "unavailable") {
      cache.delete(cnpj);
      cache.set(cnpj, { expiresAt: now + (result.state === "found" ? CNPJ_LOOKUP_CACHE_MS : CNPJ_LOOKUP_MISS_CACHE_MS), result });
      while (cache.size > CACHE_MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    }
    return result;
  }).finally(() => { inflight.delete(cnpj); });
  inflight.set(cnpj, pending);
  return pending;
}
