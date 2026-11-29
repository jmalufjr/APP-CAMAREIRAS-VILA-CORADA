import "server-only";

import {
  DFE_MIN_INTERVAL_MS, FISCAL_SOURCE_LABELS, dfeNsu,
  type AcquireFiscalDfeRunResult, type DfeCursorChanges, type DfeGap, type DfeIngestEntry, type DfeIngestResult,
  type DfeManifestationState, type DfeRunOutcome, type DfeRunStatus, type DfeSource, type FiscalCollectionSource,
} from "../notes-contract";
import { prepareDfeEntries } from "./dfe-documents.server";
import { ACKNOWLEDGEMENT_EXPIRED, ACKNOWLEDGEMENT_LOT_SIZE, ACKNOWLEDGEMENT_REGISTERED, type DfeAcknowledgementResult } from "./dfe-manifestation.server";
import { isZeroNsu, type DfeDistributionResponse, type DfeQuery } from "./dfe-messages";

/**
 * Orquestrador da coleta de NF-e e CT-e na Distribuição DFe. Regras que não podem ser quebradas:
 *  - uma execução por fonte por vez (trava no banco) e nada de consulta enquanto a SEFAZ pediu para aguardar;
 *  - o NSU nunca volta (quem garante é a função do banco) e cada lote é gravado na hora, junto com o cursor;
 *  - fim de fila, 137 e 656 bloqueiam a fonte por 65 minutos, e o bloqueio é gravado antes de qualquer outra coisa;
 *  - falha fechada: se o bloqueio não puder ser gravado, ou se a consulta ficou sem resposta clara da SEFAZ, a
 *    execução termina em erro, a fonte fica parada na memória deste processo até o prazo e o prazo vai de novo na
 *    hora de soltar a trava. Se nem a trava for solta, quem segura os outros processos é o banco: a execução que
 *    não terminou passa a valer como última checagem e a fonte só volta 65 minutos depois do início dela;
 *  - consultas individuais (lacuna e busca por chave) só em uma execução por hora;
 *  - 656 com NSU da SEFAZ maior que o nosso = outro sistema consultou o mesmo CNPJ: seguimos do NSU da SEFAZ e
 *    o trecho pulado vira lacuna, buscada depois um a um (consNSU);
 *  - no máximo 45 s de trabalho por chamada: o que faltar continua na próxima.
 * A Ciência da Operação (210210) só roda quando quem chama entrega "acknowledge" (chave de ambiente ligada).
 */

export const DFE_BUDGET_MS = 45_000;
/** Consultas individuais (consNSU + consChNFe) por execução: a SEFAZ aceita cerca de 20 por hora. */
export const DFE_INDIVIDUAL_QUERIES_PER_RUN = 15;
/**
 * O limite da SEFAZ é por hora, não por execução: as consultas individuais só rodam quando a última execução
 * da fonte terminou há pelo menos uma hora. Assim duas execuções seguidas nunca somam mais que o teto acima.
 */
export const DFE_INDIVIDUAL_QUERIES_WINDOW_MS = 60 * 60 * 1000;
export const DFE_KEY_QUERIES_PER_RUN = 10;
/** A ciência só é aceita até 10 dias depois da emissão da nota. */
export const DFE_ACKNOWLEDGEMENT_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;
export const DFE_ACKNOWLEDGEMENT_MAX_ATTEMPTS = 5;
export const DFE_FULL_FETCH_MAX_ATTEMPTS = 5;
/** Espera entre tentativas da mesma nota (ciência recusada ou XML completo ainda indisponível). */
export const DFE_RETRY_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** A nota completa costuma chegar sozinha na leitura seguinte à ciência; a busca pela chave é só para a que não veio. */
const FULL_FETCH_GRACE_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;
const MIN_REQUEST_MS = 3_000;
/** Folga depois do orçamento para a última chamada terminar e gravar, ainda antes dos 60 s da rota. */
const HARD_LIMIT_EXTRA_MS = 5_000;
const MAX_ACKNOWLEDGEMENT_LOTS = 3;
const MAX_GAPS = 400;

