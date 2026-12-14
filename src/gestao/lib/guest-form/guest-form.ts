import { cleanPassport, clientDocumentLabel } from "@/gestao/lib/clients/clients";
import { cleanEmail, EMAIL_INVALID_MESSAGE, phoneDigits } from "@/gestao/lib/integrations/fiscal/contact";
import { isValidCnpj, isValidCpf, onlyDigits } from "@/gestao/lib/integrations/fiscal/tax-id";

/**
 * Ficha do hóspede (link público da reserva): regras sem rede nem banco, usadas pela página pública, pelas rotas e
 * pela tela da reserva. Tudo que chega do navegador passa por parseGuestFormInput: texto sem caractere de controle,
 * sem "<" e ">", com tamanho máximo; documentos só com números (e conferidos); arquivo conferido pelos primeiros bytes.
 * O que sai daqui é sempre texto simples: as telas mostram com React (que escapa) e a nota fiscal escapa de novo.
 */

/**
 * Código do link: 10 letras e números aleatórios (cerca de 59 bits, o link curto de ficha.vilacorada.com.br). Os links
 * gerados antes (43 caracteres em base64url) continuam valendo até vencer.
 */
export const GUEST_FORM_TOKEN = /^(?:[A-Za-z0-9]{10}|[A-Za-z0-9_-]{43})$/;
export const isGuestFormToken = (value: unknown): value is string => typeof value === "string" && GUEST_FORM_TOKEN.test(value);

/** Validade que a equipe pode escolher ao gerar ou reativar o link (dias). */
export const GUEST_FORM_DAYS = [1, 3, 7, 15, 30] as const;
export type GuestFormDays = typeof GUEST_FORM_DAYS[number];
export const GUEST_FORM_DEFAULT_DAYS: GuestFormDays = 7;
export const isGuestFormDays = (value: unknown): value is GuestFormDays => GUEST_FORM_DAYS.includes(value as GuestFormDays);

/** Arquivo do documento: PDF ou foto (JPG, PNG), até 4 MB. */
export const GUEST_FORM_FILE_MAX = 4 * 1024 * 1024;
export type GuestFormFileType = "application/pdf" | "image/jpeg" | "image/png";
/** Corpo inteiro do envio (campos + arquivo): abaixo do limite de 4,5 MB das funções da Vercel. */
export const GUEST_FORM_BODY_MAX = GUEST_FORM_FILE_MAX + 256 * 1024;

export const GUEST_FORM_PENDING_MESSAGE = "Ficha do hóspede aguardando atualização do banco.";
export const GUEST_FORM_UNAVAILABLE_MESSAGE = "Não foi possível ler a ficha do hóspede agora. Tente de novo em instantes.";

export const BRAZIL_STATES = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
  "RS", "RO", "RR", "SC", "SP", "SE", "TO"] as const;

/** Situação do link vista pela equipe. "expired" = estava ativo e passou da validade. */
export type GuestFormLinkStatus = "active" | "expired" | "inactive" | "submitted";
export const GUEST_FORM_STATUS_LABELS: Record<GuestFormLinkStatus, string> = {
  active: "Ativo", expired: "Vencido", inactive: "Desativado", submitted: "Ficha recebida",
};
export function guestFormLinkStatus(status: string, expiresAt: string, now = Date.now()): GuestFormLinkStatus {
  if (status === "inactive") return "inactive";
  if (status === "submitted") return "submitted";
  return Date.parse(expiresAt) > now ? "active" : "expired";
}

export type GuestFormAddress =
  | { country: "BR"; cep: string; street: string; number: string; complement: string | null; district: string; city: string; state: string }
  | { country: "other"; countryName: string; text: string };

/** Em nome de quem saem as notas (hospedagem e consumo). */
export type GuestFormInvoice =
  | { mode: "self" }
  | { mode: "other"; name: string; cpf: string | null; cnpj: string | null };

/** O que o hóspede enviou, já conferido. É isto que vai cifrado para o banco. */
export type GuestFormData = {
  version: 1;
  name: string;
  cpf: string | null;
  passport: string | null;
  email: string;
  phone: string;
  address: GuestFormAddress;
  invoice: GuestFormInvoice;
  /** Quando o hóspede enviou (ISO). */
  submittedAt: string;
  /** Nome original do arquivo anexado, limpo (só para a equipe reconhecer). */
  fileName: string | null;
};

