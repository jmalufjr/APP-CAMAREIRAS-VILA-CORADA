/**
 * Campo "CPF ou CNPJ na nota" da confirmação de emissão (as duas notas usam o mesmo): máscara enquanto a pessoa
 * digita, conferência dos dígitos, leitura tolerante da consulta POST /gestao/api/fiscal/documento e o que a tela
 * mostra com o resultado. A máscara e a conta dos dígitos verificadores são as de tax-id.ts, as mesmas do servidor. Sem React e sem fetch direto: a consulta entra por uma função, para a regra ser testada.
 *
 * Regras:
 *  - campo vazio = nota sem identificação, como sempre foi;
 *  - número incompleto ou inválido nunca é enviado: o botão de emitir fica desabilitado;
 *  - a consulta só ajuda a preencher o nome. Se ela falhar ou demorar, a pessoa digita o nome e segue: a emissão
 *    nunca depende dela;
 *  - o nome que a consulta trouxe só entra no campo enquanto a pessoa não digitou um nome por conta própria;
 *  - não existe consulta de nome por CPF: com CPF, o nome que vem é o do hóspede da reserva. Ele nunca entra sozinho
 *    no campo (o CPF pode ser de outra pessoa): fica como sugestão, com o botão "Usar o nome do hóspede (...)".
 */
import { EMAIL_INVALID_MESSAGE, EMAIL_MAX, PHONE_INVALID_MESSAGE, cleanEmail, formatPhone, phoneDigits } from "@/gestao/lib/integrations/fiscal/contact";
import { fiscalText } from "@/gestao/lib/integrations/fiscal/nfce/text";
import { formatTaxId as formatTaxIdDigits, isValidTaxId, maskTaxId as hideTaxId, onlyDigits, type TaxIdKind } from "@/gestao/lib/integrations/fiscal/tax-id";

export type { TaxIdKind };
export const TAX_ID_KIND_LABELS: Record<TaxIdKind, string> = { cpf: "CPF", cnpj: "CNPJ" };

// ---------------------------------------------------------------------------------------------------------------
// Máscara e conferência
// ---------------------------------------------------------------------------------------------------------------

/** Só os números do que foi digitado, no máximo 14 (tamanho do CNPJ). */
export const taxIdDigits = (input: string) => onlyDigits(input).slice(0, 14);

/** Máscara que acompanha a digitação: até 11 números é CPF (000.000.000-00); do 12º em diante, CNPJ (00.000.000/0000-00). */
export function maskTaxId(input: string): string {
  return formatTaxIdDigits(input);
}

/** "529.982.247-25" ou "11.222.333/0001-81"; número de outro tamanho volta como veio. */
export function formatTaxId(value: string): string {
  const digits = onlyDigits(value);
  return digits.length === 11 || digits.length === 14 ? maskTaxId(digits) : value;
}

export type TaxIdReading =
  | { status: "empty"; digits: ""; kind: null }
  /** Ainda digitando: não é erro, mas também não pode ser enviado. */
  | { status: "incomplete"; digits: string; kind: TaxIdKind | null; message: string }
  | { status: "invalid"; digits: string; kind: TaxIdKind; message: string }
  | { status: "valid"; digits: string; kind: TaxIdKind };

/**
 * Onde o cursor fica depois que a máscara é reaplicada: logo depois do mesmo número de antes. digitsBefore é a
 * quantidade de números à esquerda do cursor no que a pessoa acabou de digitar (ver digitsBeforeCaret).
 */
export function caretAfterDigits(masked: string, digitsBefore: number): number {
  if (digitsBefore <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < masked.length; index += 1) {
    if (masked[index] >= "0" && masked[index] <= "9" && (seen += 1) === digitsBefore) return index + 1;
  }
  return masked.length;
}
/** Quantos números (dos 14 que cabem) estão à esquerda do cursor no texto digitado; null quando o navegador não informa o cursor. */
export function digitsBeforeCaret(raw: string, caret: number | null | undefined): number | null {
  return typeof caret === "number" && caret >= 0 ? Math.min(14, onlyDigits(raw.slice(0, caret)).length) : null;
}

