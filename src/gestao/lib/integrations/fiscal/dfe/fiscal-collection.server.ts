import "server-only";

import { adnCollectionConfigured } from "../adn-config.server";
import { collectConfiguredAdnBatches } from "../adn-sync.server";
import { getDfeSourceStatuses } from "../notes-read.server";
import {
  DFE_MIN_INTERVAL_MS, FISCAL_COLLECTION_SOURCES,
  type DfeRunStatus, type DfeRunTrigger, type DfeSource, type DfeSourceStatus, type FiscalCollectionSource,
} from "../notes-contract";
import { dfeCollectionEnabled, dfeConfiguration, nfeAcknowledgementEnabled } from "./dfe-config.server";
import { acknowledgementLot, parseAcknowledgementResponse } from "./dfe-manifestation.server";
import { distributionMessage, parseDistributionResponse } from "./dfe-messages";
import { createCollectionLock, createDfeRunStore, openDfeDatabase, type DfeDatabase } from "./dfe-store.server";
import {
  collectDfeSource, dfeMemoryBlock, dfeRunMessage, dfeSourceResult, rememberDfeMemoryBlock, safeDfeErrorCode, type DfeSourceRunResult,
} from "./dfe-sync.server";
import { createDfeSoapRequest } from "./dfe-transport.server";

/**
 * Coleta única de documentos fiscais: NFS-e (ADN, que já existia), NF-e e CT-e (Distribuição DFe).
 * As três fontes são serviços diferentes e rodam em paralelo, cada uma com a própria trava e o próprio bloqueio.
 * Nada aqui devolve ou registra certificado, XML, chave de acesso, CNPJ ou texto cru de erro.
 */

export type FiscalCollectionOptions = {
  trigger: DfeRunTrigger;
  /** Quem pediu: usuário logado, "cron" ou "sistema". */
  actor: string;
  /** Padrão: as três fontes. */
  sources?: readonly FiscalCollectionSource[];
  /** Tempo de trabalho por fonte, até 45 s. */
  budgetMs?: number;
};
export type FiscalCollectionResult = {
  startedAt: string;
  finishedAt: string;
  /** Frase única em português simples para mostrar depois de "Atualizar agora". */
  message: string;
  sources: DfeSourceRunResult[];
};

const NOT_CONFIGURED_MESSAGE = "A busca de notas na SEFAZ ainda não está pronta no servidor. Peça para conferir o certificado e as chaves de configuração.";

/** Quais coletas estão ligadas (só ligada/desligada, nunca o valor de uma chave). */
export function fiscalCollectionSwitches() {
  return { nfse: adnCollectionConfigured(), dfe: dfeCollectionEnabled(), acknowledgement: nfeAcknowledgementEnabled() };
}

async function collectNfse(db: DfeDatabase | null, options: FiscalCollectionOptions): Promise<DfeSourceRunResult> {
  if (!adnCollectionConfigured()) return dfeSourceResult("nfse", "disabled", null);
  // Tempo de espera que não pôde ser gravado numa execução anterior deste processo: nem pede a trava.
  const waiting = dfeMemoryBlock("nfse", Date.now());
  if (waiting) return dfeSourceResult("nfse", "blocked", "wait", { statusCode: "WAITING", blockedUntil: waiting });
  const lock = db ? createCollectionLock(db, "nfse", options.trigger, options.actor) : null;
  let token: string | null = null;
  if (lock) {
    try {
      const acquired = await lock.acquire();
      if (!acquired.acquired) {
        return acquired.reason === "running"
          ? dfeSourceResult("nfse", "running", null, { statusCode: "RUNNING" })
          : dfeSourceResult("nfse", "blocked", "wait", { statusCode: "WAITING", blockedUntil: acquired.blocked_until });
      }
      token = acquired.token;
    } catch {
      // Trava indisponível (por exemplo, migration 04 ainda não aplicada): a NFS-e segue como sempre foi, sem trava.
      token = null;
    }
  }
  let status: DfeRunStatus = "failed";
  let code: string | null = null;
  let documents = 0;
  let batches = 0;
  let hasMore = false;
  let blockedUntil: string | null = null;
  try {
    const collected = await collectConfiguredAdnBatches();
    documents = collected.count;
    batches = collected.batches;
    hasMore = !collected.caughtUp;
    code = collected.errorCode ?? null;
    if (collected.errorCode) {
      // Parou por erro depois do primeiro lote (o que chegou já está gravado). Não é "continua em dois minutos":
      // limite de consultas do portal bloqueia a fonte; qualquer outro erro fica como falha, que o gatilho
      // automático só repete depois do intervalo mínimo.
      if (collected.errorCode === "ADN_HTTP_429") {
        status = "blocked";
        blockedUntil = new Date(Date.now() + DFE_MIN_INTERVAL_MS).toISOString();
      } else status = "failed";
    } else {
      status = collected.state === "empty" ? "empty" : collected.state === "partial" || !collected.caughtUp ? "partial" : "ok";
      // Fim da fila: a próxima consulta só depois do intervalo mínimo.
      if (collected.caughtUp) blockedUntil = new Date(Date.now() + DFE_MIN_INTERVAL_MS).toISOString();
    }
  } catch (caught) {
    code = safeDfeErrorCode(caught, "FISCAL_COLLECTION_FAILED");
    if (code === "ADN_HTTP_429") {
      status = "blocked";
      blockedUntil = new Date(Date.now() + DFE_MIN_INTERVAL_MS).toISOString();
    }
  }
  const detail = status === "partial" ? "time" : status === "blocked" ? "wait" : status === "failed" ? "network" : null;
  const message = dfeRunMessage(status, detail, documents, blockedUntil);
  let released = false;
  if (lock && token) {
    released = await lock.release(token, { status, status_code: code, message, ...(blockedUntil ? { blocked_until: blockedUntil } : {}), documents, batches })
      .catch(() => false);
  }
  // Falha fechada: o tempo de espera que o banco não confirmou fica na memória deste processo. Sem a trava
  // (migration 04 ainda não aplicada) isso vale só para o limite de consultas do portal; a espera de fim de fila
  // continua como sempre foi.
  if (blockedUntil && !released && (token || status === "blocked")) rememberDfeMemoryBlock("nfse", blockedUntil, Date.now());
  return dfeSourceResult("nfse", status, detail, { statusCode: code, message, documents, batches, hasMore, blockedUntil });
}

