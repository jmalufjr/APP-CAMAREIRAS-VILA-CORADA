import "server-only";
import { getStaysHospitalitySnapshot, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { lookupCnpj } from "./brasil-api-cnpj.server";
import { formatTaxId, isValidCnpj, isValidCpf, type TaxIdKind } from "./tax-id";

/**
 * "Digitou o CPF ou o CNPJ, já puxa os dados": o que a tela mostra ao lado do campo, nas duas notas.
 *
 *  - CPF: só a conta dos dígitos verificadores, feita AQUI. O CPF nunca é enviado a serviço nenhum (não existe base
 *    pública de CPF, e é dado pessoal). O nome sugerido é o do hóspede da reserva, quando a tela diz qual é a reserva.
 *  - CNPJ: a conta dos dígitos e, se estiverem certos, os dados públicos da empresa na Receita (ver
 *    brasil-api-cnpj.server.ts). Se a consulta falhar ou demorar, a resposta continua válida, sem os dados: a
 *    emissão NUNCA depende desta consulta.
 * Nunca lança por causa de serviço externo e não escreve log.
 */

export type TaxIdLookup = {
  kind: TaxIdKind;
  /** Os dígitos verificadores conferem. */
  valid: boolean;
  /** "000.000.000-00" ou "00.000.000/0000-00". */
  formatted: string;
  /** Nome para sugerir no campo: razão social (CNPJ) ou hóspede da reserva (CPF). A pessoa sempre confere. */
  name: string | null;
  /** Nome fantasia da empresa, quando há. */
  tradeName: string | null;
  /** Situação da empresa na Receita ("ATIVA", "BAIXADA"...). */
  registrationStatus: string | null;
  /** false quando a situação não é ATIVA (a tela avisa, mas não bloqueia: o dono decide); null quando não se sabe. */
  registrationOk: boolean | null;
  address: string | null;
  city: string | null;
  /** Sigla do estado. */
  state: string | null;
  /** De onde veio o nome: "receita" (base pública de empresas), "reserva" (hóspede da reserva) ou null (ninguém). */
  source: "receita" | "reserva" | null;
  /** Frase pronta para a tela. */
  message: string;
};

export const TAX_ID_LOOKUP_MESSAGES = {
  cpfInvalid: "CPF inválido. Confira os números.",
  cpfValidWithName: "CPF válido. Confira o nome.",
  cpfValid: "CPF válido. Preencha o nome.",
  cnpjInvalid: "CNPJ inválido. Confira os números.",
  cnpjFound: "Empresa encontrada. Confira o nome.",
  cnpjNotFound: "CNPJ válido, mas a empresa não foi encontrada na Receita. Preencha o nome e siga.",
  unavailable: "Não foi possível buscar os dados agora. Preencha o nome e siga.",
} as const;

const REFERENCE = /^[A-Za-z0-9_-]{1,80}$/;
/** Quanto a busca do nome do hóspede pode demorar antes de a resposta seguir sem ele. */
const GUEST_NAME_TIMEOUT_MS = 4_000;

/** Entrada da consulta já conferida, ou null quando o pedido não serve (a rota responde 400). */
export function parseTaxIdLookupInput(value: unknown, reference: unknown): { digits: string; reference: string | null } | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const digits = value.replace(/[.\-/\s]/g, "");
  if (!/^(\d{11}|\d{14})$/.test(digits)) return null;
  if (reference === undefined || reference === null || reference === "") return { digits, reference: null };
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return null;
  return { digits, reference };
}

const oneLine = (value: string | null | undefined, max: number) =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() || null;

/** Hóspede principal da reserva, pelo que a área já sabe ler da Stays. Qualquer falha ou demora = sem nome. */
async function reservationGuestName(reference: string): Promise<string | null> {
  const read = async () => {
    const snapshot = await getStaysHospitalitySnapshot();
    if (snapshot.state !== "connected") return null;
    const listed = snapshot.reservations.find(reservation => reservation.reference === reference);
    if (!listed) return null;
    if (listed.primaryGuestName) return listed.primaryGuestName;
    return (await getVisiblePrimaryGuestNames([listed])).get(listed.externalId) ?? null;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), GUEST_NAME_TIMEOUT_MS); });
    return oneLine(await Promise.race([read(), late]), 150);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const empty = { name: null, tradeName: null, registrationStatus: null, registrationOk: null, address: null, city: null, state: null, source: null } as const;

/**
 * Confere o documento e junta o que dá para sugerir. digits = 11 (CPF) ou 14 (CNPJ) números, já sem máscara
 * (ver parseTaxIdLookupInput). reference = código da reserva, opcional, só usado para sugerir o nome no CPF.
 */
export async function lookupTaxId(digits: string, reference: string | null = null): Promise<TaxIdLookup> {
  const formatted = formatTaxId(digits);
  if (digits.length === 11) {
    if (!isValidCpf(digits)) return { kind: "cpf", valid: false, formatted, ...empty, message: TAX_ID_LOOKUP_MESSAGES.cpfInvalid };
    // O CPF fica aqui: nenhuma chamada externa leva o número. A reserva é consultada só pelo código dela.
    const name = reference ? await reservationGuestName(reference) : null;
    return { kind: "cpf", valid: true, formatted, ...empty, name, source: name ? "reserva" : null,
      message: name ? TAX_ID_LOOKUP_MESSAGES.cpfValidWithName : TAX_ID_LOOKUP_MESSAGES.cpfValid };
  }
  if (!isValidCnpj(digits)) return { kind: "cnpj", valid: false, formatted, ...empty, message: TAX_ID_LOOKUP_MESSAGES.cnpjInvalid };
  const found = await lookupCnpj(digits).catch(() => ({ state: "unavailable" as const }));
  if (found.state === "not_found") return { kind: "cnpj", valid: true, formatted, ...empty, message: TAX_ID_LOOKUP_MESSAGES.cnpjNotFound };
  if (found.state !== "found") return { kind: "cnpj", valid: true, formatted, ...empty, message: TAX_ID_LOOKUP_MESSAGES.unavailable };
  const { company } = found;
  return {
    kind: "cnpj", valid: true, formatted, name: company.name, tradeName: company.tradeName, registrationStatus: company.registrationStatus,
    registrationOk: company.registrationOk, address: company.address, city: company.city, state: company.state, source: "receita",
    message: company.registrationOk === false
      ? `Atenção: na Receita esta empresa está com a situação "${company.registrationStatus}". Confira antes de emitir a nota.`
      : TAX_ID_LOOKUP_MESSAGES.cnpjFound,
  };
}
