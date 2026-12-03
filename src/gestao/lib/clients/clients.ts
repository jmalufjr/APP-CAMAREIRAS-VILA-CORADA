/**
 * Cadastro de clientes da gestão: regras puras (sem banco, sem rede), usadas pela tela de clientes, pelas rotas, pela
 * confirmação de emissão de nota e pela sincronização com a Stays. O banco é supabase/gestao/07-gestao-clientes.sql.
 *
 * Regras:
 *  - um cliente é uma pessoa (CPF) ou uma empresa (CNPJ), nunca os dois; estrangeiro sem CPF fica pelo passaporte;
 *  - o mesmo cliente é reconhecido pelo CPF, depois pelo CNPJ, pelo passaporte e, sem documento, pela chave da Stays
 *    (o cadastro do titular na Stays, ou o hóspede da lista da reserva);
 *  - cada reserva cria (ou completa) o cadastro do titular e de cada acompanhante. A Stays só PREENCHE campo vazio:
 *    o que uma pessoa corrigiu na tela nunca é trocado pela sincronização;
 *  - dado pessoal mínimo: nome, CPF/CNPJ ou passaporte, telefone e e-mail. Nada disso vai para log, endereço (URL) ou
 *    mensagem de erro.
 */
import { EMAIL_INVALID_MESSAGE, PHONE_INVALID_MESSAGE, cleanEmail, phoneDigits } from "@/gestao/lib/integrations/fiscal/contact";
import { isValidCnpj, isValidCpf, maskTaxId, onlyDigits } from "@/gestao/lib/integrations/fiscal/tax-id";
import type { StaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-contract";

export type ClientSource = "stays" | "manual";
export type ClientRole = "titular" | "acompanhante" | "tomador";
export type ClientNoteKind = "lodging" | "consumption";

export type ClientRecord = {
  id: string;
  name: string;
  /** Só os números. */ cpf: string | null;
  /** Só os números. */ cnpj: string | null;
  /** Letras e números, maiúsculas. */ passport: string | null;
  /** Só os números. */ phone: string | null;
  email: string | null;
  source: ClientSource;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** O que a tela manda para criar ou corrigir um cliente (tudo texto, como foi digitado). */
export type ClientFields = { name: string; cpf: string | null; cnpj: string | null; passport: string | null; phone: string | null; email: string | null };
export type ClientInputCheck =
  | { ok: true; value: ClientFields }
  | { ok: false; field: "name" | "document" | "passport" | "phone" | "email"; message: string };

export const CLIENT_NAME_MAX = 150;
export const CLIENT_NAME_REQUIRED = "Informe o nome do cliente (pelo menos 2 letras).";
export const CLIENT_DOCUMENT_INVALID = "Confira o CPF (11 números) ou o CNPJ (14 números), ou deixe em branco.";
export const CLIENT_PASSPORT_INVALID = "Confira o passaporte: de 5 a 20 letras e números, ou deixe em branco.";
/** Frase única para o banco ainda sem o 07: a tela e a confirmação da nota mostram e seguem. */
export const CLIENTS_PENDING_MESSAGE = "Cadastro de clientes aguardando atualização do banco.";
export const CLIENTS_UNAVAILABLE_MESSAGE = "Não foi possível ler o cadastro de clientes agora. Tente de novo em instantes.";

const cleanText = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const SQL_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Passaporte só com letras e números, em maiúsculas; "" = em branco; null = fora do formato. */
export function cleanPassport(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\s.\-/]/g, "").toUpperCase();
  if (!clean) return "";
  return /^[A-Z0-9]{5,20}$/.test(clean) ? clean : null;
}

/**
 * Confere o que foi digitado no cadastro. document = CPF ou CNPJ (com ou sem máscara). Só o nome é obrigatório; os
 * demais, quando vêm, têm de ser plausíveis (os mesmos limites do banco).
 */