export const TAX_ID_INCOMPLETE_MESSAGE = "Faltam números: CPF tem 11 e CNPJ tem 14.";
/** 11 números que não fecham um CPF, com a pessoa ainda no campo: pode ser um CPF errado ou um CNPJ pela metade. */
export const TAX_ID_MAYBE_CNPJ_MESSAGE = "CPF inválido. Se for CNPJ, continue digitando.";
/** Lê o que está no campo. Só confere os dígitos quando o número está completo (11 ou 14). */
export function readTaxId(input: string): TaxIdReading {
  const digits = taxIdDigits(input);
  if (!digits) return { status: "empty", digits: "", kind: null };
  if (digits.length < 11) return { status: "incomplete", digits, kind: null, message: TAX_ID_INCOMPLETE_MESSAGE };
  if (digits.length === 11) return isValidTaxId(digits) ? { status: "valid", digits, kind: "cpf" }
    : { status: "invalid", digits, kind: "cpf", message: "CPF inválido. Confira os números. Se for CNPJ, continue digitando." };
  if (digits.length < 14) return { status: "incomplete", digits, kind: "cnpj", message: digits.length === 13 ? "Falta 1 número do CNPJ." : `Faltam ${14 - digits.length} números do CNPJ.` };
  return isValidTaxId(digits) ? { status: "valid", digits, kind: "cnpj" }
    : { status: "invalid", digits, kind: "cnpj", message: "CNPJ inválido. Confira os números." };
}

// ---------------------------------------------------------------------------------------------------------------
// O que a pessoa preencheu
// ---------------------------------------------------------------------------------------------------------------

export type NoteIdentity = {
  /** Como aparece no campo (com a máscara). */ document: string;
  name: string;
  email: string;
  /** Telefone como aparece no campo (opcional; as telas antigas não mandam). */ phone?: string;
  /** O nome veio da consulta e a pessoa ainda não mexeu nele: uma consulta nova pode trocá-lo. */ nameFromLookup?: boolean;
  /** O nome da consulta não coube inteiro (na nota de consumo cabem 60 letras): a tela avisa até a pessoa mexer no nome. */ nameCut?: boolean;
};
export const EMPTY_IDENTITY: NoteIdentity = { document: "", name: "", email: "" };
/** Nota de consumo: o nome cabe em 60 letras e só é obrigatório com CNPJ. Nota de hospedagem: obrigatório com CPF ou CNPJ, até 150. */
export const NAME_MAX = { lodging: 150, consumption: 60 } as const;
export type IdentityNoteKind = keyof typeof NAME_MAX;
/** A mesma frase da rota da nota de consumo, para o erro aparecer antes do clique. */
export const CONSUMPTION_NAME_TOO_SHORT = "Confira o nome do cliente: escreva pelo menos 2 letras, ou deixe o nome em branco.";
export const NAME_CUT_MESSAGE = "Na nota de consumo cabem 60 letras; ajuste o nome se precisar.";
/**
 * Nota de consumo com CNPJ: a tela avisa antes do envio. A SEFAZ pode não aceitar nota de consumo em nome de
 * empresa (regra fiscal a confirmar com a contabilidade); recusa não emite nada, e a pessoa pode emitir de outro jeito.
 */
