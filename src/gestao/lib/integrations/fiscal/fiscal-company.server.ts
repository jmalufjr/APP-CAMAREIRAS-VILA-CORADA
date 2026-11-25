import "server-only";

/** Confere os dois digitos verificadores de um CNPJ com 14 digitos, sem mascara. */
export function isValidCnpj(value: string): boolean {
  if (!/^\d{14}$/.test(value) || /^(\d)\1{13}$/.test(value)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(value[index]) * (((length - 1 - index) % 8) + 2);
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(value[12]) && digit(13) === Number(value[13]);
}

/**
 * CNPJ do emitente. Vem somente da variavel de servidor FISCAL_CNPJ e falha
 * fechado quando ela esta ausente, sem 14 digitos ou com digitos verificadores invalidos.
 */
export function fiscalCompanyCnpj(): string {
  const value = process.env.FISCAL_CNPJ ?? "";
  if (!isValidCnpj(value)) throw new Error("FISCAL_ENVIRONMENT_UNCONFIGURED");
  return value;
}
