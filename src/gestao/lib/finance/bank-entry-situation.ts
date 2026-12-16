/**
 * Regras puras da conciliação bancária (sem banco de dados, sem tela).
 *
 * Movimento do extrato = sentido (entrada ou saída) × situação:
 *   - Entrada: "Conciliada" (ligada a entradas do sistema) · "Não precisa conciliar" (categoria que não é recebimento de
 *     hóspede) · "Pendente" (sem categoria, ou com categoria que só diz o que parece ser e ainda espera a entrada do sistema).
 *   - Saída:   "Classificada" · "Pendente". Saída nunca é conciliada com entrada do sistema.
 * Entrada do sistema (recebimento): "Conciliada" (ligada ao extrato) · "Pendente" · "Não passa no banco" (dinheiro e Conta da Érika).
 * Os limites abaixo espelham gestao.match_bank_statement_group e gestao.categorize_bank_statement_entry.
 */

export type BankDirection = "credit" | "debit";
export const BANK_DIRECTIONS: readonly BankDirection[] = ["credit", "debit"];
export const BANK_DIRECTION_LABELS: Record<BankDirection, string> = { credit: "Entradas", debit: "Saídas" };

export type BankSituation = "open" | "matched" | "classified";
export type BankSituationFilter = BankSituation | "all";
export const BANK_SITUATION_FILTERS: readonly BankSituationFilter[] = ["open", "matched", "classified", "all"];
export const BANK_SITUATION_LABELS: Record<BankSituation, string> = {
  open: "Pendente", matched: "Conciliada", classified: "Classificada",
};
export const BANK_SITUATION_FILTER_LABELS: Record<BankSituationFilter, string> = {
  open: "Pendentes", matched: "Conciliadas", classified: "Classificadas", all: "Todas",
};

/**
 * Categorias de entrada que NÃO resolvem o movimento: dizem o que o dinheiro parece ser, mas ele ainda precisa ser ligado a
 * uma entrada do sistema. Continuam em "Pendentes". Códigos de gestao.bank_entry_categories (migração 14).
 */
export const PENDING_CREDIT_CATEGORIES: readonly string[] = ["consumo_hospede", "hospedagem_sem_lancamento", "repasse_ota_pendente", "entrada_a_identificar"];
export const isPendingCategory = (code: string | null | undefined): boolean => !!code && PENDING_CREDIT_CATEGORIES.includes(code);

/** Nome da situação no sentido dado: entrada se concilia, saída se classifica. */
export function situationLabel(direction: BankDirection, situation: BankSituation): string {
  if (direction === "credit" && situation === "classified") return "Não precisa conciliar";
  return BANK_SITUATION_LABELS[situation];
}
export function situationFilterLabel(direction: BankDirection, situation: BankSituationFilter): string {
  if (direction === "credit" && situation === "classified") return "Não precisam conciliar";
  return BANK_SITUATION_FILTER_LABELS[situation];
}

export function bankDirection(amountCents: number): BankDirection {
  return amountCents > 0 ? "credit" : "debit";
}
export function bankSituation(entry: { amountCents: number; matchedAt: string | null; categoryCode: string | null }): BankSituation {
  if (entry.matchedAt && entry.amountCents > 0) return "matched";
  return entry.categoryCode && !isPendingCategory(entry.categoryCode) ? "classified" : "open";
}
/** Situações que existem em cada sentido: saída não tem "Conciliada". */
export function situationFiltersFor(direction: BankDirection | null): readonly BankSituationFilter[] {
  return direction === "debit" ? ["open", "classified", "all"] : BANK_SITUATION_FILTERS;
}