export const CONSUMPTION_CNPJ_NOTICE = "Nota de consumo para empresa: se a SEFAZ recusar, emita sem CNPJ.";
/** A mesma frase da rota da nota de consumo (nfce-consumer.ts): com CNPJ, o nome da empresa é obrigatório. */
export const CONSUMPTION_CNPJ_NAME_REQUIRED = "Com CNPJ, escreva o nome da empresa. Ou apague o CNPJ.";
/** O nome é obrigatório nesta nota? Hospedagem: sempre que houver documento. Consumo: só com CNPJ. */
export function nameRequired(kind: IdentityNoteKind, documentKind: TaxIdKind | null | undefined, guest?: NoteGuest | null): boolean {
  // Nota de uma reserva (guest informado, mesmo null): nome e CPF/CNPJ são obrigatórios nas duas notas (03/12/2026).
  if (guest !== undefined) return true;
  return !!documentKind && (kind === "lodging" || documentKind === "cnpj");
}
/** Nota de uma reserva sem nome: a mesma frase nas duas notas. */
export const NAME_REQUIRED_MESSAGE = "Informe o nome de quem recebe a nota.";
export const NAME_TOO_SHORT_MESSAGE = "Confira o nome: escreva pelo menos 2 letras.";
/** Na nota de consumo a SEFAZ só aceita telefone junto com o endereço completo, que este sistema não tem. */
export const CONSUMPTION_PHONE_NOTE = "Na nota de consumo o telefone não é impresso: a SEFAZ só aceita telefone junto com o endereço completo.";

const cleanText = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/** Identificação a partir de quem já estava salvo na nota (hospedagem). */
export function identityFromSaved(saved: { document: string; name: string; email: string; phone?: string | null } | null | undefined): NoteIdentity {
  if (!saved) return EMPTY_IDENTITY;
  const identity: NoteIdentity = { document: maskTaxId(saved.document), name: saved.name, email: saved.email };
  if (saved.phone) identity.phone = formatPhone(saved.phone);
  return identity;
}

export const UNIDENTIFIED_TARGET = "sem identificação";
export const PENDING_TARGET = "quem você informar abaixo";
/** "Empresa Sintética Ltda (CNPJ 11.222.333/0001-81)", "CPF 529.982.247-25" ou "sem identificação". */
export function noteTargetLabel(document: string | null | undefined, name?: string | null): string {
  return targetLabel(document, name, maskTaxId);
}
/**
 * O mesmo rótulo com o documento mostrado em parte ("Hóspede Sintético (CPF ***.982.247-**)"): é como os dois
 * cartões da reserva mostram quem recebeu uma nota já enviada, para o mesmo cliente aparecer igual nas duas notas.
 */
export function maskedNoteTargetLabel(document: string | null | undefined, name?: string | null): string {
  return targetLabel(document, name, hideTaxId);
}
/** Linha curta que explica por que o documento aparece com asteriscos. */
export const MASKED_DOCUMENT_NOTE = "Documento mostrado em parte, por segurança.";
function targetLabel(document: string | null | undefined, name: string | null | undefined, show: (digits: string) => string): string {
  const reading = readTaxId(document ?? "");
  if (reading.status !== "valid") return UNIDENTIFIED_TARGET;
  const labelled = `${TAX_ID_KIND_LABELS[reading.kind]} ${show(reading.digits)}`;
  const clean = name ? cleanText(name) : "";
  return clean ? `${clean} (${labelled})` : labelled;
}

/**
 * Decisão de 02/12/2026: as notas saem com os dados do beneficiário do serviço, o titular da reserva. Ele não pode
 * pedir nota sem identificação. Quando a Stays tem o CPF dele, a confirmação já abre com CPF, nome e e-mail do
 * titular; sem CPF na Stays, a pessoa digita. Pode trocar por outro CPF ou CNPJ (quem paga a conta), mas não deixar
 * em branco. A única exceção (03/12/2026, até a contabilidade decidir como identificar estrangeiros): hóspede
 * estrangeiro só com passaporte, marcado no switch "Só passaporte"; aí a nota sai sem dados.
 */
export type NoteGuest = { name: string; email: string | null; cpf: string | null; foreignDocument?: boolean; /** Só os números. */ phone?: string | null;
  /** Veio da ficha do hóspede: "cpf" pode ser o CNPJ que ele indicou para a nota. */ fromGuestForm?: boolean };

/**
 * Identificação inicial com o titular da reserva: CPF, nome, telefone e e-mail da Stays, todos editáveis. Sem CPF
 * na Stays, o campo do CPF abre vazio (a pessoa digita), mas nome, telefone e e-mail já vêm preenchidos.
 */
