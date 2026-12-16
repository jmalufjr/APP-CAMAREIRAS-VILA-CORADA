/**
 * Regras puras da tela de Conciliação bancária: o que pode ser marcado, o que a barra de seleção oferece,
 * o andamento do topo e os textos. Sem React, sem rede.
 */
import {
  BANK_DIRECTIONS, CLASSIFY_MAX_ENTRIES, MATCH_MAX_ENTRIES, MATCH_MAX_RECEIPTS, RESERVATION_REFERENCE_PATTERN, CATEGORY_NOTE_MAX,
  canSelectMore, isPendingCategory, matchDifference, proximity, samePerson, situationFiltersFor,
  type BankDirection, type BankSituation, type BankSituationFilter, type MatchDifference, type ReceiptBankState, type ReceiptScope,
} from "@/gestao/lib/finance/bank-entry-situation";

// ---------------------------------------------------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------------------------------------------------
const NBSP = / /g;
export const money = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100).replace(NBSP, " ");
export const signedMoney = (cents: number) => `${cents > 0 ? "+" : cents < 0 ? "−" : ""}${money(Math.abs(cents))}`;
export const shortDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
export const dateTime = (value: string) =>
  new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" }).format(new Date(value));
export const monthName = (value: string) =>
  new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-15T12:00:00Z`));
/** "1 entrada" / "3 entradas". */
export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------------------------------
// Andamento (topo da tela)
// ---------------------------------------------------------------------------------------------------------------------
type Line = { count: number; cents: number };
export type ProgressBar = {
  totalCount: number; resolvedCount: number; totalCents: number; resolvedCents: number;
  /** Inteiro de 0 a 100, arredondado para baixo: só mostra 100 quando não sobra nada. null = não há movimentos. */
  percentByCount: number | null; percentByCents: number | null;
  /** Largura de cada trecho da barra, em % da quantidade (somam no máximo 100). */
  segments: { key: "matched" | "classified"; percent: number }[];
};
const floorPercent = (part: number, whole: number) => whole !== 0 ? Math.max(0, Math.min(100, Math.floor((Math.abs(part) * 100) / Math.abs(whole)))) : null;
const width = (part: number, whole: number) => whole > 0 ? Math.max(0, Math.min(100, Math.round((part * 1000) / whole) / 10)) : 0;

/** Entradas do banco: resolvido = conciliadas + as que não precisam conciliar. */
export function creditProgress(credits: { open: Line; matched: Line; classified: Line; total: Line }): ProgressBar {
  const resolvedCount = credits.matched.count + credits.classified.count;
  const resolvedCents = credits.matched.cents + credits.classified.cents;
  return {
    totalCount: credits.total.count, resolvedCount, totalCents: credits.total.cents, resolvedCents,
    percentByCount: floorPercent(resolvedCount, credits.total.count), percentByCents: floorPercent(resolvedCents, credits.total.cents),
    segments: [{ key: "matched", percent: width(credits.matched.count, credits.total.count) },
      { key: "classified", percent: width(credits.classified.count, credits.total.count) }],
  };
}
/** Saídas do banco: resolvido = classificadas. Os centavos chegam negativos e saem positivos. */
export function debitProgress(debits: { open: Line; classified: Line; total: Line }): ProgressBar {
  return {
    totalCount: debits.total.count, resolvedCount: debits.classified.count,
    totalCents: Math.abs(debits.total.cents), resolvedCents: Math.abs(debits.classified.cents),
    percentByCount: floorPercent(debits.classified.count, debits.total.count), percentByCents: floorPercent(debits.classified.cents, debits.total.cents),
    segments: [{ key: "classified", percent: width(debits.classified.count, debits.total.count) }],
  };
}
/** Entradas do sistema: resolvido = ligadas ao banco ou que não passam por ele (dinheiro e Conta da Érika). */
export function receiptProgress(totals: { open: Line; matched: Line }): ProgressBar {
  const total = { count: totals.open.count + totals.matched.count, cents: totals.open.cents + totals.matched.cents };
  return creditProgress({ open: totals.open, matched: totals.matched, classified: { count: 0, cents: 0 }, total });
}
export function progressHeadline(bar: ProgressBar, noun: { one: string; many: string }): string {
  if (bar.percentByCount === null) return `Nenhuma ${noun.one} no extrato`;
  if (bar.resolvedCount === bar.totalCount) return "Tudo resolvido";
  return `${bar.percentByCount}% resolvido`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------------------------------------------------
/** O filtro de categoria só faz sentido onde pode haver categoria: saída em aberto e entrada conciliada nunca têm. */
export const categoryFilterApplies = (direction: BankDirection, situation: BankSituationFilter) =>
  situation === "classified" || situation === "all" || (direction === "credit" && situation === "open");
/** Esta categoria pode aparecer nesta situação? Evita oferecer uma combinação que sempre daria lista vazia. */
export const categoryFits = (code: string, direction: BankDirection, situation: BankSituationFilter) =>
  categoryFilterApplies(direction, situation) && (situation === "all" || isPendingCategory(code) === (situation === "open"));

export function entriesQuery(input: { accountId: string; page: number; month: string; direction: BankDirection;
  situation: BankSituationFilter; category: string; search: string }): string {
  const params = new URLSearchParams({ accountId: input.accountId, page: String(input.page), direction: input.direction,
    situation: input.direction === "debit" && input.situation === "matched" ? "all" : input.situation });
  if (input.month) params.set("month", input.month);
  if (input.category && categoryFits(input.category, input.direction, input.situation)) params.set("category", input.category);
  const search = input.search.trim().slice(0, 80);
  if (search) params.set("search", search);
  return params.toString();
}
export function candidatesQuery(input: { accountId: string; page: number; search: string; scope?: ReceiptScope; month?: string;
  reference: { amountCents: number; postedOn: string } | null }): string {
  const params = new URLSearchParams({ view: "candidates", accountId: input.accountId, page: String(input.page), scope: input.scope ?? "open" });
  if (input.month) params.set("month", input.month);
  if (input.reference && input.reference.amountCents > 0) {
    params.set("amountCents", String(input.reference.amountCents)); params.set("postedOn", input.reference.postedOn);
  }
  const search = input.search.trim().slice(0, 80);
  if (search) params.set("search", search);
  return params.toString();
}

// ---------------------------------------------------------------------------------------------------------------------
// Chegar na Conciliação já no lugar certo (links de "item pendente" das outras telas)
// ---------------------------------------------------------------------------------------------------------------------
export type ReconciliationPane = "bank" | "system";
export type ReconciliationTarget = {
  accountId?: string | null; direction?: BankDirection; situation?: BankSituationFilter;
  /** AAAA-MM. */
  month?: string | null;
  /** Busca do lado "No banco" (nome, descrição ou valor). */
  search?: string | null;
  /** Busca do lado "No sistema" (código, hóspede, reserva ou valor). */
  systemSearch?: string | null;
  pane?: ReconciliationPane;
};
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Valor como a busca entende: 123456 -> "1234,56" (sem sinal). */
export const amountSearch = (cents: number) => (Math.abs(cents) / 100).toFixed(2).replace(".", ",");
/** Caminho da Conciliação (sem o prefixo da área) abrindo na conta, no sentido, na situação e na busca dados. */
export function reconciliationHref(target: ReconciliationTarget = {}): string {
  const params = new URLSearchParams();
  if (target.accountId) params.set("accountId", target.accountId);
  if (target.direction && target.direction !== "credit") params.set("direction", target.direction);
  if (target.situation && target.situation !== "open") params.set("situation", target.situation);
  if (target.month && MONTH.test(target.month)) params.set("month", target.month);
  const search = (target.search ?? "").trim().slice(0, 80), systemSearch = (target.systemSearch ?? "").trim().slice(0, 80);
  if (search) params.set("q", search);
  if (systemSearch) params.set("sq", systemSearch);
  if (target.pane === "system" && target.direction !== "debit") params.set("pane", "system");
  const text = params.toString();
  return text ? `/financeiro/conciliacao?${text}` : "/financeiro/conciliacao";
}
export type ReconciliationInitial = {
  accountId: string | null; direction: BankDirection; situation: BankSituationFilter; month: string;
  search: string; systemSearch: string; pane: ReconciliationPane;
};
type RawParams = Record<string, string | string[] | undefined>;
/** Lê a URL da Conciliação. Valor inválido, ou conta que não existe, é ignorado (vale o padrão da tela). */
export function parseReconciliationQuery(raw: RawParams, accountIds: readonly string[]): ReconciliationInitial {
  const one = (key: string) => { const value = raw[key]; return (Array.isArray(value) ? value[0] : value) ?? ""; };
  const direction = (BANK_DIRECTIONS as readonly string[]).includes(one("direction")) ? one("direction") as BankDirection : "credit";
  const situation = (situationFiltersFor(direction) as readonly string[]).includes(one("situation")) ? one("situation") as BankSituationFilter : "open";
  return {
    accountId: accountIds.includes(one("accountId")) ? one("accountId") : null, direction, situation,
    month: MONTH.test(one("month")) ? one("month") : "",
    search: one("q").trim().slice(0, 80), systemSearch: direction === "credit" ? one("sq").trim().slice(0, 80) : "",
    pane: direction === "credit" && one("pane") === "system" ? "system" : "bank",
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Seleção
// ---------------------------------------------------------------------------------------------------------------------
type Picked = { id: string };
export type EntryLike = Picked & { amountCents: number; postedOn: string; situation: BankSituation; refundOf?: { id: string } | null };
export type ReceiptLike = Picked & { amountCents: number; matched?: boolean; bankState?: ReceiptBankState };
export type RefundLike = Picked & { amountCents: number };

export const isPicked = (list: readonly Picked[], id: string) => list.some(item => item.id === id);
export function toggled<T extends Picked>(list: readonly T[], item: T): T[] {
  return isPicked(list, item.id) ? list.filter(current => current.id !== item.id) : [...list, item];
}

export type PickState = { picked: boolean; allowed: boolean; reason: string | null };
const MANY_ENTRIES = "Com mais de uma entrada do banco marcada, só uma entrada do sistema pode ser ligada.";
const MANY_RECEIPTS = "Com mais de uma entrada do sistema marcada, só uma entrada do banco pode ser ligada.";
const ENTRY_LIMIT = `Limite de ${MATCH_MAX_ENTRIES} entradas do banco por conciliação.`;
const RECEIPT_LIMIT = `Limite de ${MATCH_MAX_RECEIPTS} entradas do sistema por conciliação.`;

/** Posso marcar (ou desmarcar) este movimento do banco? Conciliado não se marca: primeiro desfaz. */
export function entryPickState(direction: BankDirection, entry: EntryLike, entries: readonly Picked[], receiptCount: number): PickState {
  const picked = isPicked(entries, entry.id);
  if (picked) return { picked, allowed: true, reason: null };
  if (entry.situation === "matched") return { picked, allowed: false, reason: "Já conciliada. Para mudar, use Desfazer." };
  if (entry.refundOf) return { picked, allowed: false, reason: "Já descontada de uma entrada conciliada. Para mudar, desfaça a conciliação dela." };
  if (direction === "debit") {
    return entries.length < CLASSIFY_MAX_ENTRIES ? { picked, allowed: true, reason: null }
      : { picked, allowed: false, reason: `Limite de ${CLASSIFY_MAX_ENTRIES} saídas por vez.` };
  }
  if (canSelectMore("entry", entries.length, receiptCount)) return { picked, allowed: true, reason: null };
  return { picked, allowed: false, reason: entries.length >= MATCH_MAX_ENTRIES ? ENTRY_LIMIT : MANY_RECEIPTS };
}
/** Posso marcar (ou desmarcar) esta entrada do sistema? */
export function receiptPickState(receipt: ReceiptLike, entryCount: number, receipts: readonly Picked[]): PickState {
  const picked = isPicked(receipts, receipt.id);
  if (picked) return { picked, allowed: true, reason: null };
  if (receipt.matched) return { picked, allowed: false, reason: "Já ligada a outro movimento do banco." };
  if (receipt.bankState === "cash") return { picked, allowed: false, reason: "Recebida em dinheiro ou em conta fora do banco da pousada: não passa pelo banco e não precisa de extrato." };
  if (canSelectMore("receipt", entryCount, receipts.length)) return { picked, allowed: true, reason: null };
  return { picked, allowed: false, reason: receipts.length >= MATCH_MAX_RECEIPTS ? RECEIPT_LIMIT : MANY_ENTRIES };
}
/**
 * Aviso fixo no topo de cada coluna quando a regra "vários de um lado, um do outro" está travando aquele lado.
 * Os lados são chamados pelo nome que aparece na tela ("No banco" / "No sistema"): no celular só um deles fica à vista,
 * então "à direita" e "à esquerda" não querem dizer nada.
 */
export function sideRule(side: "entry" | "receipt", entryCount: number, receiptCount: number): string | null {
  if (canSelectMore(side, entryCount, receiptCount)) return null;
  if (side === "entry") return entryCount >= MATCH_MAX_ENTRIES ? ENTRY_LIMIT : `${MANY_RECEIPTS} Desmarque entradas em “No sistema” para juntar várias entradas do banco.`;
  return receiptCount >= MATCH_MAX_RECEIPTS ? RECEIPT_LIMIT : `${MANY_ENTRIES} Desmarque entradas em “No banco” para juntar várias entradas do sistema.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Par automático: marcou de um lado, o outro lado é procurado sozinho