export type GuestFormField = "name" | "document" | "email" | "phone" | "cep" | "street" | "number" | "complement" | "district" | "city" | "state"
  | "countryName" | "addressText" | "invoiceName" | "invoiceDocument" | "consent" | "file";
export type GuestFormCheck = { ok: true; value: Omit<GuestFormData, "submittedAt" | "fileName"> } | { ok: false; field: GuestFormField; message: string };

/** Texto livre: sem caractere de controle, sem "<" e ">", espaços simples, cortado no tamanho. */
export function cleanFormText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}
const hasLetters = (value: string, minimum: number) => (value.match(/\p{L}/gu) ?? []).length >= minimum;
export const cepDigits = (value: unknown) => typeof value === "string" ? onlyDigits(value).slice(0, 9) : "";
export const formatCep = (digits: string) => digits.length === 8 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;

/**
 * Confere a ficha enviada. raw: os campos do formulário como texto (nenhum outro tipo é aceito).
 * Documento do hóspede: CPF (brasileiro) ou passaporte (estrangeiro sem CPF). Notas: no nome dele ou de outra pessoa
 * ou empresa (nome + CPF ou CNPJ). Endereço: no Brasil, pelo CEP; fora, em texto.
 */
export function parseGuestFormInput(raw: Record<string, unknown>): GuestFormCheck {
  const text = (key: string, max: number) => cleanFormText(raw[key], max);
  const name = text("name", 150);
  if (name.length < 3 || !hasLetters(name, 3)) return { ok: false, field: "name", message: "Informe seu nome completo." };

  let cpf: string | null = null;
  let passport: string | null = null;
  if (raw.documentType === "passport") {
    const value = cleanPassport(text("passport", 30));
    if (!value) return { ok: false, field: "document", message: "Informe o número do passaporte (de 5 a 20 letras e números)." };
    passport = value;
  } else {
    const digits = onlyDigits(text("cpf", 20));
    if (digits.length !== 11 || !isValidCpf(digits)) return { ok: false, field: "document", message: "Confira o CPF (11 números)." };
    cpf = digits;
  }

  const email = cleanEmail(text("email", 80));
  if (!email || email.length < 6 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, field: "email", message: EMAIL_INVALID_MESSAGE.replace(" ou deixe em branco", "") };
  const phone = phoneDigits(text("phone", 30));
  if (!phone) return { ok: false, field: "phone", message: "Informe o telefone com DDD (ou com o código do país)." };

  let address: GuestFormAddress;
  if (raw.country === "other") {
    const countryName = text("countryName", 60);
    const addressText = text("addressText", 300);
    if (countryName.length < 2 || !hasLetters(countryName, 2)) return { ok: false, field: "countryName", message: "Informe o país." };
    if (addressText.length < 8) return { ok: false, field: "addressText", message: "Informe o endereço completo (rua, número, cidade)." };
    address = { country: "other", countryName, text: addressText };
  } else {
    const cep = cepDigits(text("cep", 12));
    if (cep.length !== 8 || /^(\d)\1{7}$/.test(cep)) return { ok: false, field: "cep", message: "Confira o CEP (8 números)." };
    const street = text("street", 120);
    const number = text("number", 20);
    const complement = text("complement", 80) || null;
    const district = text("district", 80);
    const city = text("city", 80);
    const state = text("state", 2).toUpperCase();
    if (street.length < 2) return { ok: false, field: "street", message: "Informe a rua." };
    if (!number) return { ok: false, field: "number", message: "Informe o número (ou \"s/n\")." };
    if (district.length < 2) return { ok: false, field: "district", message: "Informe o bairro." };
    if (city.length < 2 || !hasLetters(city, 2)) return { ok: false, field: "city", message: "Informe a cidade." };
    if (!BRAZIL_STATES.includes(state as typeof BRAZIL_STATES[number])) return { ok: false, field: "state", message: "Escolha o estado." };
    address = { country: "BR", cep, street, number, complement, district, city, state };
  }

  let invoice: GuestFormInvoice = { mode: "self" };
  if (raw.invoiceMode === "other") {
    const invoiceName = text("invoiceName", 150);
    if (invoiceName.length < 2 || !hasLetters(invoiceName, 2)) return { ok: false, field: "invoiceName", message: "Informe o nome ou a razão social de quem recebe as notas." };
    const digits = onlyDigits(text("invoiceDocument", 24));
    if (digits.length === 11 && isValidCpf(digits)) invoice = { mode: "other", name: invoiceName, cpf: digits, cnpj: null };
    else if (digits.length === 14 && isValidCnpj(digits)) invoice = { mode: "other", name: invoiceName, cpf: null, cnpj: digits };
    else return { ok: false, field: "invoiceDocument", message: "Confira o CPF (11 números) ou o CNPJ (14 números) de quem recebe as notas." };
  }
  // Hóspede só com passaporte e notas "no meu nome": a nota sai sem CPF (a equipe confere na emissão).

  if (raw.consent !== "on" && raw.consent !== true) return { ok: false, field: "consent", message: "Confirme que os dados estão corretos e que autoriza o uso deles na sua estadia." };
  return { ok: true, value: { version: 1, name, cpf, passport, email: email.toLowerCase(), phone, address, invoice } };
}