export function checkClientInput(raw: { name?: unknown; document?: unknown; passport?: unknown; phone?: unknown; email?: unknown }): ClientInputCheck {
  const name = typeof raw.name === "string" ? cleanText(raw.name) : "";
  if (name.length < 2) return { ok: false, field: "name", message: CLIENT_NAME_REQUIRED };
  if (name.length > CLIENT_NAME_MAX) return { ok: false, field: "name", message: `O nome pode ter no máximo ${CLIENT_NAME_MAX} letras.` };
  if (raw.document !== undefined && raw.document !== null && typeof raw.document !== "string") return { ok: false, field: "document", message: CLIENT_DOCUMENT_INVALID };
  const digits = onlyDigits(typeof raw.document === "string" ? raw.document : "");
  if (typeof raw.document === "string" && raw.document.trim() && !digits) return { ok: false, field: "document", message: CLIENT_DOCUMENT_INVALID };
  let cpf: string | null = null;
  let cnpj: string | null = null;
  if (digits) {
    if (digits.length === 11 && isValidCpf(digits)) cpf = digits;
    else if (digits.length === 14 && isValidCnpj(digits)) cnpj = digits;
    else return { ok: false, field: "document", message: CLIENT_DOCUMENT_INVALID };
  }
  const passport = cleanPassport(raw.passport);
  if (passport === null) return { ok: false, field: "passport", message: CLIENT_PASSPORT_INVALID };
  const phone = phoneDigits(raw.phone);
  if (phone === null) return { ok: false, field: "phone", message: PHONE_INVALID_MESSAGE };
  const email = cleanEmail(raw.email);
  if (email === null || (email && (email.length < 6 || !SQL_EMAIL.test(email)))) return { ok: false, field: "email", message: EMAIL_INVALID_MESSAGE };
  return { ok: true, value: { name, cpf, cnpj, passport: passport || null, phone: phone || null, email: email ? email.toLowerCase() : null } };
}

/** "CPF ***.982.247-**", "CNPJ **.222.333/0001-**", "Passaporte ****1234" ou "Sem documento": como as listas mostram. */
export function clientDocumentLabel(client: Pick<ClientRecord, "cpf" | "cnpj" | "passport">): string {
  if (client.cpf) return `CPF ${maskTaxId(client.cpf)}`;
  if (client.cnpj) return `CNPJ ${maskTaxId(client.cnpj)}`;
  if (client.passport) return `Passaporte ${"*".repeat(Math.max(0, client.passport.length - 4))}${client.passport.slice(-4)}`;
  return "Sem documento";
}

/** Telefone só com o fim: "(**) *****-4321". */
export const maskPhone = (phone: string) => `(**) *****-${phone.slice(-4)}`;

/**
 * Um cliente como sai nas listas e na busca (para o navegador): documento e telefone só em parte. O cadastro inteiro
 * só sai para a página do próprio cliente e para quem escolhe esse cliente na confirmação da nota.
 */
export type ClientListItem = {
  id: string; name: string; documentLabel: string; phoneLabel: string | null; source: ClientSource; updatedAt: string;
  /** Na lista de uma reserva: como o cliente está nela (titular, acompanhante ou quem recebeu a nota). */ role?: ClientRole;
  /** Na tela de clientes: a estadia mais recente (check-in), quantas reservas e quantas notas. */
  lastStay?: string | null; reservations?: number; notes?: number;
};
export const clientListItem = (client: ClientRecord): ClientListItem => ({ id: client.id, name: client.name, documentLabel: clientDocumentLabel(client),
  phoneLabel: client.phone ? maskPhone(client.phone) : null, source: client.source, updatedAt: client.updatedAt });
/** Iniciais para o avatar: "Ana Maria Teste" → "AT"; um nome só → as duas primeiras letras. */
export function clientInitials(name: string): string {
  const words = name.normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^A-Za-z0-9]+/).filter(word => word.length > 0 && !/^(da|de|do|das|dos|e)$/i.test(word));
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}
/** O que a confirmação da nota recebe do cliente escolhido, para preencher "Quem recebe a nota". */
export type ClientContact = Pick<ClientRecord, "id" | "name" | "cpf" | "cnpj" | "phone" | "email">;

export const CLIENT_ROLE_LABELS: Record<ClientRole, string> = { titular: "Titular", acompanhante: "Acompanhante", tomador: "Recebeu a nota" };
export const CLIENT_SOURCE_LABELS: Record<ClientSource, string> = { stays: "Da reserva (Stays)", manual: "Cadastrado à mão" };
export const CLIENT_NOTE_KIND_LABELS: Record<ClientNoteKind, string> = { lodging: "Nota de hospedagem", consumption: "Nota de consumo" };