// ---------------------------------------------------------------------------------------------------------------------
/**
 * side = lado em que a pessoa marcou. outcome: null = procurando; paired = o outro lado veio sozinho (ou foi escolhido
 * entre os possíveis); choices = há mais de um possível; none = nenhum; failed = a busca falhou; manual = a pessoa
 * marcou o outro lado por conta própria, e a tela não mexe mais na escolha dela.
 */
export type PairLink = { side: ReconciliationPane; outcome: null | "paired" | "choices" | "none" | "failed" | "manual"; optionIds: string[] };
export type PairItem = { id: string; amountCents: number; date: string; names: readonly (string | null)[] };
export const PAIR_MAX_OPTIONS = 4;
/**
 * Só vira par o que tem exatamente o mesmo valor e até 10 dias de distância. Havendo mais de um, decide o nome (hóspede =
 * quem pagou); se o nome também não separa, ninguém é marcado: devolve os possíveis para a pessoa escolher.
 * complete = false quando a busca não trouxe tudo: aí nunca marca sozinho.
 */
export function findPair(items: readonly PairItem[], reference: { amountCents: number; postedOn: string; names: readonly (string | null)[] }, complete = true): { pairId: string | null; optionIds: string[] } {
  const options = items.map(item => ({ id: item.id, near: proximity(item, reference),
    named: item.names.some(name => reference.names.some(other => samePerson(name, other))) }))
    .filter(option => option.near.suggestion)
    .sort((a, b) => Number(b.named) - Number(a.named) || a.near.dayDistance - b.near.dayDistance);
  const named = options.filter(option => option.named);
  const sure = !complete ? null : options.length === 1 ? options[0] : named.length === 1 ? named[0] : null;
  return { pairId: sure?.id ?? null, optionIds: options.slice(0, PAIR_MAX_OPTIONS).map(option => option.id) };
}
/** Sem nenhuma de mesmo valor: as mais parecidas (dentro da diferença aceita, até 30 dias) para oferecer, nunca para marcar sozinho. */
export function similarIds(items: readonly { id: string; amountCents: number; date: string }[], reference: { amountCents: number; postedOn: string }): string[] {
  return items.filter(item => matchDifference([reference.amountCents], [item.amountCents]).state !== "over_limit" && proximity(item, reference).dayDistance <= 30)
    .slice(0, 3).map(item => item.id);
}
/** Frase da barra enquanto o par é procurado. null = vale a frase normal da seleção. */
export function pairHint(link: PairLink | null, kind: SelectionPlan["kind"], cents: number): string | null {
  if (!link || link.outcome === "manual") return null;
  const other = link.side === "bank" ? "No sistema" : "No banco";
  if (link.outcome === "paired") return kind === "exact" ? "Encontramos o par: mesmo valor. Confira e confirme." : null;
  if (link.outcome === null) return `Procurando ${money(cents)} em “${other}”…`;
  if (link.outcome === "choices") return `Mais de uma pendente de ${money(cents)} em “${other}”. Qual é o par?`;
  if (link.outcome === "failed") return `Não foi possível procurar o par sozinho agora. Procure aqui ou marque em “${other}”.`;
  return link.side === "bank" ? `Nenhuma pendente de ${money(cents)} em “No sistema” perto desta data. Procure aqui ou, se não é de hóspede, classifique.`
    : `Nenhuma pendente de ${money(cents)} em “No banco” perto desta data. Procure aqui, se o valor entrou diferente.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Barra de seleção
// ---------------------------------------------------------------------------------------------------------------------
export type SelectionPlan = {
  kind: "none" | "debits" | "bank_only" | "system_only" | "exact" | "within_limit" | "over_limit";
  /** bank = só o que entrou; refunds = devoluções a descontar (positivo). */
  bank: { count: number; cents: number }; system: { count: number; cents: number }; refunds: { count: number; cents: number };
  /** banco − sistema; null enquanto um dos lados está vazio. */
  difference: MatchDifference | null;
  canMatch: boolean; needsConfirmation: boolean; canClassify: boolean;
  /** Entrou mais do que está no sistema: parte pode ter sido devolvida ao hóspede. */
  canDeduct: boolean;
  matchLabel: string | null;
  /** Frase curta que diz o próximo passo (ou por que não dá para conciliar). */
  hint: string;
};
export function selectionPlan(direction: BankDirection, entries: readonly EntryLike[], receipts: readonly ReceiptLike[], deducted: readonly RefundLike[] = []): SelectionPlan {
  const bank = { count: entries.length, cents: entries.reduce((sum, entry) => sum + entry.amountCents, 0) };
  const system = { count: receipts.length, cents: receipts.reduce((sum, receipt) => sum + receipt.amountCents, 0) };
  const refunds = { count: deducted.length, cents: deducted.reduce((sum, refund) => sum + Math.abs(refund.amountCents), 0) };
  const base = { bank, system, refunds, difference: null, canMatch: false, needsConfirmation: false, canClassify: false, canDeduct: false, matchLabel: null };
  if (direction === "debit") {
    return bank.count ? { ...base, kind: "debits", canClassify: true, hint: "Escolha a categoria destas saídas." }
      : { ...base, kind: "none", hint: "Marque as saídas que quer classificar." };
  }
  if (!bank.count && !system.count) return { ...base, kind: "none", hint: "Marque uma entrada do banco e a entrada do sistema que corresponde a ela." };
  if (!system.count) {
    return { ...base, kind: "bank_only", canClassify: true,
      hint: "Agora marque em “No sistema” a entrada que corresponde. Se este dinheiro não é de hóspede, classifique." };
  }
  if (!bank.count) return { ...base, kind: "system_only", hint: "Agora marque em “No banco” a entrada do banco que pagou esta entrada do sistema." };
  const difference = matchDifference([...entries, ...deducted.map(refund => ({ amountCents: -Math.abs(refund.amountCents) }))].map(entry => entry.amountCents), receipts.map(receipt => receipt.amountCents));
  if (difference.state === "exact") {
    return { ...base, kind: "exact", difference, canMatch: true, matchLabel: "Conciliar", hint: refunds.count ? "Os valores fecham, já descontada a devolução." : "Os valores fecham." };
  }
  const gap = money(Math.abs(difference.differenceCents));
  const side = difference.differenceCents > 0 ? "a mais" : "a menos";
  const canDeduct = difference.differenceCents > 0;
  if (difference.state === "within_limit") {
    return { ...base, kind: "within_limit", difference, canDeduct, canMatch: true, needsConfirmation: true,
      matchLabel: `Conciliar com diferença de ${gap}`, hint: `O banco tem ${gap} ${side} que o sistema.` };
  }
  return { ...base, kind: "over_limit", difference, canDeduct,
    hint: `O banco tem ${gap} ${side} que o sistema. O máximo aceito aqui é ${money(difference.limitCents)}: confira o que está marcado${canDeduct ? " ou desconte o que foi devolvido ao hóspede" : ""}.` };
}
/** Texto da confirmação de "conciliar com diferença". */
export function differenceExplanation(difference: MatchDifference): string {
  const gap = money(Math.abs(difference.differenceCents));
  return difference.differenceCents > 0
    ? `Entrou no banco ${gap} a mais do que está registrado no sistema. A conciliação fica gravada com essa diferença anotada.`
    : `Entrou no banco ${gap} a menos do que está registrado no sistema (taxa ou desconto, por exemplo). A conciliação fica gravada com essa diferença anotada.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Classificar
// ---------------------------------------------------------------------------------------------------------------------
export type ClassifyDraft = { categoryCode: string; note: string; reservationReference: string };
/** Mensagem de erro do formulário, ou null quando pode enviar. Espelha a validação da rota. */
export function classifyDraftError(draft: ClassifyDraft): string | null {
  if (!draft.categoryCode) return "Escolha uma categoria.";
  const reference = draft.reservationReference.trim();
  if (reference && !RESERVATION_REFERENCE_PATTERN.test(reference)) return "Código da reserva: use letras sem acento, números, espaço, vírgula, ponto, barra ou hífen.";
  if (draft.note.trim().length > CATEGORY_NOTE_MAX) return `A observação pode ter até ${CATEGORY_NOTE_MAX} caracteres.`;
  return null;
}
export function classifyBody(accountId: string, entryIds: readonly string[], draft: ClassifyDraft) {
  return { accountId, entryIds: [...entryIds], categoryCode: draft.categoryCode,
    note: draft.note.trim() || null, reservationReference: draft.reservationReference.trim() || null };
}
/** Aviso depois de classificar: quantos passaram, se ainda falta conciliar (pending) e, se algum foi recusado, por quê. */
export function classifyNotice(result: { done: number; total: number; failed: { error: string }[] }, label: string, pending = false): string {
  const done = `${plural(result.done, "movimento classificado", "movimentos classificados")} como “${label}”.${pending && result.done > 0
    ? result.done === 1 ? " Continua em Pendentes até ser ligado a uma entrada do sistema." : " Continuam em Pendentes até serem ligados a uma entrada do sistema." : ""}`;
  if (!result.failed.length) return done;
  return `${done} ${plural(result.failed.length, "ficou de fora", "ficaram de fora")}: ${result.failed[0].error}`;
}
/** Aviso quando a gravação parou no meio do lote: diz quantos ficaram sem gravar. null = foi até o fim. */
export function classifyInterruption(result: { done: number; total: number; failed: { error: string }[]; interrupted?: boolean }): string | null {
  if (!result.interrupted) return null;
  const missing = Math.max(0, result.total - result.done - result.failed.length);
  return `A gravação parou no meio por uma falha de comunicação: ${plural(missing, "movimento não foi gravado", "movimentos não foram gravados")} e ${missing === 1 ? "continua como estava" : "continuam como estavam"}. A lista já mostra o que ficou gravado; marque ${missing === 1 ? "o que faltou" : "os que faltaram"} e classifique de novo.`;
}