async function collectDfe(db: DfeDatabase | null, sources: DfeSource[], options: FiscalCollectionOptions): Promise<DfeSourceRunResult[]> {
  if (!sources.length) return [];
  if (!dfeCollectionEnabled()) return sources.map(source => dfeSourceResult(source, "disabled", null));
  let configuration: ReturnType<typeof dfeConfiguration>;
  try {
    configuration = dfeConfiguration();
  } catch (caught) {
    const statusCode = safeDfeErrorCode(caught, "FISCAL_CONFIGURATION_INVALID");
    return sources.map(source => dfeSourceResult(source, "failed", null, { statusCode, message: NOT_CONFIGURED_MESSAGE }));
  }
  try {
    if (!db) return sources.map(source => dfeSourceResult(source, "failed", "store", { statusCode: "FISCAL_STORE_UNAVAILABLE" }));
    const { companyCnpj, credential, archiveKey } = configuration;
    const request = createDfeSoapRequest(credential);
    return await Promise.all(sources.map(source => collectDfeSource({
      source, companyCnpj, archiveKey,
      store: createDfeRunStore(db, source, options.trigger, options.actor),
      distribute: async (query, timeoutMs) => parseDistributionResponse(
        await request(source === "nfe" ? "nfeDistribution" : "cteDistribution", distributionMessage(source, companyCnpj, query), timeoutMs)),
      acknowledge: source === "nfe" && configuration.acknowledgementEnabled
        ? async (accessKeys, timeoutMs) => parseAcknowledgementResponse(
            await request("nfeEvent", acknowledgementLot(companyCnpj, accessKeys, credential, new Date()), timeoutMs), accessKeys)
        : undefined,
      budgetMs: options.budgetMs,
    }).catch(caught => dfeSourceResult(source, "failed", "network", { statusCode: safeDfeErrorCode(caught) }))));
  } finally {
    configuration.archiveKey.fill(0);
  }
}

function collectionMessage(sources: DfeSourceRunResult[]): string {
  const ran = sources.filter(source => source.status !== "disabled");
  if (!ran.length) return "A busca automática de notas está desligada no servidor.";
  const documents = ran.reduce((sum, source) => sum + source.documents, 0);
  const failed = ran.some(source => source.status === "failed");
  const worked = ran.some(source => source.status === "ok" || source.status === "empty" || source.status === "partial");
  if (!worked && !failed) return "Nada para buscar agora: as consultas foram feitas há pouco. Tente de novo mais tarde.";
  const head = !worked ? "Não foi possível buscar as notas agora."
    : documents === 0 ? "Atualização concluída: nenhum documento novo."
    : documents === 1 ? "Atualização concluída: 1 documento novo."
    : `Atualização concluída: ${documents} documentos novos.`;
  const more = ran.some(source => source.hasMore) ? " Ainda há mais para buscar; atualize de novo em alguns minutos." : "";
  return `${head}${worked && failed ? " Uma das fontes não pôde ser consultada agora." : ""}${more}`;
}

