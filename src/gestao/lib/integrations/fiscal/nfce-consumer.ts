/**
 * Cliente identificado na nota de consumo (NFC-e): CPF ou CNPJ e o nome. Tudo opcional, com uma exceção: com
 * CNPJ o nome (razão social) é obrigatório, porque nota para empresa sem xNome não identifica quem recebe.
 * Puro (sem banco, sem rede, sem "server-only"): serve à prévia, à emissão, ao painel da reserva e aos testes.
 * O documento nunca entra em log nem em mensagem de erro: as frases daqui não repetem o que foi digitado.
 */
import { EMAIL_INVALID_MESSAGE, PHONE_INVALID_MESSAGE, cleanEmail, phoneDigits } from "./contact";
import { NfceError } from "./nfce-errors";
import { fiscalText } from "./nfce/text";
import type { NfceSealedPayload } from "./nfce/types";
import { formatTaxId, isValidCnpj, isValidCpf, maskTaxId, type TaxIdKind } from "./tax-id";

/** Nota de consumo com CNPJ sem o nome da empresa: a frase da tela e da rota. */
export const NFCE_CNPJ_NAME_REQUIRED = "Com CNPJ, escreva o nome da empresa. Ou apague o CNPJ.";
/** Tamanho do nome na nota de consumo (xNome do leiaute da NF-e). */
export const NFCE_CONSUMER_NAME_MIN = 2;
export const NFCE_CONSUMER_NAME_MAX = 60;
/** Até quanto a tela pode mandar (o mesmo limite do nome na nota de hospedagem); o que passar de 60 é cortado na nota. */
export const NFCE_CONSUMER_NAME_INPUT_MAX = 150;

export type NfceConsumer = {
  kind: TaxIdKind;
  /** Só os números: 11 (CPF) ou 14 (CNPJ), com os dígitos verificadores já conferidos. */
  document: string;
  /** Nome como vai na nota (já no conjunto de letras que a nota aceita); null = nota só com o documento. */
  name: string | null;
  /** E-mail (vai no <dest> da nota) e telefone (só guardado: a nota de consumo só leva telefone com endereço completo). */
  email?: string | null;
  phone?: string | null;
};

export type NfceConsumerInput = {
  /** CPF (11) ou CNPJ (14), com ou sem máscara. */
  consumerDocument?: unknown;
  /** Campo antigo, só CPF. Continua aceito; se vier junto com consumerDocument, tem de ser o mesmo documento. */
  consumerCpf?: unknown;
  consumerName?: unknown;
  consumerEmail?: unknown;
  consumerPhone?: unknown;
};

const invalid = (text?: string) => new NfceError("CONSUMER_INVALID", text ? { text } : {});
const absent = (value: unknown) => value === undefined || value === null;

/**
 * Confere o que a tela mandou. null = nota sem identificação do cliente (tudo em branco).
 * Lança NfceError("CONSUMER_INVALID") com a frase certa para cada problema; nada é enviado à SEFAZ.
 */