// ---------------------------------------------------------------------------------------------------------------------
// Entrada do sistema × extrato
// ---------------------------------------------------------------------------------------------------------------------
export type ReceiptBankState = "with" | "without" | "cash";
export const RECEIPT_BANK_LABELS: Record<ReceiptBankState, string> = {
  with: "Conciliada", without: "Pendente", cash: "Não passa no banco",
};
/** Filtro do lado "No sistema": a conciliar, conciliadas (ligadas ao banco ou que não passam por ele), ou todas. */
export type ReceiptScope = "open" | "matched" | "all";
export const RECEIPT_SCOPES: readonly ReceiptScope[] = ["open", "matched", "all"];
export const RECEIPT_SCOPE_LABELS: Record<ReceiptScope, string> = { open: "Pendentes", matched: "Conciliadas", all: "Todas" };
/**
 * Entrada recebida em dinheiro. A conta do banco não aceita a forma "cash", então o dinheiro que vem da Stays e do consumo
 * entra como "other" com a marca na descrição: "Dinheiro (Stays)" ou "… · dinheiro · conta …" (migração 10).
 */
export function isCashReceipt(receipt: { method: string; description?: string | null }): boolean {
  if (receipt.method === "cash") return true;
  return receipt.method === "other" && /^dinheiro \(stays\)|· dinheiro ·/i.test((receipt.description ?? "").trim());
}
/**
 * Dinheiro nunca aparece no extrato: recebido em dinheiro (ver isCashReceipt) ou lançado em conta que não é bancária (caixa).
 * O mesmo vale para a Conta da Érika e a Outros, que não são da pousada. A comprovação já foi feita na mão, então não fica pendente. Uma entrada já ligada a um crédito é sempre "Conciliada".
 */
export function receiptBankState(receipt: { method: string; description?: string | null; matched: boolean; accountKind?: string | null }): ReceiptBankState {
  if (receipt.matched) return "with";
  if (isCashReceipt(receipt)) return "cash";
  // Conta do cartão: o dinheiro ainda vai cair no banco, já sem a taxa. Fica pendente até haver os dados da maquininha.
  if (receipt.accountKind != null && receipt.accountKind !== "bank" && receipt.accountKind !== "card") return "cash";
  return "without";
}