export type DfeDistribute = (query: DfeQuery, timeoutMs: number) => Promise<DfeDistributionResponse>;
export type DfeAcknowledge = (accessKeys: string[], timeoutMs: number) => Promise<DfeAcknowledgementResult>;

export type DfePendingNote = { accessKey: string; attempts: number };
export type DfeManifestationPatch = { state: DfeManifestationState; code: string | null; at: string; attempts: number };

/** Tudo o que o orquestrador precisa do banco. A implementação real fica em dfe-store.server.ts. */
export type DfeRunStore = {
  acquire(): Promise<AcquireFiscalDfeRunResult>;
  /** Grava o lote e move o cursor na mesma transação. Lança o código do banco (FISCAL_DFE_LOCK_LOST etc.). */
  ingest(token: string, expectedUltNsu: string, changes: DfeCursorChanges, entries: DfeIngestEntry[]): Promise<DfeIngestResult>;
  release(token: string, outcome: DfeRunOutcome): Promise<boolean>;
  /** Notas só em resumo, válidas, emitidas depois de issuedSince, sem ciência, com a última tentativa antes de retryBefore. */
  pendingAcknowledgements(issuedSince: string, retryBefore: string, limit: number): Promise<DfePendingNote[]>;
  saveManifestation(accessKey: string, patch: DfeManifestationPatch): Promise<void>;
  /** Marca como "expired" os resumos sem ciência emitidos antes de issuedBefore. */
  expireAcknowledgements(issuedBefore: string, at: string): Promise<void>;
  /** Notas ainda em resumo com ciência registrada antes de acknowledgedBefore. */
  pendingFullFetch(acknowledgedBefore: string, retryBefore: string, limit: number): Promise<DfePendingNote[]>;
  saveFullFetch(accessKey: string, attempts: number, at: string): Promise<void>;
};

export type DfeSyncOptions = {
  source: DfeSource;
  companyCnpj: string;
  archiveKey: Buffer;
  store: DfeRunStore;
  distribute: DfeDistribute;
  /** Só para NF-e e só com FISCAL_NFE_CIENCIA_ENABLED ligada. Ausente = nenhuma manifestação é enviada. */
  acknowledge?: DfeAcknowledge;
  budgetMs?: number;
  now?: () => number;
};

export type DfeSourceRunStatus = DfeRunStatus | "running" | "disabled";
/** Resumo de uma fonte para a tela: texto em português simples, sem NSU nem código da SEFAZ na mensagem. */
export type DfeSourceRunResult = {
  source: FiscalCollectionSource;
  label: string;
  status: DfeSourceRunStatus;
  /** Código curto para a área "Detalhes" (cStat ou código interno). */
  statusCode: string | null;
  message: string;
  documents: number;
  batches: number;
  /** true quando ficou documento para a próxima atualização. */
  hasMore: boolean;
  blockedUntil: string | null;
  /** Ciências da operação registradas nesta execução. */
  acknowledged: number;
  /** Notas que estavam só em resumo e chegaram completas pela busca por chave. */
  completed: number;
};

export type DfeRunDetail = "time" | "gap" | "wait" | "store" | "network" | "sefaz" | null;
type Detail = DfeRunDetail;

/**
 * Erros em que nada chegou a sair para a SEFAZ (certificado do servidor não reconhecido, mensagem recusada antes
 * do envio). Só nesses casos uma falha não deixa dúvida, e por isso não bloqueia a fonte.
 */
const NOT_SENT_CODES = new Set([
  "DFE_TLS_UNTRUSTED", "DFE_EXTRA_CA_INVALID", "DFE_REQUEST_TOO_LARGE", "DFE_SERVICE_INVALID", "DFE_MESSAGE_INVALID",
  "DFE_CERTIFICATE_UNCONFIGURED", "DFE_QUERY_INVALID", "DFE_QUERY_UNSUPPORTED", "DFE_ACCESS_KEY_INVALID",
  "DFE_NSU_INVALID", "DFE_SOURCE_INVALID", "DFE_COMPANY_INVALID",
]);