export function identityFromGuest(kind: IdentityNoteKind, guest: NoteGuest | null | undefined): NoteIdentity {
  if (!guest) return EMPTY_IDENTITY;
  const cpf = guest.cpf && isValidTaxId(guest.cpf) && (guest.cpf.length === 11 || (guest.fromGuestForm === true && guest.cpf.length === 14)) ? guest.cpf : null;
  const name = cleanText(guest.name);
  const fitted = name.slice(0, NAME_MAX[kind]).trim();
  const email = guest.email?.trim() ?? "";
  const identity: NoteIdentity = { document: cpf ? maskTaxId(cpf) : "", name: fitted, email: email.length <= EMAIL_MAX ? email : "" };
  const phone = phoneDigits(guest.phone ?? "");
  if (phone) identity.phone = formatPhone(phone);
  if (fitted.length < name.length) identity.nameCut = true;
  return identity;
}

/** Campo em branco sem o switch "Só passaporte": a nota não pode sair sem identificação. */
export const GUEST_IDENTITY_REQUIRED = "A nota sai com os dados do hóspede: informe o CPF dele ou o CPF/CNPJ de quem paga. Hóspede estrangeiro só com passaporte: ligue \"Só passaporte\".";
/** Rótulo do switch e a frase de quando ele está ligado. */
export const FOREIGN_GUEST_LABEL = "Só passaporte (hóspede estrangeiro, sem CPF)";
export const FOREIGN_GUEST_NOTE = "A nota sai sem os dados do hóspede. Como identificar estrangeiros na nota ainda será definido com a contabilidade.";
/** O switch abre ligado quando a Stays só tem passaporte do titular. */
export const foreignGuestByDefault = (guest: NoteGuest | null | undefined) => !!guest?.foreignDocument && !guest.cpf;
/** Frase abaixo do campo, quando ele está vazio, conforme o que a Stays tem do titular. */
export function guestDocumentHelp(guest: NoteGuest | null | undefined): string {
  if (guest?.cpf) return GUEST_IDENTITY_REQUIRED;
  if (guest?.foreignDocument) return `A Stays só tem o passaporte de ${guest.name}. Informe um CPF ou CNPJ, ou ligue "Só passaporte" para a nota sair sem dados.`;
  if (guest) return `A Stays não tem o CPF de ${guest.name}. Peça o CPF ao hóspede (ou o CPF/CNPJ de quem paga) e informe aqui.`;
  if (guest === null) return "Informe o CPF ou CNPJ de quem recebe a nota.";
  return UNIDENTIFIED_HELP;
}

export type IdentityCheck =
  | { ok: true; /** Só números; null = nota sem identificação. */ document: string | null; kind: TaxIdKind | null;
      name: string | null; email: string | null; /** Só números. */ phone: string | null; /** Para a frase da confirmação. */ target: string }
  | { ok: false; field: "document" | "name" | "email" | "phone"; message: string; target: string };

/**
 * Confere o que foi preenchido para a nota. Sem CPF ou CNPJ a nota sai sem identificação (nome e e-mail são
 * ignorados). serverInvalid: a consulta respondeu que o número não vale.
 */