// ---------------------------------------------------------------------------------------------------------------------
// Nome do pagador
// ---------------------------------------------------------------------------------------------------------------------
const NAME_TOKEN = /^[\p{L}][\p{L}.'&-]*$/u;
/**
 * Extrai o nome de quem pagou do fim da descrição do banco.
 * "Pix - Recebido · 02/08 10:15 12345678901 MARIA DA SILVA" -> "MARIA DA SILVA".
 * Só olha o detalhe (depois do último " · "); sem detalhe, ou detalhe terminando em número, devolve null.
 */
export function payerName(description: string): string | null {
  const cut = description.lastIndexOf("·");
  if (cut < 0) return null;
  const tokens = description.slice(cut + 1).trim().split(/\s+/).filter(Boolean);
  const name: string[] = [];
  for (let index = tokens.length - 1; index >= 0 && NAME_TOKEN.test(tokens[index]); index -= 1) name.unshift(tokens[index]);
  const text = name.join(" ");
  return text.replace(/[^\p{L}]/gu, "").length >= 3 ? text : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Grupo de conciliação e diferença aceita
// ---------------------------------------------------------------------------------------------------------------------
export const MATCH_MAX_ENTRIES = 20;
export const MATCH_MAX_RECEIPTS = 50;
export const CLASSIFY_MAX_ENTRIES = 100;
export const CATEGORY_CODE_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
export const RESERVATION_REFERENCE_PATTERN = /^[A-Za-z0-9/ ,.-]{1,80}$/;
export const CATEGORY_NOTE_MAX = 300;
/**
 * Códigos de reserva dentro do texto livre da classificação ("AB12C, AB13D" -> os dois; "Suite 3" -> nenhum).
 * Código da Stays: 5 caracteres, com letra e número. Só eles viram link para a reserva.
 */
export function reservationCodes(text: string | null | undefined): string[] {
  return [...new Set((text ?? "").split(/[^A-Za-z0-9]+/).filter(part => /^(?=.*[A-Za-z])(?=.*[0-9])[A-Za-z0-9]{5}$/.test(part)))];
}

/** Saída que é (ou pode ser) devolução a hóspede: só ela pode ser descontada de uma entrada conciliada. */
export const REFUND_CATEGORY = "devolucao_hospede";
export const MATCH_MAX_REFUNDS = 20;
/** O extrato corta o nome no fim: basta o primeiro nome igual e o segundo começar igual. */
export function samePerson(a: string | null, b: string | null): boolean {
  const words = (value: string | null) => (value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/\s+/).filter(Boolean);
  const [first, second] = [words(a), words(b)];
  if (first.length < 2 || second.length < 2 || first[0] !== second[0]) return false;
  return first[1].startsWith(second[1]) || second[1].startsWith(first[1]);
}

export type MatchShape = "ok" | "empty" | "many_to_many" | "too_many";
/** N créditos ↔ 1 entrada, ou 1 crédito ↔ N entradas. Nunca vários dos dois lados. */
export function matchShape(entryCount: number, receiptCount: number): MatchShape {
  if (entryCount < 1 || receiptCount < 1) return "empty";
  if (entryCount > MATCH_MAX_ENTRIES || receiptCount > MATCH_MAX_RECEIPTS) return "too_many";
  if (entryCount > 1 && receiptCount > 1) return "many_to_many";
  return "ok";
}
/** Com o que já está marcado, ainda dá para marcar mais um item deste lado? */
export function canSelectMore(side: "entry" | "receipt", entryCount: number, receiptCount: number): boolean {
  return side === "entry"
    ? entryCount < MATCH_MAX_ENTRIES && (entryCount === 0 || receiptCount <= 1)
    : receiptCount < MATCH_MAX_RECEIPTS && (receiptCount === 0 || entryCount <= 1);
}

/** Maior diferença aceita: 20% do total do banco ou R$ 100,00, o que for maior (divisão inteira, como no banco). */
export function differenceLimitCents(bankTotalCents: number): number {
  return Math.max(10_000, Math.floor((bankTotalCents * 20) / 100));
}
export type MatchDifference = {
  bankCents: number; systemCents: number;
  /** banco − sistema. Positivo: o banco recebeu a mais. */
  differenceCents: number; limitCents: number;
  state: "exact" | "within_limit" | "over_limit";
};
export function matchDifference(bankAmounts: readonly number[], receiptAmounts: readonly number[]): MatchDifference {
  const bankCents = bankAmounts.reduce((sum, value) => sum + value, 0);
  const systemCents = receiptAmounts.reduce((sum, value) => sum + value, 0);
  const differenceCents = bankCents - systemCents;
  const limitCents = differenceLimitCents(bankCents);
  return { bankCents, systemCents, differenceCents, limitCents,
    state: differenceCents === 0 ? "exact" : Math.abs(differenceCents) <= limitCents ? "within_limit" : "over_limit" };
}

// ---------------------------------------------------------------------------------------------------------------------
// Sugestões: entradas do sistema ordenadas pela proximidade com o que está marcado no banco
// ---------------------------------------------------------------------------------------------------------------------
export type MatchReference = { amountCents: number; postedOn: string };
export const SUGGESTION_MAX_DAYS = 10;

const dayNumber = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000) : Number.NaN;
};
/** Dias entre duas datas AAAA-MM-DD (sempre positivo). NaN se alguma for inválida. */
export function dayDistance(a: string, b: string): number {
  return Math.abs(dayNumber(a) - dayNumber(b));
}
/** Vários créditos marcados: a referência é a soma dos valores e a data mais recente. */
export function referenceFor(entries: readonly { amountCents: number; postedOn: string }[]): MatchReference | null {
  if (!entries.length) return null;
  return { amountCents: entries.reduce((sum, entry) => sum + entry.amountCents, 0),
    postedOn: entries.reduce((latest, entry) => entry.postedOn > latest ? entry.postedOn : latest, entries[0].postedOn) };
}
export type Proximity = { amountDeltaCents: number; dayDistance: number; suggestion: boolean };
export function proximity(candidate: { amountCents: number; date: string }, reference: MatchReference): Proximity {
  const amountDeltaCents = Math.abs(candidate.amountCents - reference.amountCents);
  const days = dayDistance(candidate.date, reference.postedOn);
  return { amountDeltaCents, dayDistance: days, suggestion: amountDeltaCents === 0 && days <= SUGGESTION_MAX_DAYS };
}
/**
 * Ordena sem alterar a lista recebida. Com referência: mesmo valor primeiro, depois valor mais próximo, depois data mais
 * próxima. Sem referência (nada marcado no banco): mais recentes primeiro. O desempate final é sempre data e id.
 */
