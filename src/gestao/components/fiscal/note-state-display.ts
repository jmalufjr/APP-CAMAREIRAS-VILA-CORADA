/**
 * Como a tela escreve o estado de uma nota (hospedagem ou consumo): rótulo, cor e frase por extenso.
 * Uma única regra para o selo da lista, o selo do topo da reserva, o mapa e o painel "Notas fiscais": o mesmo
 * estado aparece com o mesmo nome nos quatro lugares.
 *
 * Os estados e rótulos oficiais vêm de notes-contract.ts. O que o contrato ainda não trouxer cai nos textos
 * daqui, e um estado que a tela não conhece aparece com rótulo neutro ("A conferir"): nunca verde, nunca "Pendente".
 * Sem I/O e sem React.
 */
import {
  isHandAdjustedCharge, isImportedConsumption, lodgingNoteExpectedCents,
} from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import {
  NOTE_KINDS, NOTE_KIND_LABELS, NOTE_STATE_DESCRIPTIONS, NOTE_STATE_LABELS, NOTE_STATE_TONES,
  type NoteKind, type NoteTone,
} from "@/gestao/lib/integrations/fiscal/notes-contract";

/** Estado como chega do servidor: os do contrato ou qualquer outro texto curto. */
export type ShownNoteState = string;

/** Nota emitida em ambiente de teste: nunca conta como "Emitida". */
export const TEST_NOTE_STATE = "test";
/** Só histórico: consumo que já saiu dentro de uma nota de hospedagem ANTIGA. Consumo novo nunca fica neste estado. */
export const INCLUDED_IN_LODGING_STATE = "included_in_lodging";
/** Conta de consumo aberta ou fechada sem pagamento: a nota só sai depois de paga. */
export const AWAITING_PAYMENT_STATE = "awaiting_payment";
/** Só de exibição: nota de hospedagem ainda não emitida porque a estadia não terminou. */
export const AFTER_CHECKOUT_STATE = "after_checkout";

export const UNKNOWN_NOTE_STATE_LABEL = "A conferir";

const LOCAL_LABELS: Record<string, string> = {
  [TEST_NOTE_STATE]: "Teste",
  [INCLUDED_IN_LODGING_STATE]: "Incluído na hospedagem (nota antiga)",
  [AWAITING_PAYMENT_STATE]: "Aguardando pagamento da conta",
  [AFTER_CHECKOUT_STATE]: "Após o check-out",
};
const LOCAL_DESCRIPTIONS: Record<NoteKind, Record<string, string>> = {
  lodging: {
    [TEST_NOTE_STATE]: "Nota de hospedagem de teste, sem valor fiscal",
    [AFTER_CHECKOUT_STATE]: "A nota de hospedagem só pode ser emitida depois do check-out",
  },
  consumption: {
    [TEST_NOTE_STATE]: "Nota de consumo de teste, sem valor fiscal",
    [INCLUDED_IN_LODGING_STATE]: "O consumo desta reserva já saiu em uma nota de hospedagem antiga",
    [AWAITING_PAYMENT_STATE]: "Conta de consumo ainda não paga: a nota sai depois do pagamento",
  },
};
const UNKNOWN_DESCRIPTIONS: Record<NoteKind, string> = {
  lodging: "Situação da nota de hospedagem a conferir",
  consumption: "Situação da nota de consumo a conferir",
};

const own = <T,>(map: Readonly<Record<string, T>>, key: string): T | undefined => Object.hasOwn(map, key) ? map[key] : undefined;
const TONES: readonly string[] = ["neutral", "pending", "success", "danger"];

export function noteStateLabel(state: ShownNoteState): string {
  return own(NOTE_STATE_LABELS as Record<string, string>, state) ?? own(LOCAL_LABELS, state) ?? UNKNOWN_NOTE_STATE_LABEL;
}
/** Cor do estado. Nota de teste e estado desconhecido nunca ficam verdes. */
export function noteStateTone(state: ShownNoteState): NoteTone {
  const tone = own(NOTE_STATE_TONES as Record<string, NoteTone>, state);
  if (!tone || !TONES.includes(tone)) return "neutral";
  return state === TEST_NOTE_STATE && tone === "success" ? "neutral" : tone;
}
export function noteStateDescription(kind: NoteKind, state: ShownNoteState): string {
  return own(NOTE_STATE_DESCRIPTIONS[kind] as Record<string, string>, state) ?? own(LOCAL_DESCRIPTIONS[kind], state) ?? UNKNOWN_DESCRIPTIONS[kind];
}
/** Texto curto do selo, por exemplo "Hospedagem: Emitida". */
export function noteSealLabel(kind: NoteKind, state: ShownNoteState): string {
  return `${NOTE_KIND_LABELS[kind]}: ${noteStateLabel(state)}`;
}

