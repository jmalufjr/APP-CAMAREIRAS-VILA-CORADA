/**
 * Telefone e e-mail de quem recebe a nota (as duas notas). Os dois são opcionais; o que vier tem de ser plausível.
 * Puro (sem banco, sem rede): serve à tela, às rotas e aos testes. Nada daqui repete o que foi digitado numa frase.
 */

/** Telefone com DDD: de 10 (fixo) a 15 números (internacional, com o código do país). */
export const PHONE_MIN_DIGITS = 10;
export const PHONE_MAX_DIGITS = 15;
export const EMAIL_MAX = 80;
export const PHONE_INVALID_MESSAGE = "Confira o telefone com DDD (de 10 a 15 números) ou deixe em branco.";
export const EMAIL_INVALID_MESSAGE = "Confira o e-mail ou deixe em branco.";

/**
 * Só os números do telefone. "" = em branco; null = não dá para ser telefone (letras, poucos ou números demais).
 * Aceita a escrita de sempre: "+55 (21) 99999-0000".
 */
export function phoneDigits(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const typed = value.trim();
  if (!typed) return "";
  if (!/^[\d\s()+\-.]+$/.test(typed)) return null;
  const digits = typed.replace(/\D/g, "");
  return digits.length >= PHONE_MIN_DIGITS && digits.length <= PHONE_MAX_DIGITS ? digits : null;
}

/** E-mail já aparado. "" = em branco; null = não parece e-mail ou passa de 80 letras. */
export function cleanEmail(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const email = value.trim();
  if (!email) return "";
  return email.length <= EMAIL_MAX && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** "(21) 99999-0000" para mostrar no campo; números de fora do padrão brasileiro ficam como vieram. */
export function formatPhone(digits: string): string {
  if (/^\d{11}$/.test(digits)) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (/^\d{10}$/.test(digits)) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  if (/^55\d{10,11}$/.test(digits)) return `+55 ${formatPhone(digits.slice(2))}`;
  return digits;
}
