/**
 * Campo "CPF ou CNPJ na nota" da confirmação de emissão (as duas notas usam o mesmo): máscara enquanto a pessoa
 * digita, conferência dos dígitos, leitura tolerante da consulta GET /gestao/api/fiscal/documento e o que a tela
 * mostra com o resultado. Sem React e sem fetch direto: a consulta entra por uma função, para a regra ser testada.
 *
 * Regras:
 *  - campo vazio = nota sem identificação, como sempre foi;
 *  - número incompleto ou inválido nunca é enviado: o botão de emitir fica desabilitado;
 *  - a consulta só ajuda a preencher o nome. Se ela falhar ou demorar, a pessoa digita o nome e segue: a emissão
 *    nunca depende dela;
 *  - o nome que a consulta trouxe só entra no campo enquanto a pessoa não digitou um nome por conta própria.
 */
import { validTaxDocument } from "@/gestao/lib/integrations/fiscal/invoice";

export type TaxIdKind = "cpf" | "cnpj";
export const TAX_ID_KIND_LABELS: Record<TaxIdKind, string> = { cpf: "CPF", cnpj: "CNPJ" };

// ---------------------------------------------------------------------------------------------------------------
// Máscara e conferência
// ---------------------------------------------------------------------------------------------------------------

/** Só os números do que foi digitado, no máximo 14 (tamanho do CNPJ). */
export const taxIdDigits = (input: string) => input.replace(/\D/g, "").slice(0, 14);

/** Máscara que acompanha a digitação: até 11 números é CPF (000.000.000-00); do 12º em diante, CNPJ (00.000.000/0000-00). */
export function maskTaxId(input: string): string {
  const digits = taxIdDigits(input);
  const part = (from: number, to: number, before: string) => digits.length > from ? before + digits.slice(from, to) : "";
  if (digits.length <= 11) return digits.slice(0, 3) + part(3, 6, ".") + part(6, 9, ".") + part(9, 11, "-");
  return digits.slice(0, 2) + part(2, 5, ".") + part(5, 8, ".") + part(8, 12, "/") + part(12, 14, "-");
}

/** "529.982.247-25" ou "11.222.333/0001-81"; número de outro tamanho volta como veio. */
export function formatTaxId(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14 ? maskTaxId(digits) : value;
}

export type TaxIdReading =
  | { status: "empty"; digits: ""; kind: null }
  /** Ainda digitando: não é erro, mas também não pode ser enviado. */
  | { status: "incomplete"; digits: string; kind: TaxIdKind | null; message: string }
  | { status: "invalid"; digits: string; kind: TaxIdKind; message: string }
  | { status: "valid"; digits: string; kind: TaxIdKind };

export const TAX_ID_INCOMPLETE_MESSAGE = "Faltam números: CPF tem 11 e CNPJ tem 14.";
/** Lê o que está no campo. Só confere os dígitos quando o número está completo (11 ou 14). */
export function readTaxId(input: string): TaxIdReading {
  const digits = taxIdDigits(input);
  if (!digits) return { status: "empty", digits: "", kind: null };
  if (digits.length < 11) return { status: "incomplete", digits, kind: null, message: TAX_ID_INCOMPLETE_MESSAGE };
  if (digits.length === 11) return validTaxDocument(digits) ? { status: "valid", digits, kind: "cpf" }
    : { status: "invalid", digits, kind: "cpf", message: "CPF inválido. Confira os números. Se for CNPJ, continue digitando." };
  if (digits.length < 14) return { status: "incomplete", digits, kind: "cnpj", message: digits.length === 13 ? "Falta 1 número do CNPJ." : `Faltam ${14 - digits.length} números do CNPJ.` };
  return validTaxDocument(digits) ? { status: "valid", digits, kind: "cnpj" }
    : { status: "invalid", digits, kind: "cnpj", message: "CNPJ inválido. Confira os números." };
}

// ---------------------------------------------------------------------------------------------------------------
// O que a pessoa preencheu
// ---------------------------------------------------------------------------------------------------------------

export type NoteIdentity = {
  /** Como aparece no campo (com a máscara). */ document: string;
  name: string;
  email: string;
  /** O nome veio da consulta e a pessoa ainda não mexeu nele: uma consulta nova pode trocá-lo. */ nameFromLookup?: boolean;
};
export const EMPTY_IDENTITY: NoteIdentity = { document: "", name: "", email: "" };
/** Nota de consumo: o nome é opcional e cabe em 60 letras. Nota de hospedagem: obrigatório com CPF ou CNPJ, até 150. */
export const NAME_MAX = { lodging: 150, consumption: 60 } as const;
export type IdentityNoteKind = keyof typeof NAME_MAX;

const cleanText = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/** Identificação a partir de quem já estava salvo na nota (hospedagem). */
export function identityFromSaved(saved: { document: string; name: string; email: string } | null | undefined): NoteIdentity {
  return saved ? { document: maskTaxId(saved.document), name: saved.name, email: saved.email } : EMPTY_IDENTITY;
}