/**
 * Guarda em memória do processo: fonte -> até quando não consultar. É preenchida sempre que o tempo de espera não
 * foi confirmado pelo banco na gravação normal; enquanto valer, este processo não pede a trava nem consulta o
 * serviço. Vale também para a NFS-e (fiscal-collection.server.ts). Nunca encurta um prazo já guardado.
 */
const unsavedBlocks = new Map<FiscalCollectionSource, number>();
/** Guarda o prazo em memória. Data ilegível vira o intervalo mínimo inteiro: na dúvida, não consulta. */
export function rememberDfeMemoryBlock(source: FiscalCollectionSource, until: string, time: number): void {
  const parsed = Date.parse(until);
  const deadline = Number.isFinite(parsed) ? parsed : time + DFE_MIN_INTERVAL_MS;
  if (deadline > (unsavedBlocks.get(source) ?? 0)) unsavedBlocks.set(source, deadline);
}
/** Prazo guardado em memória que ainda vale para a fonte, ou null. Prazo vencido é esquecido aqui. */
export function dfeMemoryBlock(source: FiscalCollectionSource, time: number): string | null {
  const deadline = unsavedBlocks.get(source);
  if (deadline === undefined) return null;
  if (deadline > time) return new Date(deadline).toISOString();
  unsavedBlocks.delete(source);
  return null;
}
/** Só para testes: esquece os bloqueios guardados em memória. */
export function resetDfeMemoryBlocks(): void {
  unsavedBlocks.clear();
}

