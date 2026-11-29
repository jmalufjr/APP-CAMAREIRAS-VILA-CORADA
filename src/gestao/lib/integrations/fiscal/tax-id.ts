/**
 * CPF e CNPJ: só contas e formatação. Sem rede, sem banco, sem variável de ambiente e sem "server-only": serve à tela,
 * às rotas, à nota de hospedagem (NFS-e) e à nota de consumo (NFC-e). É o único lugar que confere dígito verificador.
 *
 * Só CPF de 11 números e CNPJ de 14 números. CNPJ com letras (o formato novo da Receita) não é aceito aqui.
 */

export type TaxIdKind = "cpf" | "cnpj";

/** Só os números do texto (tira ponto, traço, barra, espaço e o que mais houver). */
export function onlyDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Confere os dois dígitos verificadores de um CPF com 11 números, sem máscara. Sequência repetida não vale. */
export function isValidCpf(value: string): boolean {
  if (typeof value !== "string" || !/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(value[index]) * (length + 1 - index);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(value[9]) && digit(10) === Number(value[10]);
}

/** Confere os dois dígitos verificadores de um CNPJ com 14 números, sem máscara. Sequência repetida não vale. */
export function isValidCnpj(value: string): boolean {
  if (typeof value !== "string" || !/^\d{14}$/.test(value) || /^(\d)\1{13}$/.test(value)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(value[index]) * (((length - 1 - index) % 8) + 2);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(value[12]) && digit(13) === Number(value[13]);
}

/** "cpf" para 11 números, "cnpj" para 14, null para qualquer outra quantidade. Não confere os dígitos verificadores. */
export function taxIdKind(value: string | null | undefined): TaxIdKind | null {
  const digits = onlyDigits(value);
  return digits.length === 11 ? "cpf" : digits.length === 14 ? "cnpj" : null;
}

/** CPF ou CNPJ com os dígitos verificadores certos (aceita com ou sem máscara). */
export function isValidTaxId(value: string | null | undefined): boolean {
  const digits = onlyDigits(value);
  return digits.length === 11 ? isValidCpf(digits) : digits.length === 14 ? isValidCnpj(digits) : false;
}

/**
 * "000.000.000-00" ou "00.000.000/0000-00". Enquanto a pessoa digita (menos números do que o documento inteiro),
 * devolve a máscara até onde dá: até 11 números como CPF, de 12 a 14 como CNPJ. Números além de 14 são descartados.
 */
export function formatTaxId(value: string | null | undefined): string {
  const digits = onlyDigits(value).slice(0, 14);
  if (digits.length <= 11) {
    return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)].filter(Boolean).join(".") + (digits.length > 9 ? `-${digits.slice(9)}` : "");
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}${digits.length > 12 ? `-${digits.slice(12)}` : ""}`;
}

/**
 * Documento para MOSTRAR sem expor tudo: "***.456.789-**" (CPF) ou "**.345.678/0001-**" (CNPJ).
 * Texto que não tem 11 nem 14 números devolve "" (nunca o texto original).
 */
export function maskTaxId(value: string | null | undefined): string {
  const digits = onlyDigits(value);
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  if (digits.length === 14) return `**.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-**`;
  return "";
}