export function checkIdentity(kind: IdentityNoteKind, identity: NoteIdentity, serverInvalid?: string | null, guest?: NoteGuest | null, foreignGuest = false): IdentityCheck {
  // Switch "Só passaporte" ligado: a nota sai sem dados (ver NoteGuest).
  if (foreignGuest) return { ok: true, document: null, kind: null, name: null, email: null, phone: null, target: UNIDENTIFIED_TARGET };
  const reading = readTaxId(identity.document);
  // Nota de uma reserva (guest informado, mesmo null): sem identificação não sai (ver NoteGuest).
  if (reading.status === "empty" && guest !== undefined) return { ok: false, field: "document", message: GUEST_IDENTITY_REQUIRED, target: PENDING_TARGET };
  if (reading.status === "empty") return { ok: true, document: null, kind: null, name: null, email: null, phone: null, target: UNIDENTIFIED_TARGET };
  if (reading.status !== "valid") return { ok: false, field: "document", message: reading.message, target: PENDING_TARGET };
  if (serverInvalid) return { ok: false, field: "document", message: serverInvalid, target: PENDING_TARGET };
  const name = cleanText(identity.name);
  const target = noteTargetLabel(reading.digits, name);
  const forReservation = guest !== undefined;
  if (kind === "lodging" && !name) return { ok: false, field: "name", message: NAME_REQUIRED_MESSAGE, target };
  if (kind === "lodging" && name.length < 2) return { ok: false, field: "name", message: NAME_TOO_SHORT_MESSAGE, target };
  if (kind === "consumption" && reading.kind === "cnpj" && !name) return { ok: false, field: "name", message: CONSUMPTION_CNPJ_NAME_REQUIRED, target };
  // Nota de consumo de uma reserva: o nome também é obrigatório (pedido de 03/12/2026).
  if (kind === "consumption" && forReservation && !name) return { ok: false, field: "name", message: NAME_REQUIRED_MESSAGE, target };
  if (name.length > NAME_MAX[kind]) return { ok: false, field: "name", message: `O nome pode ter no máximo ${NAME_MAX[kind]} letras.`, target };
  // Nota de consumo: o nome precisa de 2 letras do jeito que sai na nota (a rota recusa menos que isso).
  if (kind === "consumption" && name && fiscalText(name, NAME_MAX.consumption).length < 2)
    return { ok: false, field: "name", message: forReservation ? NAME_TOO_SHORT_MESSAGE : CONSUMPTION_NAME_TOO_SHORT, target };
  const phone = phoneDigits(identity.phone ?? "");
  if (phone === null) return { ok: false, field: "phone", message: PHONE_INVALID_MESSAGE, target };
  const email = cleanEmail(identity.email);
  // Na nota de consumo o e-mail vai no <dest>, que aceita até 60 letras.
  if (email === null || (kind === "consumption" && email.length > 60)) return { ok: false, field: "email", message: EMAIL_INVALID_MESSAGE, target };
  return { ok: true, document: reading.digits, kind: reading.kind, name: name || null, email: email || null, phone: phone || null, target };
}

export const UNIDENTIFIED_HELP = "Em branco, a nota sai sem identificação.";
/**
 * A frase logo abaixo do campo do CPF ou CNPJ, e se ela é um erro. typing = a pessoa ainda está no campo, digitando.
 * Quem digita um CNPJ passa pelos 11 números: enquanto digita, 11 números que não fecham um CPF ainda não são erro
 * (sem vermelho), mas a frase já diz as duas coisas: que o número não fecha um CPF e que um CNPJ continua.
 */
export function documentFieldMessage(reading: TaxIdReading, check: IdentityCheck, typing: boolean, guest?: NoteGuest | null): { error: string | null; help: string | null; warn: boolean } {
  const maybeCnpj = reading.status === "invalid" && reading.kind === "cpf" && typing;
  // Campo ainda vazio numa reserva sem CPF na Stays: é o pedido para digitar, não erro. Vira erro só quando o CPF
  // do titular estava lá e foi apagado.
  const quietEmpty = reading.status === "empty" && guest !== undefined && !guest?.cpf;
  const error = !check.ok && check.field === "document" && reading.status !== "incomplete" && !maybeCnpj && !quietEmpty ? check.message : null;
  const help = error ?? (maybeCnpj ? TAX_ID_MAYBE_CNPJ_MESSAGE : reading.status === "incomplete" ? reading.message
    : reading.status === "empty" ? (guest === undefined ? UNIDENTIFIED_HELP : guestDocumentHelp(guest)) : null);
  // warn = aviso em tom de alerta já enquanto digita: o número não fecha um CPF, mas ainda pode virar CNPJ.
  return { error, help, warn: maybeCnpj };
}

