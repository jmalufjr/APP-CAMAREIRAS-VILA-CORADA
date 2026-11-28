import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { SaxesParser } from "saxes";
import type { AdnDfe } from "./adn-readonly.server";

const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_XML_BYTES = 8 * 1024 * 1024;

export type PreparedAdnEntry = {
  nsu: string;
  access_key: string;
  document_type: AdnDfe["documentType"];
  event_type: string | null;
  company_roles: Array<"issuer" | "recipient" | "intermediary">;
  generated_at: string;
  payload_sha256: string;
  payload_ciphertext: string;
  payload_iv: string;
  payload_tag: string;
};

function fail(code: string): never {
  throw new Error(`ADN_PAYLOAD_${code}`);
}

function decodeDocument(encoded: string): { compressed: Buffer; xml: Buffer } {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) fail("BASE64_INVALID");
  const compressed = Buffer.from(encoded, "base64");
  if (compressed.length < 3 || compressed.length > MAX_COMPRESSED_BYTES
    || compressed[0] !== 0x1f || compressed[1] !== 0x8b) fail("GZIP_INVALID");
  let xml: Buffer;
  try {
    xml = gunzipSync(compressed, { maxOutputLength: MAX_XML_BYTES });
  } catch {
    fail("DECOMPRESSION_FAILED");
  }
  if (xml.length === 0 || xml.length > MAX_XML_BYTES) fail("XML_SIZE_INVALID");
  return { compressed, xml };
}

/** Validate XML without DTD/external entities; retain no guest identity in metadata. */
function companyRoles(xml: Buffer, companyCnpj: string, documentType: AdnDfe["documentType"]): PreparedAdnEntry["company_roles"] {
  const parser = new SaxesParser({ xmlns: true });
  const path: string[] = [];
  const roles = new Set<PreparedAdnEntry["company_roles"][number]>();
  let root = "";
  let cnpjText = "";
  try {
    parser.on("doctype", () => fail("DTD_FORBIDDEN"));
    parser.on("opentag", tag => {
      if (path.length === 0) root = tag.local;
      path.push(tag.local);
      if (tag.local === "CNPJ") cnpjText = "";
    });
    parser.on("text", value => {
      if (path.at(-1) === "CNPJ") cnpjText += value;
    });
    parser.on("closetag", tag => {
      if (tag.local === "CNPJ" && cnpjText.trim() === companyCnpj) {
        if (path.includes("emit") || path.includes("prest")) roles.add("issuer");
        if (path.includes("toma")) roles.add("recipient");
        if (path.includes("interm")) roles.add("intermediary");
      }
      path.pop();
    });
    parser.write(xml.toString("utf8")).close();
  } catch {
    fail("XML_INVALID");
  }
  if (documentType === "NFSE" && root !== "NFSe") fail("ROOT_INVALID");
  if (documentType === "NFSE" && roles.size === 0) fail("COMPANY_NOT_IN_DOCUMENT");
  return [...roles];
}

/** The encrypted compressed original is the sole persisted payload. */
export function prepareAdnEntry(document: AdnDfe, companyCnpj: string, key: Buffer): PreparedAdnEntry {
  if (!/^\d{14}$/.test(companyCnpj)) fail("COMPANY_INVALID");
  if (!Buffer.isBuffer(key) || key.length !== 32) fail("KEY_INVALID");
  const { compressed, xml } = decodeDocument(document.xmlBase64);
  const roles = companyRoles(xml, companyCnpj, document.documentType);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return {
    nsu: document.nsu,
    access_key: document.accessKey,
    document_type: document.documentType,
    event_type: document.eventType,
    company_roles: roles,
    generated_at: document.generatedAt,
    payload_sha256: createHash("sha256").update(xml).digest("hex"),
    payload_ciphertext: ciphertext.toString("base64"),
    payload_iv: iv.toString("base64"),
    payload_tag: cipher.getAuthTag().toString("base64"),
  };
}

/** Internal recovery only; never expose the returned bytes through a page or log. */
export function decryptAdnOriginal(
  entry: Pick<PreparedAdnEntry, "payload_iv" | "payload_tag" | "payload_ciphertext" | "payload_sha256">,
  key: Buffer,
): Buffer {
  if (!Buffer.isBuffer(key) || key.length !== 32) fail("KEY_INVALID");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(entry.payload_iv, "base64"));
    decipher.setAuthTag(Buffer.from(entry.payload_tag, "base64"));
    const compressed = Buffer.concat([
      decipher.update(Buffer.from(entry.payload_ciphertext, "base64")), decipher.final(),
    ]);
    const xml = decodeDocument(compressed.toString("base64")).xml;
    if (createHash("sha256").update(xml).digest("hex") !== entry.payload_sha256) fail("HASH_MISMATCH");
    return xml;
  } catch {
    fail("DECRYPTION_FAILED");
  }
}