export type NoteDisplayContext = {
  /** Estágio da estadia (reserved, hosted, finalized, canceled, blocked, maintenance). */
  stage?: string | null;
  /** O check-out já passou? Quando informado, vale mais que o estágio. */
  checkoutPassed?: boolean | null;
  /**
   * true quando as notas de consumo lidas são do ambiente de teste e o servidor ainda não separa "teste" de
   * "emitida". Com o servidor novo (que manda o estado "test" e hasTestNote) fica sempre false.
   */
  testEnvironment?: boolean;
};

/** Sem estadia não há nota de hospedagem a emitir. */
const NO_LODGING_NOTE_STAGES = ["canceled", "blocked", "maintenance"];
/** Bloqueio e manutenção não têm conta de consumo. Reserva cancelada pode ter: consumo pago sem nota continua pendente. */
const NO_CONSUMPTION_NOTE_STAGES = ["blocked", "maintenance"];
const BEFORE_CHECKOUT_STAGES = ["reserved", "hosted"];

/**
 * Estado que a tela mostra a partir do estado lido:
 * - reserva cancelada, bloqueio ou manutenção sem nota de hospedagem não tem o que emitir ("não se aplica");
 *   o consumo de uma reserva cancelada só é "não se aplica" quando não há consumo (é o que a leitura já diz);
 * - nota de hospedagem que ainda não pode ser emitida (antes do check-out) não é pendência ("após o check-out"),
 *   venha ela como "pendente" (selos) ou como "não se aplica" (painel da reserva): o nome na tela é o mesmo;
 * - nota de consumo emitida no ambiente de teste é "teste", nunca "emitida".
 * Qualquer nota que já exista continua visível como está.
 */
export function shownNoteState(kind: NoteKind, state: ShownNoteState | null | undefined, context: NoteDisplayContext = {}): ShownNoteState {
  if (typeof state !== "string" || !state) return "unavailable";
  const stage = context.stage ?? "";
  if (state === "pending" && (kind === "lodging" ? NO_LODGING_NOTE_STAGES : NO_CONSUMPTION_NOTE_STAGES).includes(stage)) return "not_applicable";
  if (kind === "lodging" && (state === "pending" || state === "not_applicable") && !NO_LODGING_NOTE_STAGES.includes(stage)) {
    const before = typeof context.checkoutPassed === "boolean" ? !context.checkoutPassed : BEFORE_CHECKOUT_STAGES.includes(stage);
    if (before) return AFTER_CHECKOUT_STATE;
  }
  if (kind === "consumption" && state === "issued" && context.testEnvironment) return TEST_NOTE_STATE;
  return state;
}

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Existe nota de teste para o consumo desta reserva? Lê hasTestNote onde o servidor o colocar (no resumo de
 * consumo ou no resumo da reserva). undefined = o servidor não informou.
 */
