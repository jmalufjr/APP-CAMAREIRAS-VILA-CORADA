import {
  FISCAL_SOURCE_LABELS, type DfeRunStatus, type DfeSourceStatus, type FiscalCertificateState, type FiscalCollectionSource, type FiscalHealth,
  type NfceEnvironment,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
import { count, dateOnly, dateTime, elapsed, plural, remaining } from "../fiscal-format";
import type { Tone } from "../fiscal-ui";

/** Regras puras da seção "Situação": frases simples para o estado de cada fonte e para o resultado dos botões. */

const RUN_LABELS: Record<DfeRunStatus, { label: string; tone: Tone }> = {
  ok: { label: "Atualizado, com notas novas", tone: "ok" },
  empty: { label: "Atualizado, sem notas novas", tone: "ok" },
  partial: { label: "Atualizado em parte", tone: "warn" },
  blocked: { label: "Aguardando o intervalo da SEFAZ", tone: "warn" },
  failed: { label: "A última tentativa falhou", tone: "bad" },
};

export type SourceView = {
  source: FiscalCollectionSource;
  label: string;
  /** Selo do cartão. */
  status: { label: string; tone: Tone };
  lastChecked: string;
  result: string;
  next: string;
};

/** Frases do cartão de uma fonte. "enabled" = a chave que liga a busca dessa fonte está ligada. */
export function describeSource(status: DfeSourceStatus, enabled: boolean, now: Date = new Date()): SourceView {
  const base = { source: status.source, label: status.label || FISCAL_SOURCE_LABELS[status.source] };
  if (!status.available) return { ...base, status: { label: "Consulta indisponível", tone: "neutral" },
    lastChecked: "Não foi possível consultar", result: "—", next: "—" };
  const run = status.lastStatus ? RUN_LABELS[status.lastStatus] : null;
  const lastChecked = status.lastCheckedAt ? `${dateTime(status.lastCheckedAt)} (${elapsed(status.lastCheckedAt, now)})` : "Nunca";
  const wait = remaining(status.nextAllowedAt, now);
  const next = !enabled ? "Busca desligada"
    : status.running ? "Em andamento agora"
    : wait ? `${wait} (a SEFAZ pede cerca de uma hora entre as buscas)`
    : "Liberada agora";
  const pill = !enabled ? { label: "Desligada", tone: "neutral" as Tone }
    : status.running ? { label: "Atualizando agora", tone: "warn" as Tone }
    : !status.lastCheckedAt ? { label: "Ainda não buscou", tone: "warn" as Tone }
    : run ?? { label: "Atualizado", tone: "ok" as Tone };
  return { ...base, status: pill, lastChecked, result: run?.label ?? (status.lastCheckedAt ? "Concluída" : "—"), next };
}

/** Última vez que alguma fonte foi atualizada, entre as ligadas. */
export function latestCollection(statuses: readonly DfeSourceStatus[]): string | null {
  return statuses.map(status => status.lastCheckedAt).filter((value): value is string => !!value && Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const SOURCES: readonly FiscalCollectionSource[] = ["nfse", "nfe", "cte"];
const OUTCOME_WORDS: Record<string, string> = {
  ok: "atualizado", imported: "atualizado", empty: "sem notas novas", partial: "atualizado em parte",
  blocked: "aguardando o intervalo da SEFAZ", running: "já estava em andamento", failed: "não conseguiu atualizar",
  disabled: "busca desligada", skipped: "não era hora de buscar", unconfigured: "falta configurar",
};

export type CollectionLine = { label: string; text: string; tone: Tone };

/**
 * Resumo por fonte devolvido por POST /gestao/api/fiscal/coletar, em frases. Aceita a lista em "sources",
 * "results" ou "summary" (lista ou objeto por fonte); o que não for reconhecido é ignorado, nunca mostrado cru.
 */
export function collectionLines(data: unknown): CollectionLine[] {
  if (!isObject(data)) return [];
  const container = data.sources ?? data.results ?? data.summary ?? data.fontes;
  const entries: Array<[string, Raw]> = Array.isArray(container)
    ? container.filter(isObject).map(item => [String(item.source ?? item.fonte ?? ""), item] as [string, Raw])
    : isObject(container) ? Object.entries(container).filter((entry): entry is [string, Raw] => isObject(entry[1])) : [];
  return entries.flatMap(([name, item]) => {
    const source = SOURCES.find(candidate => candidate === name.toLowerCase());
    if (!source) return [];
    const outcome = String(item.status ?? item.state ?? item.outcome ?? item.reason ?? "").toLowerCase();
    const documents = [item.documents, item.count, item.imported, item.inserted].find(value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0) as number | undefined;
    const message = typeof item.message === "string" && item.message.trim() && item.message.length <= 300 ? item.message.trim() : null;
    const words = OUTCOME_WORDS[outcome] ?? (item.ok === false ? OUTCOME_WORDS.failed : "concluído");
    const tone: Tone = outcome === "failed" || item.ok === false ? "bad" : outcome === "blocked" || outcome === "partial" || outcome === "running" ? "warn" : "ok";
    return [{ label: FISCAL_SOURCE_LABELS[source], tone,
      text: message ?? `${words[0].toUpperCase()}${words.slice(1)}${documents ? ` · ${plural(documents, "documento novo", "documentos novos")}` : ""}` }];
  });
}

/** true quando o teste da nota de hospedagem foi feito no endereço de produção do portal (o da emissão de verdade). */
export function lodgingProbeIsProduction(data: unknown): boolean {
  return isObject(data) && data.environment === "production";
}

/**
 * Resultado do teste de conexão da nota de hospedagem (rota já existente, que responde {environment, transport}).
 * Enquanto a rota testar o ambiente de testes do portal, a frase diz isso com todas as letras: o resultado não
 * garante o endereço de produção, onde a nota é emitida. Sem a informação do ambiente, vale o caso mais cauteloso.
 */
export function lodgingProbeLine(data: unknown): CollectionLine {
  const transport = isObject(data) ? String(data.transport ?? "") : "";
  const production = lodgingProbeIsProduction(data);
  const label = production ? "Nota de hospedagem (portal nacional)" : "Nota de hospedagem (portal nacional · ambiente de testes)";
  const place = production ? "O portal" : "O ambiente de testes do portal";
  if (transport === "transport_verified") return { label, tone: "ok", text: production ? "Conexão funcionando com o certificado instalado."
    : "O ambiente de testes do portal respondeu e aceitou o certificado instalado. Este teste não alcança o endereço usado na emissão de verdade." };
  if (transport === "credentials_missing") return { label, tone: "bad", text: "O certificado digital não está instalado no servidor." };
  if (transport === "credentials_invalid") return { label, tone: "bad", text: "O certificado instalado não pôde ser usado ou não é da empresa cadastrada." };
  if (transport === "transport_rejected") return { label, tone: "bad", text: `${place} respondeu, mas recusou o certificado.` };
  return { label, tone: "warn", text: `${place} não respondeu agora. Tente de novo em alguns minutos.` };
}

export type ActionOutcome = { title: string; tone: "ok" | "bad" | "warn"; lines: CollectionLine[]; note?: string };
const worstTone = (lines: readonly CollectionLine[]): ActionOutcome["tone"] =>
  lines.some(line => line.tone === "bad") ? "bad" : lines.some(line => line.tone === "warn") ? "warn" : "ok";

/** O que mostrar depois de "Atualizar agora" (POST /gestao/api/fiscal/coletar), tenha dado certo ou não. */
export function collectionOutcome(result: { ok: true; data: unknown } | { ok: false; message: string }): ActionOutcome {
  if (!result.ok) return { title: "A atualização não foi feita", tone: "bad", lines: [], note: result.message };
  const lines = collectionLines(result.data);
  const tone = worstTone(lines);
  return { title: tone === "ok" ? "Atualização concluída" : "Atualização concluída com avisos", tone, lines,
    note: lines.length ? undefined : "A busca foi feita. Os horários desta página já mostram o resultado." };
}

/** O que mostrar depois de "Testar conexão": uma linha por serviço e o que o teste alcança. */
export function probeOutcome(
  lodging: { ok: true; data: unknown } | { ok: false; message: string },
  consumption: { ok: true; data: unknown } | { ok: false; message: string },
): ActionOutcome {
  const lines: CollectionLine[] = [
    lodging.ok ? lodgingProbeLine(lodging.data) : { label: "Nota de hospedagem (portal nacional)", tone: "bad", text: lodging.message },
    consumption.ok ? consumptionProbeLine(consumption.data) : { label: "Nota de consumo (SEFAZ)", tone: "bad", text: consumption.message },
  ];
  const tone = worstTone(lines);
  const testOnly = lodging.ok && !lodgingProbeIsProduction(lodging.data);
  return {
    title: tone !== "ok" ? "Teste concluído com avisos" : testOnly ? "Os serviços testados responderam" : "Conexão funcionando", tone, lines,
    note: `O teste só confere se os serviços respondem. Ele não emite nem altera nenhuma nota.${testOnly
      ? " Na nota de hospedagem ele confere o ambiente de testes do portal nacional, não o endereço da emissão de verdade." : ""}`,
  };
}

/** Resultado da sonda do serviço de nota de consumo (GET /gestao/api/fiscal/nfce/status). */
export function consumptionProbeLine(data: unknown): CollectionLine {
  const body = isObject(data) && isObject(data.status) ? data.status : isObject(data) ? data : {};
  const state = String(body.state ?? "");
  const label = `Nota de consumo (SEFAZ)${body.environment === "homologation" ? " · ambiente de teste" : ""}`;
  if (state === "online") return { label, tone: "ok", text: "Serviço da SEFAZ no ar." };
  if (state === "paused") return { label, tone: "warn", text: "A SEFAZ avisou que o serviço está parado por um momento. Tente mais tarde." };
  if (state === "offline") return { label, tone: "bad", text: "A SEFAZ avisou que o serviço está fora do ar, sem previsão." };
  // O motivo vem pronto, em frase, de quem fez a sonda (ex.: certificado vencido, ou este servidor não reconheceu
  // o certificado de segurança da SEFAZ). Sem ele não dá para saber o que corrigir.
  const reason = typeof body.message === "string" && body.message.trim() && body.message.length <= 300 ? ` Motivo: ${body.message.trim()}` : "";
  if (state === "unconfigured") return { label, tone: "warn", text: `A nota de consumo ainda não está configurada neste servidor.${reason}` };
  return { label, tone: "warn", text: `A SEFAZ não respondeu agora. Tente de novo em alguns minutos.${reason}` };
}

// ---------------------------------------------------------------------------------------------------------------
// Painel de saúde: certificado, o que está ligado e a numeração da nota de consumo, em frases
// ---------------------------------------------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
type CertificateFacts = FiscalHealth["certificate"];

export type CertificateView = {
  /** Selo do cartão. */
  status: { label: string; tone: Tone };
  /** Cor do número grande e da barra. */
  tone: "ok" | "warn" | "bad";
  /** Dias restantes, já formatados; "—" quando o certificado não pôde ser lido. */
  days: string;
  daysLabel: string;
  /** Barra de validade: quanto resta do prazo total. null quando não há datas para medir. */
  meter: { value: number; max: number; text: string } | null;
  validFrom: string | null;
  validTo: string | null;
  /** Aviso do cartão: vencendo em menos de 30 dias, vencido, ausente ou ilegível. null = nada a avisar. */
  alert: { tone: "warn" | "bad"; title: string; text: string } | null;
};

const CERTIFICATE_STATUS: Record<FiscalCertificateState, { label: string; tone: Tone }> = {
  ok: { label: "Válido", tone: "ok" },
  expiring: { label: "Perto de vencer", tone: "warn" },
  expired: { label: "Vencido", tone: "bad" },
  missing: { label: "Não instalado", tone: "bad" },
  invalid: { label: "Não pôde ser lido", tone: "bad" },
};

/**
 * O cartão do certificado em números e frases. O alerta de "menos de 30 dias" é o estado "expiring", calculado
 * por quem lê o certificado (fiscal-health.server.ts): aqui ele só vira aviso.
 */
export function certificateView(certificate: CertificateFacts): CertificateView {
  const status = CERTIFICATE_STATUS[certificate.state];
  const tone = certificate.state === "ok" ? "ok" : certificate.state === "expiring" ? "warn" : "bad";
  const from = certificate.validFrom ? Date.parse(certificate.validFrom) : NaN;
  const to = certificate.validTo ? Date.parse(certificate.validTo) : NaN;
  const left = certificate.daysLeft;
  const total = Number.isFinite(from) && Number.isFinite(to) && to > from ? Math.max(1, Math.round((to - from) / DAY_MS)) : null;
  const validFrom = certificate.validFrom ? dateOnly(certificate.validFrom) : null;
  const validTo = certificate.validTo ? dateOnly(certificate.validTo) : null;
  const readable = left !== null && (certificate.state === "ok" || certificate.state === "expiring" || certificate.state === "expired");
  const meter = readable && total !== null ? { value: Math.min(left, total), max: total,
    text: `${plural(left, "dia restante", "dias restantes")} de ${count(total)}` } : null;
  const alert: CertificateView["alert"] =
    certificate.state === "expiring" ? { tone: "warn", title: left === 0 ? "Vence hoje" : left === 1 ? "Vence amanhã" : `Vence em ${left ?? "poucos"} dias`,
      text: `${validTo ? `O certificado vale até ${validTo}. ` : ""}Renove antes para a emissão não parar.` }
    : certificate.state === "expired" ? { tone: "bad", title: "Certificado vencido",
      text: `${validTo ? `Venceu em ${validTo}. ` : ""}É preciso renovar para voltar a emitir e a buscar notas.` }
    : certificate.state === "missing" ? { tone: "bad", title: "Certificado não instalado",
      text: "O certificado digital da empresa não está no servidor. Sem ele não é possível emitir nem buscar notas." }
    : certificate.state === "invalid" ? { tone: "bad", title: "Certificado não pôde ser lido",
      text: "Confira o arquivo e a senha com quem cuida do servidor." }
    : null;
  return { status, tone, days: readable ? count(left) : "—", daysLabel: left === 1 ? "dia restante" : "dias restantes", meter, validFrom, validTo, alert };
}

export type SwitchRow = { key: string; title: string; on: boolean; state: string; text: string };

/** As chaves da área, na ordem da tela: o nome, se está ligada (por escrito) e uma linha dizendo para que serve. */
export function switchRows(switches: FiscalHealth["switches"], configured: Pick<FiscalHealth["configured"], "cronSecret">): SwitchRow[] {
  const onOff = (on: boolean) => (on ? "Ligada" : "Desligada");
  const environment = switches.nfceEnvironment;
  return [
    { key: "nfse-issuance", title: "Emitir nota de hospedagem", on: switches.nfseIssuance, state: onOff(switches.nfseIssuance),
      text: "Libera a nota de hospedagem em “Emitir notas” e na página da reserva." },
    { key: "nfce-issuance", title: "Emitir nota de consumo", on: switches.nfceIssuance,
      state: !switches.nfceIssuance ? "Desligada" : environment === "homologation" ? "Ligada em teste" : environment === "production" ? "Ligada" : "Ligada, sem ambiente",
      text: environment === "production" ? "Nota do bar e do frigobar. Sai de verdade, com valor fiscal."
        : environment === "homologation" ? "Nota do bar e do frigobar. Sai só em teste, sem valor fiscal; o consumo fica pendente até a nota de verdade ser ligada e não entra na nota de hospedagem."
        : "Nota do bar e do frigobar. Falta definir se sai em teste ou de verdade; enquanto isso, nada é enviado." },
    { key: "nfse-collection", title: "Buscar notas de serviço recebidas", on: switches.nfseCollection, state: onOff(switches.nfseCollection),
      text: "Traz as notas de serviços contratados pela pousada." },
    { key: "dfe-collection", title: "Buscar notas de compra e de frete", on: switches.dfeCollection, state: onOff(switches.dfeCollection),
      text: "Traz da SEFAZ as notas de fornecedores e de transportadoras." },
    { key: "nfe-acknowledgement", title: "Avisar a SEFAZ que a nota foi vista", on: switches.nfeAcknowledgement, state: onOff(switches.nfeAcknowledgement),
      text: "Com esse aviso, a SEFAZ libera a nota completa de cada compra, e não só o resumo." },
    { key: "daily", title: "Atualização automática diária", on: configured.cronSecret, state: configured.cronSecret ? "Configurada" : "Não configurada",
      text: "Busca as notas sozinha, todo dia de madrugada." },
  ];
}

/** Numeração da nota de consumo, como a tela precisa (quem lê do banco é numbering.server.ts). */
export type NumberingFacts = {
  /** false = não foi possível consultar agora (nunca vira "nenhuma nota ainda"). */
  available: boolean;
  /** Ambiente em que a nota de consumo está configurada para sair; null = ainda não definido. */
  environment: NfceEnvironment | null;
  series: number | null;
  /** Último número usado na série; 0 = nenhuma nota ainda; null = sem leitura. */
  lastNumber: number | null;
  /** Números pulados por decisão de uma pessoa. */
  retired: readonly number[];
};
export type NumberingPending = { number: number; attempts: number } | null;
export type NumberingItem = { label: string; value: string; hint?: string };

const NOT_READ = "Não foi possível consultar agora";

/** Pares rótulo/valor do cartão "Numeração da nota de consumo". "reviewAvailable" = deu para conferir se há número parado. */
export function numberingItems(numbering: NumberingFacts, pending: NumberingPending, reviewAvailable: boolean): NumberingItem[] {
  const environment = numbering.environment;
  const items: NumberingItem[] = [
    { label: "Série", value: numbering.series === null ? "—" : String(numbering.series) },
    { label: "Último número usado",
      value: !environment ? "—" : !numbering.available || numbering.lastNumber === null ? NOT_READ
        : numbering.lastNumber === 0 ? "Nenhuma nota ainda" : count(numbering.lastNumber) },
    { label: "Ambiente", value: environment === "production" ? "De verdade" : environment === "homologation" ? "Teste" : "Ainda não definido",
      hint: environment === "production" ? "As notas têm valor fiscal" : environment === "homologation" ? "As notas não têm valor fiscal" : "Nada é enviado" },
    { label: "Decisão pendente",
      value: pending ? `Número ${count(pending.number)}` : reviewAvailable ? "Nenhuma" : NOT_READ,
      hint: pending ? `Recusado ${plural(pending.attempts, "vez", "vezes")}: a numeração está parada` : undefined },
  ];
  if (numbering.retired.length) items.push({ label: numbering.retired.length === 1 ? "Número pulado" : "Números pulados",
    value: [...numbering.retired].sort((a, b) => a - b).map(count).join(", "), hint: "Ficaram sem nota, por decisão registrada aqui" });
  return items;
}
