import "server-only";
import { isValidCnpj } from "./tax-id";

/** Confere os dois digitos verificadores de um CNPJ com 14 digitos, sem mascara. A conta fica em ./tax-id (pura). */
export { isValidCnpj };

/**
 * CNPJ do emitente. Vem somente da variavel de servidor FISCAL_CNPJ e falha
 * fechado quando ela esta ausente, sem 14 digitos ou com digitos verificadores invalidos.
 */
export function fiscalCompanyCnpj(): string {
  const value = process.env.FISCAL_CNPJ ?? "";
  if (!isValidCnpj(value)) throw new Error("FISCAL_ENVIRONMENT_UNCONFIGURED");
  return value;
}