/** A pessoa mexeu no campo do CPF ou CNPJ: aplica a máscara e solta o nome que tinha vindo da consulta anterior. */
export function changeIdentityDocument(identity: NoteIdentity, input: string): NoteIdentity {
  const document = maskTaxId(input);
  // Campo apagado: nome, telefone e e-mail digitados ficam (os campos estão sempre à vista); só o nome da consulta sai.
  if (!document) return identity.nameFromLookup ? { ...identity, document: "", name: "", nameFromLookup: false, nameCut: false } : { ...identity, document: "" };
  if (taxIdDigits(document) === taxIdDigits(identity.document)) return { ...identity, document };
  return identity.nameFromLookup ? { ...identity, document, name: "", nameFromLookup: false, nameCut: false } : { ...identity, document };
}
export const changeIdentityName = (identity: NoteIdentity, name: string): NoteIdentity => ({ ...identity, name, nameFromLookup: false, nameCut: false });
export const changeIdentityEmail = (identity: NoteIdentity, email: string): NoteIdentity => ({ ...identity, email });
export const changeIdentityPhone = (identity: NoteIdentity, phone: string): NoteIdentity => ({ ...identity, phone });

/** O nome da consulta entra no campo, no tamanho que ele aceita; se precisou ser cortado, a tela avisa. */
function withLookupName(kind: IdentityNoteKind, identity: NoteIdentity, name: string): NoteIdentity {
  const fitted = name.slice(0, NAME_MAX[kind]).trim();
  const next: NoteIdentity = { ...identity, name: fitted, nameFromLookup: true };
  if (fitted.length < name.length) next.nameCut = true; else delete next.nameCut;
  return next;
}
/**
 * O nome que a consulta trouxe é só uma sugestão (não entra sozinho no campo)? Vale para o nome do hóspede da
 * reserva, nas duas notas: não existe consulta de nome por CPF, o CPF pode ser de outra pessoa (o acompanhante que
 * paga a conta) e a nota não se corrige depois de emitida. Só a razão social da Receita (CNPJ) preenche sozinha.
 */
export function lookupNameIsSuggestionOnly(result: Pick<TaxIdLookup, "source">): boolean {
  return result.source === "reserva";
}

/**
 * A consulta respondeu: o nome entra no campo "Nome na nota" quando ele está vazio ou ainda é o da consulta
 * anterior. Nome digitado pela pessoa nunca é trocado. Resposta de outro número (a pessoa continuou digitando) é ignorada.
 * Nome que é só sugestão (ver lookupNameIsSuggestionOnly) não entra: a pessoa usa o botão do cartão, se quiser.
 */
export function applyLookupToIdentity(kind: IdentityNoteKind, identity: NoteIdentity, digits: string, result: TaxIdLookup): NoteIdentity {
  if (taxIdDigits(identity.document) !== digits || !result.valid) return identity;
  let next = { ...identity };
  if (result.name && !lookupNameIsSuggestionOnly(result) && (!identity.name.trim() || identity.nameFromLookup)) next = withLookupName(kind, next, result.name);
  if (result.email && !identity.email.trim()) next.email = result.email;
  return next;
}

/** Botão "Usar o nome do hóspede (...)" do cartão da consulta: o nome sugerido entra no campo, no lugar do que estiver lá. */
export function applySuggestedName(kind: IdentityNoteKind, identity: NoteIdentity, state: TaxIdLookupState): NoteIdentity {
  if (state.status !== "done" || !state.result.valid || !state.result.name || taxIdDigits(identity.document) !== state.digits) return identity;
  return withLookupName(kind, identity, state.result.name);
}

// ---------------------------------------------------------------------------------------------------------------
// Consulta do CPF ou CNPJ
// ---------------------------------------------------------------------------------------------------------------

export type TaxIdLookup = {
  kind: TaxIdKind;
  valid: boolean;
  formatted: string;
  /** Nome ou razão social. */ name: string | null;
  tradeName: string | null;
  registrationStatus: string | null;
  /** false = situação diferente de ativa (aviso; não impede a emissão). */ registrationOk: boolean | null;
  address: string | null;
  city: string | null;
  state: string | null;
  source: "receita" | "reserva" | null;
  message: string;
  /** Só quando a consulta trouxer; preenche o e-mail opcional da nota de hospedagem. */ email: string | null;
};

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const clean = cleanText(value);
  return clean ? clean.slice(0, max) : null;
};