// ---------------------------------------------------------------------------------------------------------------
// Banco ainda sem o 07
// ---------------------------------------------------------------------------------------------------------------

/**
 * Erro de tabela ou função que não existe (o 07 ainda não foi aplicado): 42P01 (tabela), 42883 (função) e as
 * respostas da API do Supabase para o mesmo caso (PGRST205 tabela fora do cache, PGRST202 função fora do cache).
 */
export function isClientsSchemaMissing(error: { code?: string | null } | null | undefined): boolean {
  return !!error && ["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code ?? "");
}

// ---------------------------------------------------------------------------------------------------------------
// Stays: titular e acompanhantes de uma reserva
// ---------------------------------------------------------------------------------------------------------------

/** Uma pessoa da reserva, pronta para a função gestao.sync_stays_clients (os nomes dos campos são os do banco). */
export type StaysClientPerson = {
  role: "titular" | "acompanhante";
  name: string;
  cpf: string | null;
  passport: string | null;
  phone: string | null;
  email: string | null;
  stays_key: string | null;
};
export type StaysReservationClients = {
  reservation: { external_id: string; reference: string; check_in: string | null; check_out: string | null };
  people: StaysClientPerson[];
};

/** Nome para comparar: sem acento, minúsculas, espaços simples. */
export function comparableName(name: string): string {
  return cleanText(name).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
/** Resumo curto e estável do nome (FNV-1a), para a chave do acompanhante sem documento: o nome não vai inteiro na chave. */
export function nameDigest(name: string): string {
  let hash = 2_166_136_261;
  for (const character of comparableName(name)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Nome que a Stays (ou o canal de venda) põe no lugar do hóspede que ninguém informou: "adult1", "Adulto 2",
 * "Child 1", "Criança", "Hóspede 3", "Guest", "Infant", "Bebê", "N/A"... Não é pessoa: não vira cliente.
 */
const PLACEHOLDER_NAME = /^(?:(?:adult[oae]?s?|child(?:ren)?|crian[cç]as?|infants?|beb[eê]s?|baby|kids?|guests?|h[oó]spedes?|pax|pessoa|cliente|acompanhante|titular|teen|menor|nome)\s*(?:n[ºo°.]?\s*)?[-#_.]?\s*\d*|n\/?a|sem nome|n[aã]o informado|desconhecido|unknown|none|null|undefined|test[e]?|xxx+)$/;
/**
 * O mesmo filtro em expressão regular do Postgres (operador ~*, sem diferença de maiúsculas), para esconder das listas
 * os marcadores que entraram antes deste filtro existir. Inclui nome sem nenhuma letra.
 */
export const PLACEHOLDER_NAME_SQL = "^[[:space:]]*((adult[oae]?s?|child(ren)?|crian[cç]as?|infants?|beb[eêe]s?|baby|kids?|guests?|h[oó]spedes?|pax|pessoa|cliente|acompanhante|titular|teen|menor|nome)[[:space:]]*(n[ºo°.]?[[:space:]]*)?[-#_.]?[[:space:]]*[0-9]*|n/?a|sem nome|n[aã]o informado|desconhecido|unknown|none|null|undefined|teste?|x{3,}|[^[:alpha:]]*)[[:space:]]*$";
export function isPlaceholderGuestName(name: string | null | undefined): boolean {
  const comparable = comparableName(name ?? "");
  if (!/\p{L}/u.test(comparable)) return true;
  const letters = comparable.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return true;
  return PLACEHOLDER_NAME.test(comparable);
}

const STAYS_ID = /^[A-Za-z0-9_-]{1,120}$/;
/** Data de verdade (AAAA-MM-DD que existe no calendário): "2025-13-40" derrubaria a gravação inteira da reserva. */
const DATE = { test: (value: string | null | undefined) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
} };
const validCpf = (value: string | null | undefined) => value && isValidCpf(value) ? value : null;
const validPhone = (value: string | null | undefined) => { const digits = phoneDigits(value ?? ""); return digits || null; };
const validEmail = (value: string | null | undefined) => {
  const email = cleanEmail(value ?? "");
  return email && email.length >= 6 && SQL_EMAIL.test(email) ? email.toLowerCase() : null;
};

/**
 * Titular e acompanhantes de uma reserva lida da Stays, sem repetir a mesma pessoa:
 *  - titular = o cadastro do cliente da reserva (client, chave "client:<_idclient>"); sem ele, o hóspede marcado como
 *    principal na lista (ou primaryGuestName), com a mesma chave;
 *  - acompanhante = cada outro hóspede da lista. Chave: o id que a Stays der para o hóspede ("guest:<id>"); sem id,
 *    "guest:<reserva>:<resumo do nome>" (o mesmo acompanhante sem documento vira um cliente por reserva);
 *  - o hóspede da lista com o mesmo nome, CPF ou passaporte do titular é o próprio titular (completa o que faltar).
 * Nome com menos de 2 letras, ou de marcador ("adult1", "Adulto 2", "Child 1"...), é ignorado. Nada aqui lança.
 */
export function clientsFromStaysReservation(detail: Pick<StaysReservationDetail, "externalId" | "reference" | "clientId" | "client" | "guestsList" | "primaryGuestName" | "checkInDate" | "checkOutDate">): StaysReservationClients | null {
  if (!detail.externalId || !/^[A-Za-z0-9_-]{1,80}$/.test(detail.reference)) return null;
  const people: StaysClientPerson[] = [];
  const clientKey = detail.clientId && STAYS_ID.test(detail.clientId) ? `client:${detail.clientId}` : null;
  const guests = detail.guestsList ?? [];
  // O hóspede da lista com o mesmo cadastro de cliente da reserva é o titular, mesmo com o nome escrito diferente.
  const primaryGuest = (clientKey ? guests.find(guest => guest.staysClientId === detail.clientId) : undefined)
    ?? guests.find(guest => guest.primary) ?? (guests.length === 1 ? guests[0] : undefined);
  // O primeiro nome de verdade entre o cadastro, o hóspede principal e o nome da reserva ("adult1" não conta).
  const titularName = [detail.client?.name, primaryGuest?.name, detail.primaryGuestName]
    .map(name => cleanText(name ?? "")).find(name => name.length >= 2 && !isPlaceholderGuestName(name)) ?? "";
  // Mesma pessoa: mesmo cadastro da Stays, mesmo CPF ou passaporte; pelo nome só quando nenhum documento diverge
  // (pai e filho com o mesmo nome e CPFs diferentes continuam duas pessoas).
  const same = (a: StaysClientPerson, b: { name: string; cpf: string | null; passport: string | null; key: string | null }) => {
    if (a.stays_key && a.stays_key === b.key) return true;
    if (a.cpf && b.cpf) return a.cpf === b.cpf;
    if (a.passport && b.passport) return a.passport === b.passport;
    return comparableName(a.name) === comparableName(b.name);
  };
  if (titularName) {
    const cpf = validCpf(detail.client?.cpf) ?? validCpf(primaryGuest?.cpf);
    const passport = cpf ? null : cleanPassport(detail.client?.passport ?? primaryGuest?.passport ?? null) || null;
    people.push({ role: "titular", name: titularName.slice(0, CLIENT_NAME_MAX).trim(), cpf, passport,
      phone: validPhone(detail.client?.phone) ?? validPhone(primaryGuest?.phone),
      email: validEmail(detail.client?.email) ?? validEmail(primaryGuest?.email), stays_key: clientKey });
  }
  for (const guest of guests) {
    const name = cleanText(guest.name);
    if (name.length < 2 || isPlaceholderGuestName(name)) continue;
    const cpf = validCpf(guest.cpf);
    const passport = cpf ? null : cleanPassport(guest.passport ?? null) || null;
    const clientId = guest.staysClientId && STAYS_ID.test(guest.staysClientId) ? guest.staysClientId : null;
    const staysId = guest.staysId && STAYS_ID.test(guest.staysId) ? guest.staysId : null;
    // Chave: o cadastro de cliente da Stays (o mesmo "client:" do titular, e o mesmo em toda reserva); sem ele, o item
    // da lista; sem nenhum dos dois, a reserva e um resumo do nome.
    const key = clientId ? `client:${clientId}` : staysId ? `guest:${staysId}` : `guest:${detail.externalId.slice(0, 80)}:${nameDigest(name)}`;
    const candidate = { name, cpf, passport, key };
    const titular = people.find(person => person.role === "titular");
    // O hóspede principal da lista é o titular (com outro nome escrito), salvo se o documento dele for outro.
    const conflicts = !!titular && ((!!titular.cpf && !!cpf && titular.cpf !== cpf) || (!!titular.passport && !!passport && titular.passport !== passport));
    const known = (guest === primaryGuest && titular && !conflicts ? titular : null)
      ?? people.find(person => same(person, candidate));
    if (known) {
      // O mesmo hóspede (ou o titular na lista): só completa o que faltar.
      known.cpf ??= cpf;
      if (!known.cpf) known.passport ??= passport;
      known.phone ??= validPhone(guest.phone);
      known.email ??= validEmail(guest.email);
      continue;
    }
    people.push({ role: guest === primaryGuest && !titular ? "titular" : "acompanhante",
      name: name.slice(0, CLIENT_NAME_MAX).trim(), cpf, passport, phone: validPhone(guest.phone), email: validEmail(guest.email), stays_key: key });
  }
  if (!people.length) return null;
  return { reservation: staysReservationPayload(detail), people: people.slice(0, 60) };
}

/** A reserva como a função gestao.sync_stays_clients espera (datas que não existem ou fora de ordem ficam null). */
export function staysReservationPayload(detail: Pick<StaysReservationDetail, "externalId" | "reference" | "checkInDate" | "checkOutDate">): StaysReservationClients["reservation"] {
  return { external_id: detail.externalId, reference: detail.reference,
    check_in: DATE.test(detail.checkInDate) ? detail.checkInDate : null,
    check_out: DATE.test(detail.checkOutDate) && (!DATE.test(detail.checkInDate) || detail.checkOutDate >= detail.checkInDate) ? detail.checkOutDate : null };
}

/** Quantas pessoas a reserva tem (um lugar para cada no cadastro): o total da Stays ou a soma por idade, o maior. */
export function reservationGuestSlots(detail: { guestCount?: number | null; adults?: number | null; children?: number | null; infants?: number | null }): number {
  const sum = (detail.adults ?? 0) + (detail.children ?? 0) + (detail.infants ?? 0);
  return Math.min(Math.max(detail.guestCount ?? 0, sum, 0), 60);
}

// ---------------------------------------------------------------------------------------------------------------
// Busca
// ---------------------------------------------------------------------------------------------------------------

export type ClientSearch = { name: string | null; digits: string | null; /** Números incompletos: não procura. */ incomplete?: true };
/** Frase da tela quando a pessoa digitou só parte de um número. */
export const CLIENT_SEARCH_INCOMPLETE = "Para buscar por número, digite o CPF (11), o CNPJ (14) ou o telefone com DDD completos.";
/**
 * O que a pessoa digitou na busca. Números só COMPLETOS (CPF com 11, CNPJ com 14, telefone com DDD de 10 a 13) e só
 * o valor exato: por pedaço de número daria para ir descobrindo o cadastro inteiro. Texto procura no nome. Só
 * letras, números, espaço, ponto, apóstrofo e hífen entram no filtro (nada que mude a consulta).
 */
export function parseClientSearch(value: unknown): ClientSearch {
  if (typeof value !== "string") return { name: null, digits: null };
  const typed = value.slice(0, 80).trim();
  const digits = onlyDigits(typed);
  if (digits && /^[\d\s.\-/()+]+$/.test(typed)) {
    return digits.length >= 10 && digits.length <= 14 ? { name: null, digits } : { name: null, digits: null, incomplete: true };
  }
  const name = typed.normalize("NFC").replace(/[^\p{L}\p{N}\s.'-]/gu, " ").replace(/\s+/g, " ").trim();
  return { name: name.length >= 2 ? name : null, digits: null };
}
/** Filtro do PostgREST para a busca por número (valor exato; só números, nada que mude a consulta). */
export function clientDigitsFilter(digits: string): string {
  if (digits.length === 14) return `cnpj.eq.${digits}`;
  if (digits.length === 11) return `cpf.eq.${digits},phone.eq.${digits}`;
  return `phone.eq.${digits}`;
}

/** Ordem da lista: nome, sem acento, sem diferença de maiúsculas. */
export function sortClients<T extends Pick<ClientRecord, "name">>(clients: readonly T[]): T[] {
  return [...clients].sort((a, b) => comparableName(a.name).localeCompare(comparableName(b.name), "pt-BR"));
}