export function readHasTestNote(summary: unknown): boolean | undefined {
  if (!isRecord(summary)) return undefined;
  const consumption = isRecord(summary.consumption) ? summary.consumption.hasTestNote : undefined;
  const value = typeof consumption === "boolean" ? consumption : summary.hasTestNote;
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Contexto de teste para os selos: com o servidor antigo (sem hasTestNote), nota "emitida" lida do ambiente de
 * teste aparece como "teste"; com o servidor novo, o estado já vem certo e a tela só acrescenta a marca de teste.
 */
export function testNoteContext(summary: unknown, environment?: string | null): { testEnvironment: boolean; hasTestNote: boolean } {
  const informed = readHasTestNote(summary);
  return { testEnvironment: informed === undefined && environment === "homologation", hasTestNote: informed === true };
}

export const TEST_NOTE_MARK = "há nota de teste, sem valor fiscal";
export const AMOUNT_DIFFERENCE_MARK = "conferir diferença";

export type NoteLine = {
  kind: NoteKind; state: ShownNoteState; tone: NoteTone;
  /** "Hospedagem: Emitida" */ label: string;
  /** Frase por extenso (tooltip do mapa, title e leitor de tela). */ text: string;
  /** Marca de nota de teste ao lado de um estado real. */ testMark: boolean;
  /** Nota de hospedagem emitida com valor diferente do valor atual da reserva. */ differs: boolean;
};
export type NoteLinesInput = {
  lodging?: ShownNoteState | null; consumption?: ShownNoteState | null;
  hasTestNote?: boolean; lodgingDiffers?: boolean;
};

/** Uma linha por nota (hospedagem e consumo), já com o estado de exibição. null/ausente = sem notas a mostrar. */
export function noteLines(notes: NoteLinesInput | null | undefined, context: NoteDisplayContext = {}): NoteLine[] {
  if (!notes) return [];
  return NOTE_KINDS.map(kind => {
    const state = shownNoteState(kind, notes[kind], context);
    const testMark = kind === "consumption" && notes.hasTestNote === true && state !== TEST_NOTE_STATE;
    const differs = kind === "lodging" && notes.lodgingDiffers === true && state === "issued";
    const extra = [differs ? "valor diferente do valor atual da reserva" : "", testMark ? TEST_NOTE_MARK : ""].filter(Boolean);
    return {
      kind, state, testMark, differs,
      tone: differs ? "pending" : noteStateTone(state),
      label: noteSealLabel(kind, state) + (differs ? ` · ${AMOUNT_DIFFERENCE_MARK}` : "") + (testMark ? " (há nota de teste)" : ""),
      text: [noteStateDescription(kind, state), ...extra].join(" · "),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Diferença entre a nota de hospedagem emitida e o valor atual da reserva
// ---------------------------------------------------------------------------------------------------------------

type ChargeLike = {
  kind: string; source?: string; status: string; amountCents: number;
  sourceAmountCents?: number | null; localItems?: readonly unknown[] | null; sourceKey?: string | null;
};
/**
 * Consumo importado do aplicativo cujo valor foi corrigido à mão na reserva. Ele NÃO vai para a nota de hospedagem:
 * tem nota de consumo com os itens corrigidos, ou fica pendente até o ajuste ser desfeito ou os itens corrigidos.
 * A regra é a de consumption-note-routing.ts (a mesma do servidor); aqui não há regra própria.
 */
export function isHandAdjustedConsumption(charge: ChargeLike): boolean {
  return isImportedConsumption(charge) && isHandAdjustedCharge(charge);
}
/** Acima disto os valores possíveis de nota antiga não são calculados (são 2^n combinações). */
const OLD_NOTE_MAX_CHARGES = 12;
/**
 * Quanto a nota de hospedagem deveria valer hoje:
 * - lodgingOnlyCents: nota só de hospedagem, diárias + extras, sem consumo nenhum (é a nota NOVA, sempre);
 * - totalCents: nota antiga com todo o consumo junto (modelo "total");
 * - oldNoteCents: valores que uma nota só de hospedagem ANTIGA pode ter tido, quando a regra antiga ainda colocava
 *   parte do consumo dentro dela (diárias + extras + alguma combinação dos consumos da reserva).
 * stayTotalCents é o total da estadia já com todo o consumo ativo somado.
 * A conta é a de consumption-note-routing.ts (lodgingNoteExpectedCents), a mesma que o servidor usa.
 */
export function lodgingNoteExpectedAmounts(stayTotalCents: number, charges: readonly ChargeLike[]): { totalCents: number; lodgingOnlyCents: number; oldNoteCents: number[] } {
  const lodgingOnlyCents = lodgingNoteExpectedCents("lodging_only", stayTotalCents, charges);
  const consumption = charges.filter(charge => charge.status === "active" && charge.kind === "consumption").map(charge => charge.amountCents);
  return { totalCents: lodgingNoteExpectedCents("total", stayTotalCents, charges), lodgingOnlyCents, oldNoteCents: oldLodgingNoteAmounts(lodgingOnlyCents, consumption) };
}
/**
 * Valores que uma nota só de hospedagem ANTIGA pode ter tido: diárias + extras + alguma combinação dos consumos da
 * reserva (a regra antiga colocava parte do consumo dentro dela). Com consumos demais, não calcula (lista vazia).
 */
export function oldLodgingNoteAmounts(lodgingOnlyCents: number, consumptionCents: readonly number[]): number[] {
  let sums = new Set<number>();
  if (consumptionCents.length <= OLD_NOTE_MAX_CHARGES) for (const cents of consumptionCents) sums = new Set([...sums, cents, ...[...sums].map(sum => sum + cents)]);
  return [...sums].map(sum => lodgingOnlyCents + sum);
}
export type LodgingExpectedAmounts = { totalCents?: number | null; lodgingOnlyCents?: number | null; oldNoteCents?: readonly number[] | null };
/**
 * A nota emitida vale diferente do que a reserva vale hoje? Só responde "sim" com os dois valores em mãos;
 * sem o valor atual (leitura que falhou) não acusa diferença. Nota só de hospedagem ANTIGA, que saiu levando parte
 * do consumo pela regra antiga, não é diferença: o valor dela bate com um dos valores de oldNoteCents. Nota que o
 * servidor já sabe que é NOVA (oldRule = false, pelo texto e pela data gravados nela) não ganha essa folga.
 */
export function lodgingNoteDiffers(lodging: { state?: string | null; amountCents?: number | null; scope?: string | null; oldRule?: boolean | null } | null | undefined,
  expected: LodgingExpectedAmounts | null | undefined): boolean {
  if (!lodging || lodging.state !== "issued" || typeof lodging.amountCents !== "number" || !expected) return false;
  const current = lodging.scope === "lodging_only" ? expected.lodgingOnlyCents : expected.totalCents;
  if (lodging.scope === "lodging_only" && lodging.oldRule !== false && expected.oldNoteCents?.includes(lodging.amountCents)) return false;
  return typeof current === "number" && current !== lodging.amountCents;
}