export function rankCandidates<T extends { id: string; amountCents: number; date: string }>(
  candidates: readonly T[], reference: MatchReference | null): T[] {
  const recent = (a: T, b: T) => a.date === b.date ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.date < b.date ? 1 : -1;
  if (!reference) return [...candidates].sort(recent);
  const scored = candidates.map(candidate => ({ candidate, score: proximity(candidate, reference) }));
  scored.sort((a, b) => {
    if (a.score.amountDeltaCents !== b.score.amountDeltaCents) return a.score.amountDeltaCents - b.score.amountDeltaCents;
    const days = (Number.isFinite(a.score.dayDistance) ? a.score.dayDistance : Infinity) - (Number.isFinite(b.score.dayDistance) ? b.score.dayDistance : Infinity);
    if (days !== 0 && !Number.isNaN(days)) return days;
    return recent(a.candidate, b.candidate);
  });
  return scored.map(item => item.candidate);
}

// ---------------------------------------------------------------------------------------------------------------------
// Busca
// ---------------------------------------------------------------------------------------------------------------------
/** Texto de busca sem os caracteres que quebram o filtro do banco (vírgula, parênteses, %, *, aspas, barra invertida). */
export function cleanSearch(value: string): string {
  return value.replace(/[^\p{L}\p{N}\s./-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
}
/**
 * Valor procurado na busca, como intervalo em centavos (sem sinal). Com centavos ("150,35" ou "150.35") é exato; sem
 * centavos ("150") vale de 150,00 a 150,99, para achar o valor sem precisar saber os centavos. null = não é valor.
 */
export function searchAmountRange(value: string): { from: number; to: number } | null {
  const text = value.trim().replace(/,$/, "");
  const dotted = /^(?:[-+]\s*)?(?:R\$\s*)?(\d{1,9})\.(\d{2})$/i.exec(text);
  if (dotted) {
    const cents = Number(dotted[1]) * 100 + Number(dotted[2]);
    return cents > 0 ? { from: cents, to: cents } : null;
  }
  const cents = searchAmountCents(text);
  return cents === null ? null : { from: cents, to: text.includes(",") ? cents : cents + 99 };
}
/**
 * A busca deve olhar textos (nome, descrição)? Um valor curto não: "150" aparece dentro de horário, CPF e documento, e a
 * lista viria cheia de linha que não tem nada a ver. Número comprido (6 dígitos ou mais) pode ser documento: olha os dois.
 */
export const searchesText = (value: string): boolean => searchAmountRange(value) === null || /^\d{6,}$/.test(value.trim());

/**
 * Se o texto parece um valor em reais ("150", "150,00", "1.234,56", "R$ 89,9", "-45,00"), devolve os centavos (sem sinal).
 * Datas, códigos e textos devolvem null.
 */
export function searchAmountCents(value: string): number | null {
  const text = value.trim().replace(/^[-+]\s*/, "").replace(/^R\$\s*/i, "").trim();
  const match = /^(\d{1,3}(?:\.\d{3})+|\d{1,9})(?:,(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1].replace(/\./g, "")) * 100 + Number((match[2] ?? "").padEnd(2, "0") || "0");
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