function nextNsu(nsu: string): string {
  return dfeNsu(BigInt(nsu) + BigInt(1));
}
function normalizeGaps(value: unknown): DfeGap[] {
  if (!Array.isArray(value)) return [];
  const gaps: DfeGap[] = [];
  for (const gap of value as Partial<DfeGap>[]) {
    if (typeof gap?.from === "string" && typeof gap?.to === "string" && /^\d{15}$/.test(gap.from) && /^\d{15}$/.test(gap.to) && gap.from <= gap.to) {
      gaps.push({ from: gap.from, to: gap.to });
    }
  }
  return gaps;
}
function chunks<T>(items: T[], size: number): T[][] {
  if (!items.length) return [[]];
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
export function safeDfeErrorCode(caught: unknown, fallback = "DFE_COLLECTION_FAILED"): string {
  return caught instanceof Error && /^(?:DFE|FISCAL|ADN|ADN_PAYLOAD)_[A-Z0-9_]{3,60}$/.test(caught.message) ? caught.message.slice(0, 40) : fallback;
}
const clock = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const countLabel = (count: number) => count === 1 ? "1 documento novo" : `${count} documentos novos`;

/** Frase única por resultado. Usada na resposta da rota e gravada como última mensagem da fonte. */
export function dfeRunMessage(status: DfeSourceRunStatus, detail: Detail, documents: number, blockedUntil: string | null): string {
  const arrived = documents > 0 ? `${countLabel(documents)}. ` : "";
  if (status === "disabled") return "A busca automática desta fonte está desligada.";
  if (status === "running") return "Já existe uma atualização em andamento. Aguarde alguns minutos.";
  if (status === "ok") return `${countLabel(documents)}.`;
  if (status === "empty") return "Nenhum documento novo.";
  if (status === "partial") {
    return detail === "gap"
      ? `${arrived}Outro sistema também consultou a SEFAZ com o CNPJ da pousada. Seguimos do ponto atual e o que ficou para trás será buscado aos poucos.`
      : `${arrived}Ainda há mais para buscar; a próxima atualização continua de onde parou.`;
  }
  if (status === "blocked") {
    return blockedUntil && Number.isFinite(Date.parse(blockedUntil))
      ? `${arrived}Consulta feita há pouco. A próxima só é liberada depois das ${clock(blockedUntil)}.`
      : `${arrived}É preciso aguardar cerca de uma hora antes da próxima consulta.`;
  }
  // Falha com espera obrigatória: dizer a hora em vez de sugerir tentar de novo logo.
  const wait = blockedUntil && Number.isFinite(Date.parse(blockedUntil))
    ? ` Por segurança, a próxima consulta só é liberada depois das ${clock(blockedUntil)}.` : null;
  if (detail === "store") return `${arrived}Não foi possível gravar os documentos agora. Nada foi perdido${wait ? `.${wait}` : "; tente de novo em alguns minutos."}`;
  return `${arrived}Não foi possível buscar as notas agora. Nada foi perdido${wait ? `.${wait}` : "; tente de novo mais tarde."}`;
}

function result(source: FiscalCollectionSource, status: DfeSourceRunStatus, detail: Detail, values: Partial<DfeSourceRunResult> = {}): DfeSourceRunResult {
  const documents = values.documents ?? 0;
  const blockedUntil = values.blockedUntil ?? null;
  return {
    source, label: FISCAL_SOURCE_LABELS[source], status, statusCode: values.statusCode ?? null,
    message: values.message ?? dfeRunMessage(status, detail, documents, blockedUntil),
    documents, batches: values.batches ?? 0, hasMore: values.hasMore ?? false, blockedUntil,
    acknowledged: values.acknowledged ?? 0, completed: values.completed ?? 0,
  };
}
export const dfeSourceResult = result;

/** Uma execução completa de uma fonte: lacunas, busca por chave, distribuição e ciência, nessa ordem. */
export async function collectDfeSource(options: DfeSyncOptions): Promise<DfeSourceRunResult> {
  const { source, store } = options;
  if (source !== "nfe" && source !== "cte") throw new Error("DFE_SOURCE_INVALID");
  const now = options.now ?? Date.now;
  const started = now();
  const budget = options.budgetMs ?? DFE_BUDGET_MS;
  if (!Number.isFinite(budget) || budget < 1_000 || budget > DFE_BUDGET_MS) throw new Error("DFE_BUDGET_INVALID");
  const elapsed = () => now() - started;
  const timeout = () => Math.max(0, Math.min(REQUEST_TIMEOUT_MS, budget + HARD_LIMIT_EXTRA_MS - elapsed()));
  const withinBudget = (fraction = 1) => elapsed() < budget * fraction && timeout() >= MIN_REQUEST_MS;
  const iso = (time: number) => new Date(time).toISOString();
  const blockDeadline = () => iso(now() + DFE_MIN_INTERVAL_MS);

  // Bloqueio que não pôde ser gravado numa execução anterior deste processo: nem pede a trava.
  const unsaved = dfeMemoryBlock(source, now());
  if (unsaved) return result(source, "blocked", "wait", { statusCode: "WAITING", blockedUntil: unsaved });

  let acquired: AcquireFiscalDfeRunResult;
  try {
    acquired = await store.acquire();
  } catch (caught) {
    return result(source, "failed", "store", { statusCode: safeDfeErrorCode(caught, "FISCAL_STORE_UNAVAILABLE") });
  }
  if (!acquired.acquired) {
    return acquired.reason === "running"
      ? result(source, "running", null, { statusCode: "RUNNING" })
      : result(source, "blocked", "wait", { statusCode: "WAITING", blockedUntil: acquired.blocked_until });
  }

  const token = acquired.token;
  const state = {
    ult: dfeNsu(acquired.ult_nsu), gaps: normalizeGaps(acquired.gaps), documents: 0, batches: 0, acknowledged: 0, completed: 0,
    status: null as DfeRunStatus | null, code: null as string | null, detail: null as Detail, blockedUntil: null as string | null,
    hasMore: false,
    /** false depois de um 656 ou de falha: nenhuma outra consulta à distribuição nesta execução. */
    open: true, lockLost: false, individual: 0,
    /** true quando o banco confirmou a gravação do bloqueio junto com um lote. */
    blockSaved: false,
    /** true quando a gravação do bloqueio junto com um lote foi tentada e falhou. */
    blockSaveFailed: false,
  };
  /**
   * Decide o bloqueio ANTES de tentar gravá-lo: se a gravação falhar, o prazo continua valendo para a hora de
   * soltar a trava e para a guarda em memória.
   */
  const block = () => (state.blockedUntil ??= blockDeadline());
  // Execução recente (ou data que não dá para ler): na dúvida, nenhuma consulta individual nesta execução.
  const lastChecked = acquired.last_checked_at == null ? null : Date.parse(acquired.last_checked_at);
  const individualAllowed = lastChecked === null || (Number.isFinite(lastChecked) && now() - lastChecked >= DFE_INDIVIDUAL_QUERIES_WINDOW_MS);
  const save = async (changes: DfeCursorChanges, entries: DfeIngestEntry[]) => {
    let inserted = 0;
    const parts = chunks(entries, 100);
    try {
      for (let index = 0; index < parts.length; index += 1) {
        const saved = await store.ingest(token, state.ult, index === parts.length - 1 ? changes : {}, parts[index]);
        inserted += saved.inserted;
        state.ult = dfeNsu(saved.ult_nsu);
      }
    } catch (caught) {
      if (changes.blocked_until) state.blockSaveFailed = true;
      throw caught;
    }
    state.documents += inserted;
    if (entries.length) state.batches += 1;
    if (changes.blocked_until) state.blockSaved = true;
    return inserted;
  };
  const prepare = (response: DfeDistributionResponse) => prepareDfeEntries(source, response.documents, options.companyCnpj, options.archiveKey);
  const overuse = async (changes: DfeCursorChanges = {}) => {
    state.open = false;
    await save({ ...changes, blocked_until: block() }, []);
    state.status = "blocked"; state.code = "656"; state.detail = "wait";
  };

  try {
    // 1) Lacunas: o trecho que outro sistema levou, um NSU por consulta, só até metade do tempo.
    let unsavedGapProgress = false;
    while (state.open && individualAllowed && state.gaps.length && state.individual < DFE_INDIVIDUAL_QUERIES_PER_RUN && withinBudget(0.5)) {
      const gap = state.gaps[0];
      const response = await options.distribute({ kind: "consNSU", nsu: gap.from }, timeout());
      state.individual += 1;
      if (response.statusCode === "656") {
        await overuse({ gaps: state.gaps });
        unsavedGapProgress = false;
        break;
      }
      // Qualquer outra resposta é instabilidade do serviço: a lacuna fica como está e é tentada de novo depois.
      if (response.statusCode !== "138" && response.statusCode !== "137") break;
      const remaining = gap.from >= gap.to ? state.gaps.slice(1) : [{ from: nextNsu(gap.from), to: gap.to }, ...state.gaps.slice(1)];
      const entries = response.statusCode === "138" ? prepare(response) : [];
      if (entries.length) {
        await save({ gaps: remaining }, entries);
        unsavedGapProgress = false;
      } else unsavedGapProgress = true;
      state.gaps = remaining;
    }
    if (unsavedGapProgress) await save({ gaps: state.gaps }, []);

    // 2) Notas com ciência registrada que continuam só em resumo: pede a completa pela chave.
    if (state.open && individualAllowed && source === "nfe" && options.acknowledge && acquired.last_checked_at && Number.isFinite(Date.parse(acquired.last_checked_at))) {
      const limit = Math.min(DFE_KEY_QUERIES_PER_RUN, DFE_INDIVIDUAL_QUERIES_PER_RUN - state.individual);
      let pending: DfePendingNote[] = [];
      if (limit > 0) {
        try {
          pending = await store.pendingFullFetch(iso(Date.parse(acquired.last_checked_at) - FULL_FETCH_GRACE_MS), iso(now() - DFE_RETRY_INTERVAL_MS), limit);
        } catch {
          pending = [];
        }
      }
      for (const note of pending.slice(0, limit)) {
        if (!state.open || !withinBudget(2 / 3)) break;
        const response = await options.distribute({ kind: "consChNFe", accessKey: note.accessKey }, timeout());
        state.individual += 1;
        await store.saveFullFetch(note.accessKey, note.attempts + 1, iso(now())).catch(() => undefined);
        if (response.statusCode === "656") {
          await overuse();
          break;
        }
        if (response.statusCode !== "138") continue;
        // Sem NSU de verdade não há onde guardar; a nota completa chega depois pela fila normal.
        const entries = prepare(response).filter(entry => !isZeroNsu(entry.nsu));
        if (!entries.length) continue;
        await save({}, entries);
        if (entries.some(entry => entry.kind === "full" && entry.access_key === note.accessKey)) state.completed += 1;
      }
    }

    // 3) Distribuição normal, a partir do último NSU.
    for (let calls = 0; state.open; calls += 1) {
      if (calls === 0 ? timeout() < MIN_REQUEST_MS : !withinBudget()) {
        state.status = "partial"; state.code = "TIME_BUDGET"; state.detail = "time"; state.hasMore = true;
        break;
      }
      const response = await options.distribute({ kind: "distNSU", ultNsu: state.ult }, timeout());
      if (response.statusCode === "138") {
        if (!response.ultNsu || isZeroNsu(response.ultNsu)) throw new Error("DFE_RESPONSE_INVALID");
        const before = state.ult;
        const reached = response.ultNsu > before ? response.ultNsu : before;
        const endOfQueue = !response.maxNsu || isZeroNsu(response.maxNsu) || reached >= response.maxNsu;
        await save({
          ult_nsu: response.ultNsu,
          ...(response.maxNsu && !isZeroNsu(response.maxNsu) ? { max_nsu: response.maxNsu } : {}),
          ...(endOfQueue ? { blocked_until: block() } : {}),
        }, prepare(response));
        if (endOfQueue) {
          state.status = state.documents ? "ok" : "empty"; state.code = "138";
          break;
        }
        // A SEFAZ disse que há mais, mas o NSU não andou: parar em vez de repetir a mesma consulta.
        if (state.ult <= before) throw new Error("DFE_NO_PROGRESS");
        continue;
      }
      if (response.statusCode === "137") {
        const moved = response.ultNsu && !isZeroNsu(response.ultNsu) && response.ultNsu > state.ult;
        await save({
          blocked_until: block(),
          ...(moved ? { ult_nsu: response.ultNsu! } : {}),
          ...(moved && response.maxNsu && !isZeroNsu(response.maxNsu) ? { max_nsu: response.maxNsu } : {}),
        }, []);
        state.status = state.documents ? "ok" : "empty"; state.code = "137";
        break;
      }
      if (response.statusCode === "656") {
        const fromSefaz = response.ultNsu && !isZeroNsu(response.ultNsu) ? response.ultNsu : null;
        if (fromSefaz && fromSefaz > state.ult && state.gaps.length < MAX_GAPS) {
          const gaps = [...state.gaps, { from: nextNsu(state.ult), to: fromSefaz }];
          state.open = false;
          await save({ ult_nsu: fromSefaz, gaps, blocked_until: block() }, []);
          state.gaps = gaps;
          state.status = "partial"; state.code = "656"; state.detail = "gap"; state.hasMore = true;
        } else await overuse();
        break;
      }
      state.status = "failed"; state.code = response.statusCode; state.detail = "sefaz";
      break;
    }
  } catch (caught) {
    const code = safeDfeErrorCode(caught);
    state.lockLost = code === "FISCAL_DFE_LOCK_LOST";
    state.status = "failed"; state.code = code; state.open = false;
    state.detail = code.startsWith("FISCAL_") ? "store" : "network";
    // Falha do banco: o bloqueio que a SEFAZ pediu (se pediu) já está decidido em state.blockedUntil.
    // Qualquer outra falha que possa ter chegado à SEFAZ deixa dúvida sobre a resposta: na dúvida, não consulta de novo.
    if (state.detail === "network" && !NOT_SENT_CODES.has(code)) block();
  }
  if (state.gaps.length && state.status !== "failed") state.hasMore = true;

  // 4) Ciência da operação: outro serviço da SEFAZ, vale mesmo depois de leitura bloqueada ou com falha.
  if (source === "nfe" && options.acknowledge && !state.lockLost) {
    try {
      await store.expireAcknowledgements(iso(now() - DFE_ACKNOWLEDGEMENT_WINDOW_MS), iso(now())).catch(() => undefined);
      for (let lot = 0; lot < MAX_ACKNOWLEDGEMENT_LOTS && timeout() >= MIN_REQUEST_MS; lot += 1) {
        const pending = await store.pendingAcknowledgements(iso(now() - DFE_ACKNOWLEDGEMENT_WINDOW_MS), iso(now() - DFE_RETRY_INTERVAL_MS), ACKNOWLEDGEMENT_LOT_SIZE);
        if (!pending.length) break;
        const answer = await options.acknowledge(pending.map(note => note.accessKey), timeout());
        const at = iso(now());
        const byKey = new Map(answer.events.map(event => [event.accessKey, event]));
        await Promise.all(pending.map(async note => {
          const event = answer.lotStatusCode === "128" ? byKey.get(note.accessKey) : undefined;
          const code = event?.statusCode ?? answer.lotStatusCode;
          const registered = !!event && ACKNOWLEDGEMENT_REGISTERED.has(event.statusCode);
          await store.saveManifestation(note.accessKey, {
            state: registered ? "acknowledged" : event?.statusCode === ACKNOWLEDGEMENT_EXPIRED ? "expired" : "failed",
            code, at, attempts: note.attempts + 1,
          });
          if (registered) state.acknowledged += 1;
        }));
        if (pending.length < ACKNOWLEDGEMENT_LOT_SIZE || answer.lotStatusCode !== "128") break;
      }
    } catch {
      // A ciência é complementar: falha aqui não muda o resultado da leitura e é tentada de novo depois.
    }
  }

  const status = state.status ?? "failed";
  const message = dfeRunMessage(status, state.detail, state.documents, state.blockedUntil);
  let released = false;
  try {
    // O prazo vai SEMPRE junto (o banco só aumenta): é a segunda chance de gravar um bloqueio que falhou no lote.
    released = await store.release(token, {
      status, status_code: state.code ?? (status === "failed" ? "DFE_COLLECTION_FAILED" : null), message,
      ...(state.blockedUntil ? { blocked_until: state.blockedUntil } : {}),
      documents: Math.min(state.documents, 999_999), batches: Math.min(state.batches, 999_999),
    });
  } catch {
    released = false;
  }
  // A gravação do bloqueio junto com o lote falhou: este processo fica sem consultar até o prazo, mesmo que a
  // segunda tentativa (ao soltar a trava) tenha dado certo. O mesmo vale para o bloqueio que não chegou ao banco
  // por caminho nenhum. Outro processo depende do banco (ver acquire_fiscal_dfe_run na migration 04).
  if (state.blockedUntil && (state.blockSaveFailed || (!state.blockSaved && !released))) {
    rememberDfeMemoryBlock(source, state.blockedUntil, now());
  }
  return result(source, status, state.detail, {
    statusCode: !released && !state.lockLost && status !== "failed" ? "RELEASE_FAILED" : state.code, message,
    documents: state.documents, batches: state.batches, hasMore: state.hasMore, blockedUntil: state.blockedUntil,
    acknowledged: state.acknowledged, completed: state.completed,
  });
}