export const UNIDENTIFIED_TARGET = "sem identificação";
export const PENDING_TARGET = "quem você informar abaixo";
/** "Empresa Sintética Ltda (CNPJ 11.222.333/0001-81)", "CPF 529.982.247-25" ou "sem identificação". */
export function noteTargetLabel(document: string | null | undefined, name?: string | null): string {
  const reading = readTaxId(document ?? "");
  if (reading.status !== "valid") return UNIDENTIFIED_TARGET;
  const labelled = `${TAX_ID_KIND_LABELS[reading.kind]} ${maskTaxId(reading.digits)}`;
  const clean = name ? cleanText(name) : "";
  return clean ? `${clean} (${labelled})` : labelled;
}

export type IdentityCheck =
  | { ok: true; /** Só números; null = nota sem identificação. */ document: string | null; kind: TaxIdKind | null;
      name: string | null; email: string | null; /** Para a frase da confirmação. */ target: string }
  | { ok: false; field: "document" | "name" | "email"; message: string; target: string };

/**
 * Confere o que foi preenchido para a nota. Sem CPF ou CNPJ a nota sai sem identificação (nome e e-mail são
 * ignorados). serverInvalid: a consulta respondeu que o número não vale.
 */
export function checkIdentity(kind: IdentityNoteKind, identity: NoteIdentity, serverInvalid?: string | null): IdentityCheck {
  const reading = readTaxId(identity.document);
  if (reading.status === "empty") return { ok: true, document: null, kind: null, name: null, email: null, target: UNIDENTIFIED_TARGET };
  if (reading.status !== "valid") return { ok: false, field: "document", message: reading.message, target: PENDING_TARGET };
  if (serverInvalid) return { ok: false, field: "document", message: serverInvalid, target: PENDING_TARGET };
  const name = cleanText(identity.name);
  const email = kind === "lodging" ? identity.email.trim() : "";
  const target = noteTargetLabel(reading.digits, name);
  if (kind === "lodging" && name.length < 2) return { ok: false, field: "name", message: "Informe o nome de quem recebe a nota.", target };
  if (name.length > NAME_MAX[kind]) return { ok: false, field: "name", message: `O nome pode ter no máximo ${NAME_MAX[kind]} letras.`, target };
  if (email && (email.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, field: "email", message: "Confira o e-mail ou deixe em branco.", target };
  return { ok: true, document: reading.digits, kind: reading.kind, name: name || null, email: email || null, target };
}

/** A pessoa mexeu no campo do CPF ou CNPJ: aplica a máscara e solta o nome que tinha vindo da consulta anterior. */
export function changeIdentityDocument(identity: NoteIdentity, input: string): NoteIdentity {
  const document = maskTaxId(input);
  if (!document) return EMPTY_IDENTITY;
  if (taxIdDigits(document) === taxIdDigits(identity.document)) return { ...identity, document };
  return identity.nameFromLookup ? { ...identity, document, name: "", nameFromLookup: false } : { ...identity, document };
}
export const changeIdentityName = (identity: NoteIdentity, name: string): NoteIdentity => ({ ...identity, name, nameFromLookup: false });
export const changeIdentityEmail = (identity: NoteIdentity, email: string): NoteIdentity => ({ ...identity, email });

/**
 * A consulta respondeu: o nome entra no campo "Nome na nota" quando ele está vazio ou ainda é o da consulta
 * anterior. Nome digitado pela pessoa nunca é trocado. Resposta de outro número (a pessoa continuou digitando) é ignorada.
 */
export function applyLookupToIdentity(kind: IdentityNoteKind, identity: NoteIdentity, digits: string, result: TaxIdLookup): NoteIdentity {
  if (taxIdDigits(identity.document) !== digits || !result.valid) return identity;
  const next = { ...identity };
  if (result.name && (!identity.name.trim() || identity.nameFromLookup)) { next.name = result.name.slice(0, NAME_MAX[kind]); next.nameFromLookup = true; }
  if (kind === "lodging" && result.email && !identity.email.trim()) next.email = result.email;
  return next;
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
  /** ok = verde; warn = amarelo (situação diferente de ativa); muted = sem dados (consulta fora do ar, CPF sem nome). */
  tone: "loading" | "ok" | "warn" | "muted";
  /** Nome ou razão social. */ title: string | null;
  lines: { label: string; value: string }[];
  /** "Situação: Ativa" */ status: string | null;
  message: string | null;
};
const sentenceCase = (value: string) => value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1).toLocaleLowerCase("pt-BR");
/** O cartãozinho com o resultado da consulta; null quando não há o que mostrar. */
export function lookupCardView(state: TaxIdLookupState): LookupCardView | null {
  if (state.status === "idle") return null;
  if (state.status === "loading") return { tone: "loading", title: null, lines: [], status: null, message: "Buscando os dados…" };
  if (state.status === "unavailable") return { tone: "muted", title: null, lines: [], status: null, message: state.message };
  const { result } = state;
  // Número que a consulta recusou: o erro aparece junto do campo, não aqui.
  if (!result.valid) return null;
  const place = [result.city, result.state].filter(Boolean).join("/");
  const lines = [
    ...(result.tradeName && result.tradeName.toLocaleLowerCase("pt-BR") !== (result.name ?? "").toLocaleLowerCase("pt-BR") ? [{ label: "Nome fantasia", value: result.tradeName }] : []),
    ...(place ? [{ label: "Cidade", value: place }] : []),
  ];
  const status = result.registrationStatus ? `Situação: ${sentenceCase(result.registrationStatus)}` : null;
  const tone = result.registrationOk === false ? "warn" : result.name ? "ok" : "muted";
  return { tone, title: result.name, lines, status, message: result.message };
}