/** Roda a coleta das fontes pedidas, respeitando trava e bloqueio de cada uma. Nunca lança. */
export async function runFiscalCollection(options: FiscalCollectionOptions): Promise<FiscalCollectionResult> {
  const startedAt = new Date().toISOString();
  const wanted = FISCAL_COLLECTION_SOURCES.filter(source => !options.sources || options.sources.includes(source));
  const dfeSources = wanted.filter((source): source is DfeSource => source !== "nfse");
  let db: DfeDatabase | null = null;
  try {
    db = await openDfeDatabase();
  } catch {
    db = null;
  }
  const [nfse, dfe] = await Promise.all([
    wanted.includes("nfse")
      ? collectNfse(db, options).catch(caught => dfeSourceResult("nfse", "failed", "network", { statusCode: safeDfeErrorCode(caught) }))
      : Promise.resolve(null),
    collectDfe(db, dfeSources, options)
      .catch(caught => dfeSources.map(source => dfeSourceResult(source, "failed", "network", { statusCode: safeDfeErrorCode(caught) }))),
  ]);
  const sources = wanted.flatMap(source => source === "nfse" ? (nfse ? [nfse] : []) : dfe.filter(item => item.source === source));
  // Registro sem dado fiscal: só fonte, estado, código curto e contagens.
  console.info(JSON.stringify({
    event: "fiscal_collection", trigger: options.trigger,
    sources: sources.map(source => ({ source: source.source, status: source.status, code: source.statusCode, documents: source.documents,
      batches: source.batches, acknowledged: source.acknowledged, completed: source.completed, hasMore: source.hasMore })),
  }));
  return { startedAt, finishedAt: new Date().toISOString(), message: collectionMessage(sources), sources };
}

// ---------------------------------------------------------------------------------------------------------------
// Gatilho oportunista
// ---------------------------------------------------------------------------------------------------------------

const OPPORTUNISTIC_CHECK_INTERVAL_MS = 60_000;
const PARTIAL_RETRY_MS = 2 * 60_000;
const OPPORTUNISTIC_BUDGET_MS = 30_000;
let lastOpportunisticCheck = 0;

/** Vale coletar esta fonte agora? Nunca coletou, passou do intervalo mínimo, ou a última leitura parou no meio. */
export function isCollectionDue(status: DfeSourceStatus, time: number): boolean {
  if (!status.available || status.running) return false;
  if (status.blockedUntil && Date.parse(status.blockedUntil) > time) return false;
  if (!status.lastCheckedAt) return true;
  const age = time - Date.parse(status.lastCheckedAt);
  if (!Number.isFinite(age) || age > DFE_MIN_INTERVAL_MS) return true;
  return status.lastStatus === "partial" && age > PARTIAL_RETRY_MS;
}

/**
 * Para as páginas fiscais chamarem depois de responder, sem atrasar a tela:
 *
 *   import { after } from "next/server";
 *   after(() => maybeTriggerFiscalCollection());
 *
 * Se a última checagem de alguma fonte ligada tem mais de 65 minutos (e ela não está bloqueada nem em execução),
 * dispara a coleta só dessas fontes. Nunca lança e nunca bloqueia: a trava do banco impede execuções simultâneas,
 * e a mesma instância não confere a situação mais de uma vez por minuto. A página que chamar deve ter
 * `export const maxDuration = 60` para a coleta ter tempo de terminar.
 */
export async function maybeTriggerFiscalCollection(): Promise<FiscalCollectionResult | null> {
  try {
    const switches = fiscalCollectionSwitches();
    if (!switches.nfse && !switches.dfe) return null;
    const time = Date.now();
    if (time - lastOpportunisticCheck < OPPORTUNISTIC_CHECK_INTERVAL_MS) return null;
    lastOpportunisticCheck = time;
    const statuses = await getDfeSourceStatuses(new Date(time));
    const due = statuses
      .filter(status => (status.source === "nfse" ? switches.nfse : switches.dfe) && isCollectionDue(status, time))
      .map(status => status.source);
    if (!due.length) return null;
    return await runFiscalCollection({ trigger: "opportunistic", actor: "sistema", sources: due, budgetMs: OPPORTUNISTIC_BUDGET_MS });
  } catch {
    return null;
  }
}

/** Só para testes: zera a memória do gatilho. */
export function resetOpportunisticTrigger(): void {
  lastOpportunisticCheck = 0;
}