export function parseNfceConsumer(input: NfceConsumerInput): NfceConsumer | null {
  for (const value of [input.consumerDocument, input.consumerCpf, input.consumerName, input.consumerEmail, input.consumerPhone]) {
    if (!absent(value) && typeof value !== "string") throw invalid();
  }
  // consumerCpf segue a regra de sempre: só CPF, com 11 números.
  const cpf = absent(input.consumerCpf) ? "" : (input.consumerCpf as string).replace(/[.\-\s]/g, "");
  if (cpf && !isValidCpf(cpf)) throw invalid();
  const informed = absent(input.consumerDocument) ? "" : (input.consumerDocument as string).replace(/[.\-/\s]/g, "");
  if (informed && !isValidCpf(informed) && !isValidCnpj(informed)) throw invalid();
  if (cpf && informed && cpf !== informed) throw invalid("Chegaram dois documentos diferentes para o mesmo cliente. Atualize a página e informe o CPF ou CNPJ de novo.");
  const document = informed || cpf;

  const typed = absent(input.consumerName) ? "" : (input.consumerName as string).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (typed.length > NFCE_CONSUMER_NAME_INPUT_MAX) throw invalid("O nome do cliente está grande demais. Encurte o nome e tente de novo.");
  // A nota só aceita letras e sinais comuns e 60 letras no nome: ele é guardado como vai sair nela. Razão social
  // comprida (como a que vem da Receita) é cortada em 60, que é o que cabe no campo da nota; a prévia mostra o corte.
  const name = typed ? fiscalText(typed, NFCE_CONSUMER_NAME_MAX) : "";
  if (typed && name.length < NFCE_CONSUMER_NAME_MIN) throw invalid("Confira o nome do cliente: escreva pelo menos 2 letras, ou deixe o nome em branco.");
  const email = cleanEmail(input.consumerEmail);
  if (email === null) throw invalid(EMAIL_INVALID_MESSAGE);
  const phone = phoneDigits(input.consumerPhone);
  if (phone === null) throw invalid(PHONE_INVALID_MESSAGE);
  if (!document) {
    if (name) throw invalid("Para colocar o nome na nota, informe também o CPF ou CNPJ do cliente. Ou apague o nome.");
    // Telefone e e-mail sem documento não vão a lugar nenhum: a nota sai sem identificação, como sempre.
    return null;
  }
  if (document.length === 14 && !name) throw invalid(NFCE_CNPJ_NAME_REQUIRED);
  return { kind: document.length === 14 ? "cnpj" : "cpf", document, name: name || null,
    ...(email ? { email } : {}), ...(phone ? { phone } : {}) };
}

/** Como o cliente fica guardado no conteúdo cifrado da nota. Sem cliente, é exatamente o que sempre foi: { cpf: null }. */
export function sealedNfceConsumer(consumer: NfceConsumer | null): NfceSealedPayload["consumer"] {
  if (!consumer) return { cpf: null };
  return {
    cpf: consumer.kind === "cpf" ? consumer.document : null,
    ...(consumer.kind === "cnpj" ? { cnpj: consumer.document } : {}),
    ...(consumer.name ? { name: consumer.name } : {}),
    ...(consumer.email ? { email: consumer.email } : {}),
    ...(consumer.phone ? { phone: consumer.phone } : {}),
  };
}

/** Cliente de uma nota para MOSTRAR na tela: o documento vai mascarado, nunca inteiro. */
export type NfceConsumerView = {
  kind: TaxIdKind;
  /** "***.456.789-**" ou "**.345.678/0001-**". */
  documentMasked: string;
  name: string | null;
};

/** Lê o cliente do conteúdo cifrado já aberto. null = nota sem identificação (ou conteúdo que não dá para ler). */
export function nfceConsumerView(consumer: NfceSealedPayload["consumer"] | null | undefined): NfceConsumerView | null {
  if (!consumer || typeof consumer !== "object") return null;
  const cnpj = typeof consumer.cnpj === "string" && /^\d{14}$/.test(consumer.cnpj) ? consumer.cnpj : null;
  const cpf = typeof consumer.cpf === "string" && /^\d{11}$/.test(consumer.cpf) ? consumer.cpf : null;
  const document = cnpj ?? cpf;
  if (!document) return null;
  const name = typeof consumer.name === "string" ? consumer.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, NFCE_CONSUMER_NAME_MAX) : "";
  return { kind: cnpj ? "cnpj" : "cpf", documentMasked: maskTaxId(document), name: name || null };
}

/** O que a prévia devolve sobre o cliente informado: o documento formatado (é o que a própria pessoa digitou) e o nome. */
export function nfceConsumerEcho(consumer: NfceConsumer | null): { kind: TaxIdKind; document: string; formatted: string; name: string | null } | null {
  return consumer ? { kind: consumer.kind, document: consumer.document, formatted: formatTaxId(consumer.document), name: consumer.name } : null;
}