/** Lê a resposta da consulta. null quando não é uma resposta de sucesso reconhecível para o número pedido. */
export function normalizeTaxIdLookup(raw: unknown, digits: string): TaxIdLookup | null {
  if (!isRecord(raw) || raw.ok !== true || typeof raw.valid !== "boolean") return null;
  const kind: TaxIdKind | null = digits.length === 11 ? "cpf" : digits.length === 14 ? "cnpj" : null;
  if (!kind || (raw.kind !== undefined && raw.kind !== kind)) return null;
  const state = typeof raw.state === "string" && /^[A-Za-z]{2}$/.test(raw.state.trim()) ? raw.state.trim().toUpperCase() : null;
  const email = text(raw.email, 80);
  return {
    kind, valid: raw.valid, formatted: maskTaxId(digits), name: text(raw.name, 150), tradeName: text(raw.tradeName, 150),
    registrationStatus: text(raw.registrationStatus, 60), registrationOk: typeof raw.registrationOk === "boolean" ? raw.registrationOk : null,
    address: text(raw.address, 200), city: text(raw.city, 80), state,
    source: raw.source === "receita" || raw.source === "reserva" ? raw.source : null,
    message: text(raw.message, 240) ?? (raw.valid ? `${TAX_ID_KIND_LABELS[kind]} válido.` : `${TAX_ID_KIND_LABELS[kind]} inválido. Confira os números.`),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
  };
}

export const LOOKUP_UNAVAILABLE_MESSAGE = "Não foi possível buscar os dados agora. Preencha o nome e siga.";
export type TaxIdLookupState =
  | { status: "idle" }
  | { status: "loading"; digits: string }
  | { status: "done"; digits: string; result: TaxIdLookup }
  /** A consulta falhou ou demorou: não trava nada. */
  | { status: "unavailable"; digits: string; message: string };
export type TaxIdLookupSettled = Extract<TaxIdLookupState, { status: "done" | "unavailable" }>;

/** Consulta um número já conferido. Rejeita (ou devolve null) quando não deu para consultar. */
export type TaxIdLookupFn = (digits: string, signal: AbortSignal) => Promise<TaxIdLookup | null>;

export const LOOKUP_DELAY_MS = 350;
/**
 * Consulta com espera e cancelamento: cada pedido novo cancela o anterior (espera e chamada em andamento), e o
 * mesmo número consultado com sucesso não é buscado de novo enquanto a confirmação estiver aberta.
 */
export function createTaxIdLookupScheduler(options: { lookup: TaxIdLookupFn; onSettled: (state: TaxIdLookupSettled) => void; delayMs?: number }) {
  const done = new Map<string, TaxIdLookup>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  function cancel() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    controller?.abort();
    controller = null;
  }
  return {
    cancel,
    /** Número já consultado nesta confirmação (sem esperar). */
    known: (digits: string): TaxIdLookup | null => done.get(digits) ?? null,
    request(digits: string) {
      cancel();
      const current = new AbortController();
      controller = current;
      const cached = done.get(digits);
      timer = setTimeout(() => {
        timer = null;
        if (cached) { options.onSettled({ status: "done", digits, result: cached }); return; }
        Promise.resolve().then(() => options.lookup(digits, current.signal)).then(result => {
          if (current.signal.aborted) return;
          if (!result) { options.onSettled({ status: "unavailable", digits, message: LOOKUP_UNAVAILABLE_MESSAGE }); return; }
          done.set(digits, result);
          options.onSettled({ status: "done", digits, result });
        }).catch(() => {
          if (!current.signal.aborted) options.onSettled({ status: "unavailable", digits, message: LOOKUP_UNAVAILABLE_MESSAGE });
        });
      }, cached ? 0 : options.delayMs ?? LOOKUP_DELAY_MS);
    },
  };
}

