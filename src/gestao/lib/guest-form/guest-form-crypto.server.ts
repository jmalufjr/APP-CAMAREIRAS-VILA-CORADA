import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

/**
 * Cifra da ficha do hóspede (AES-256-GCM). A chave é derivada (HKDF-SHA256, com rótulo próprio) da chave de cifra que
 * a área já usa para guardar o conteúdo das notas fiscais (FISCAL_ISSUANCE_KEY_BASE64): uma chave de "dado guardado",
 * que não se troca. Trocar essa chave deixa ilegíveis as fichas e os links já gravados (igual às notas).
 * Cada conteúdo leva um "contexto" (AAD) com a propriedade e a reserva: uma ficha copiada para outra reserva no banco
 * não decifra.
 */
function key(): Buffer {
  const base = Buffer.from(process.env.FISCAL_ISSUANCE_KEY_BASE64 ?? "", "base64");
  if (base.length !== 32) throw new Error("GUEST_FORM_KEY_MISSING");
  return Buffer.from(hkdfSync("sha256", base, "vila-corada/gestao", "guest-form/v1", 32));
}

export function sealGuestForm(content: Buffer | string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const encrypted = Buffer.concat([cipher.update(typeof content === "string" ? Buffer.from(content, "utf8") : content), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

/** Decifra; conteúdo alterado, contexto errado ou chave trocada lançam erro. */
export function unsealGuestForm(sealed: string, context: string): Buffer {
  const value = Buffer.from(sealed, "base64");
  if (value.length < 29) throw new Error("GUEST_FORM_SEALED_INVALID");
  const decipher = createDecipheriv("aes-256-gcm", key(), value.subarray(0, 12));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]);
}

const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** Código novo do link: 10 letras e números sorteados sem viés (62^10, cerca de 59 bits; o link ainda vence e só o resumo fica no banco). */
export function newGuestFormToken(): string {
  let token = "";
  while (token.length < 10) {
    for (const byte of randomBytes(16)) {
      if (byte < 248 && token.length < 10) token += TOKEN_ALPHABET[byte % 62]; // 248 = 4 × 62: sem viés
    }
  }
  return token;
}
/** Resumo do código: é só isto que o banco usa para achar o link. */
export const guestFormTokenHash = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
export const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export const tokenContext = (property: string, externalId: string) => `guest-form:token:${property}:${externalId}`;
export const dataContext = (property: string, externalId: string) => `guest-form:data:${property}:${externalId}`;
export const documentContext = (property: string, externalId: string) => `guest-form:document:${property}:${externalId}`;
