import { FISCAL_SOURCE_LABELS, type DfeRunStatus, type DfeSourceStatus, type FiscalCollectionSource } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { dateTime, elapsed, plural, remaining } from "../fiscal-format";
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

/** Resultado do teste de conexão da nota de hospedagem (rota já existente, que responde {transport}). */
export function lodgingProbeLine(data: unknown): CollectionLine {
  const transport = isObject(data) ? String(data.transport ?? "") : "";
  const label = "Nota de hospedagem (portal nacional)";
  if (transport === "transport_verified") return { label, tone: "ok", text: "Conexão funcionando com o certificado instalado." };
  if (transport === "credentials_missing") return { label, tone: "bad", text: "O certificado digital não está instalado no servidor." };
  if (transport === "credentials_invalid") return { label, tone: "bad", text: "O certificado instalado não pôde ser usado ou não é da empresa cadastrada." };
  if (transport === "transport_rejected") return { label, tone: "bad", text: "O portal respondeu, mas recusou o certificado." };
  return { label, tone: "warn", text: "O portal não respondeu agora. Tente de novo em alguns minutos." };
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