/** A consulta do número que está no campo agora; resposta de um número anterior não vale. */
export function lookupStateFor(reading: TaxIdReading, settled: TaxIdLookupState): TaxIdLookupState {
  if (reading.status !== "valid") return { status: "idle" };
  return (settled.status === "done" || settled.status === "unavailable") && settled.digits === reading.digits ? settled : { status: "loading", digits: reading.digits };
}
/** Frase de quando a consulta diz que o número não vale; null nos demais casos. */
export function lookupInvalidMessage(state: TaxIdLookupState): string | null {
  return state.status === "done" && !state.result.valid ? state.result.message : null;
}

export type LookupCardView = {
  /**
   * ok = verde (dados da empresa na Receita); warn = amarelo (situação diferente de ativa); muted = neutro (consulta
   * fora do ar, CPF sem nome, ou nome que veio da reserva e não do documento).
   */
  tone: "loading" | "ok" | "warn" | "muted";
  /** Razão social que a Receita devolveu para o CNPJ. Nunca o hóspede da reserva: esse vai em suggestion. */ title: string | null;
  lines: { label: string; value: string }[];
  /** "Situação: Ativa" */ status: string | null;
  message: string | null;
  /** Nome que NÃO veio do documento (hóspede da reserva): aparece só no botão de sugestão, nunca como resultado do CPF. */
  suggestion: { name: string; button: string } | null;
};
const sentenceCase = (value: string) => value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1).toLocaleLowerCase("pt-BR");
/** Onde o nome é opcional (nota de consumo com CPF), as frases da consulta não mandam preencher o nome. */
const optionalNameMessage = (message: string) => message.replace(/\s*Preencha o nome(?: e siga)?\.\s*$/, " Confira o nome, se quiser incluir.").trim();
/** Com CPF, o cartão só diz isto: não existe consulta de nome por CPF. */
export const CPF_VALID_MESSAGE = "CPF válido.";
/** Texto do botão que põe o nome do hóspede da reserva no campo. */
export const guestNameButtonLabel = (name: string) => `Usar o nome do hóspede (${name})`;
/** O cartãozinho com o resultado da consulta; null quando não há o que mostrar. kind = a nota que está sendo emitida. */
export function lookupCardView(state: TaxIdLookupState, kind: IdentityNoteKind = "lodging", guest?: NoteGuest | null): LookupCardView | null {
  if (state.status === "idle") return null;
  const optional = !nameRequired(kind, state.digits.length === 14 ? "cnpj" : "cpf", guest);
  const phrase = (message: string) => optional ? optionalNameMessage(message) : message;
  if (state.status === "loading") return { tone: "loading", title: null, lines: [], status: null, message: "Buscando os dados…", suggestion: null };
  if (state.status === "unavailable") return { tone: "muted", title: null, lines: [], status: null, message: phrase(state.message), suggestion: null };
  const { result } = state;
  // Número que a consulta recusou: o erro aparece junto do campo, não aqui.
  if (!result.valid) return null;
  // CPF: não existe consulta de nome. O cartão diz só "CPF válido.", em tom neutro e sem título; o titular da
  // reserva, quando veio, aparece só como sugestão, no botão, para nunca parecer que é o dono do CPF.
  if (state.digits.length === 11) {
    const guest = result.source === "reserva" && result.name ? result.name : null;
    return { tone: "muted", title: null, lines: [], status: null, message: CPF_VALID_MESSAGE, suggestion: guest ? { name: guest, button: guestNameButtonLabel(guest) } : null };
  }
  const place = [result.city, result.state].filter(Boolean).join("/");
  const lines = [
    ...(result.tradeName && result.tradeName.toLocaleLowerCase("pt-BR") !== (result.name ?? "").toLocaleLowerCase("pt-BR") ? [{ label: "Nome fantasia", value: result.tradeName }] : []),
    ...(place ? [{ label: "Cidade", value: place }] : []),
  ];
  const status = result.registrationStatus ? `Situação: ${sentenceCase(result.registrationStatus)}` : null;
  const tone = result.registrationOk === false ? "warn" : result.name ? "ok" : "muted";
  return { tone, title: result.name, lines, status, message: phrase(result.message), suggestion: null };
}