/** Tipo do arquivo pelos primeiros bytes (nunca pelo nome nem pelo que o navegador diz). null = não é PDF, JPG nem PNG. */
export function detectGuestFormFile(bytes: Uint8Array): GuestFormFileType | null {
  const starts = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  return null;
}
export const GUEST_FORM_FILE_EXTENSION: Record<GuestFormFileType, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

/** Nome do arquivo só para mostrar: letras, números, ponto, traço e espaço; no máximo 80. */
export function cleanFileName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.normalize("NFC").replace(/[^\p{L}\p{N}._ -]/gu, "").replace(/\s+/g, " ").trim().slice(-80);
  return clean || null;
}

/** Endereço numa linha, para a equipe. */
export function guestFormAddressLine(address: GuestFormAddress): string {
  if (address.country === "other") return `${address.text} · ${address.countryName}`;
  return [`${address.street}, ${address.number}`, address.complement, address.district, `${address.city}/${address.state}`, `CEP ${formatCep(address.cep)}`]
    .filter(Boolean).join(" · ");
}

/** Quem recebe as notas, como a equipe e a nota usam: nome e CPF/CNPJ (null = sem documento: hóspede só com passaporte). */
export function guestFormInvoiceRecipient(data: Pick<GuestFormData, "name" | "cpf" | "invoice">): { name: string; document: string | null; kind: "self" | "other" } {
  if (data.invoice.mode === "other") return { name: data.invoice.name, document: data.invoice.cpf ?? data.invoice.cnpj, kind: "other" };
  return { name: data.name, document: data.cpf, kind: "self" };
}

/** Lê de volta o conteúdo decifrado (vindo do banco): formato fora do esperado = null. */
export function parseStoredGuestForm(value: unknown): GuestFormData | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.version !== 1 || typeof row.name !== "string" || typeof row.email !== "string" || typeof row.phone !== "string"
    || typeof row.submittedAt !== "string" || !row.address || typeof row.address !== "object" || !row.invoice || typeof row.invoice !== "object") return null;
  return row as unknown as GuestFormData;
}

/** A ficha como a equipe vê nas telas (documentos só em parte; o cadastro do cliente tem o documento inteiro). */
export type GuestFormSummary = { name: string; document: string; email: string; phone: string; address: string;
  invoice: { name: string; document: string; kind: "self" | "other" }; submittedAt: string; fileName: string | null };
export function guestFormSummary(data: GuestFormData): GuestFormSummary {
  const recipient = guestFormInvoiceRecipient(data);
  const recipientDocument = recipient.document
    ? clientDocumentLabel(recipient.document.length === 14 ? { cpf: null, cnpj: recipient.document, passport: null } : { cpf: recipient.document, cnpj: null, passport: null })
    : "Sem CPF (hóspede com passaporte)";
  return { name: data.name, document: clientDocumentLabel({ cpf: data.cpf, cnpj: null, passport: data.passport }), email: data.email, phone: data.phone,
    address: guestFormAddressLine(data.address), invoice: { name: recipient.name, document: recipientDocument, kind: recipient.kind },
    submittedAt: data.submittedAt, fileName: data.fileName };
}
