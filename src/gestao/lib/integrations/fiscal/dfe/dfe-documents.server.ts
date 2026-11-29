import "server-only";

import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Document, Element } from "@xmldom/xmldom";
import type { DfeCompanyRole, DfeIngestEntry, DfeSituation, DfeSource } from "../notes-contract";
import type { DfeZippedDocument } from "./dfe-messages";
import { at, child, descendant, descendants, parseXml, rootName, text, textAt } from "./dfe-xml";

/**
 * Parser dos documentos da Distribuição DFe (docZip = gzip em base64) e preparo da linha para o banco.
 * O que vai guardado é sempre o gzip ORIGINAL cifrado (AES-256-GCM, IV de 12 bytes, sem AAD), no mesmo
 * formato do acervo do ADN: decryptAdnOriginal abre os dois. Nada aqui lança por causa de um documento ruim:
 * o que não dá para ler vira "unreadable" com o original guardado, e o NSU segue.
 */

// Mesmos limites de adn-payload.server.ts, para a leitura (decryptAdnOriginal) aceitar o que foi gravado.
const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_XML_BYTES = 8 * 1024 * 1024;
const ACCESS_KEY = /^\d{44}$/;

/** Dados lidos do documento, sem o NSU e sem o original cifrado. */
export type DfeDocumentMeta = Omit<DfeIngestEntry, "nsu" | "payload_sha256" | "payload_ciphertext" | "payload_iv" | "payload_tag">;

const person = (value: string | null) => {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14 ? digits : null;
};
const label = (value: string | null, max = 200) => value ? value.slice(0, max) : null;
function cents(value: string | null): number | null {
  if (!value || !/^\d{1,13}(?:\.\d{1,10})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  // Arredonda na terceira casa, sem passar por ponto flutuante.
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2)) + (Number(fraction[2] ?? "0") >= 5 ? 1 : 0);
  return Number.isSafeInteger(amount) ? amount : null;
}
/** Data e hora com fuso; a data sozinha (leiaute antigo) vira meia-noite no fuso da pousada. */
function instant(value: string | null): string | null {
  if (!value) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00-03:00` : value;
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(normalized) && Number.isFinite(Date.parse(normalized))
    ? normalized : null;
}
const integer = (value: string | null, max: number) => value && /^\d{1,9}$/.test(value) && Number(value) <= max ? Number(value) : null;
/** Modelo, série e número estão dentro da chave de 44 dígitos (posições 21-22, 23-25 e 26-34). */
function keyParts(key: string) {
  return { model: key.slice(20, 22), series: Number(key.slice(22, 25)), number: Number(key.slice(25, 34)) };
}
const personOf = (group: Element | null) => person(text(child(group, "CNPJ")) ?? text(child(group, "CPF")));
/**
 * O que vai para as colunas de listagem (fora da cifra): só empresa. CNPJ e razão social ficam legíveis para listar
 * e buscar por fornecedor; CPF e nome de pessoa física NUNCA são gravados em claro, nem mascarados: continuam
 * só dentro do XML cifrado, que é aberto na hora quando alguém pede a nota. O banco recusa o que fugir disso.
 * (A comparação com o CNPJ da pousada, para saber o papel dela na nota, continua usando personOf.)
 */
function listedParty(group: Element | null): { document: string | null; name: string | null } {
  const document = personOf(group);
  return document?.length === 14 ? { document, name: label(textAt(group, "xNome")) } : { document: null, name: null };
}
const schemaName = (schema: string) => (schema.replace(/[^\w.-]/g, "").slice(0, 80)) || "desconhecido";
const unreadable = (schema: string): DfeDocumentMeta => ({ schema_name: schemaName(schema), kind: "unreadable", access_key: null });

// ---------------------------------------------------------------------------------------------------------------
// NF-e: resNFe, procNFe, resEvento, procEventoNFe
// ---------------------------------------------------------------------------------------------------------------

const NFE_SUMMARY_SITUATION: Record<string, DfeSituation> = { "1": "authorized", "2": "denied", "3": "cancelled" };
const CANCELLED_PROTOCOL = new Set(["101", "151", "155"]);
const DENIED_PROTOCOL = new Set(["110", "205", "301", "302", "303"]);
const NFE_CANCEL_EVENTS = new Set(["110111", "110112"]);
const REGISTERED_EVENT = new Set(["134", "135", "136", "155"]);

function protocolSituation(status: string | null): DfeSituation {
  if (status && CANCELLED_PROTOCOL.has(status)) return "cancelled";
  if (status && DENIED_PROTOCOL.has(status)) return "denied";
  return "authorized";
}

function nfeSummary(document: Document, schema: string, companyCnpj: string): DfeDocumentMeta | null {
  const root = document.documentElement as Element;
  const key = textAt(root, "chNFe");
  if (!key || !ACCESS_KEY.test(key)) return null;
  const issuer = listedParty(root);
  return {
    schema_name: schemaName(schema), kind: "summary", access_key: key, ...keyParts(key),
    issuer_document: issuer.document, issuer_name: issuer.name,
    // O resumo só é entregue ao destinatário da nota.
    recipient_document: companyCnpj, recipient_name: null,
    issued_at: instant(textAt(root, "dhEmi")), amount_cents: cents(textAt(root, "vNF")),
    situation: NFE_SUMMARY_SITUATION[textAt(root, "cSitNFe") ?? "1"] ?? "authorized",
    company_roles: ["recipient"],
  };
}

function nfeFull(document: Document, schema: string, companyCnpj: string): DfeDocumentMeta | null {
  const info = descendant(document, "infNFe");
  if (!info) return null;
  const key = (info.getAttribute("Id") ?? "").replace(/^NFe/, "");
  if (!ACCESS_KEY.test(key)) return null;
  const ide = child(info, "ide");
  const issuer = child(info, "emit");
  const recipient = child(info, "dest");
  const parts = keyParts(key);
  const roles: DfeCompanyRole[] = [];
  if (personOf(issuer) === companyCnpj) roles.push("issuer");
  if (personOf(recipient) === companyCnpj) roles.push("recipient");
  if (personOf(at(info, "transp/transporta")) === companyCnpj) roles.push("carrier");
  if (!roles.length) roles.push("other");
  return {
    schema_name: schemaName(schema), kind: "full", access_key: key,
    model: /^\d{2}$/.test(textAt(ide, "mod") ?? "") ? textAt(ide, "mod") : parts.model,
    number: integer(textAt(ide, "nNF"), 999999999) ?? parts.number,
    series: integer(textAt(ide, "serie"), 999) ?? parts.series,
    issuer_document: listedParty(issuer).document, issuer_name: listedParty(issuer).name,
    recipient_document: listedParty(recipient).document, recipient_name: listedParty(recipient).name,
    issued_at: instant(textAt(ide, "dhEmi") ?? textAt(ide, "dEmi")),
    amount_cents: cents(textAt(info, "total/ICMSTot/vNF")),
    situation: protocolSituation(text(descendant(descendant(document, "protNFe"), "cStat"))),
    company_roles: roles,
  };
}

function nfeEvent(document: Document, schema: string): DfeDocumentMeta | null {
  const info = descendant(document, "infEvento") ?? (document.documentElement as Element);
  const key = textAt(info, "chNFe");
  const type = textAt(info, "tpEvento");
  if (!key || !ACCESS_KEY.test(key) || !type || !/^\d{6}$/.test(type)) return null;
  const answer = descendant(descendant(document, "retEvento"), "infEvento");
  const answerStatus = textAt(answer, "cStat");
  return {
    schema_name: schemaName(schema), kind: "event", access_key: key, ...keyParts(key),
    issuer_document: listedParty(info).document,
    issued_at: instant(textAt(info, "dhEvento") ?? textAt(info, "dhRecbto")),
    event_type: type,
    event_description: label(textAt(info, "xEvento") ?? text(descendant(info, "descEvento")) ?? textAt(answer, "xEvento")),
    cancels_document: NFE_CANCEL_EVENTS.has(type) && (!answerStatus || REGISTERED_EVENT.has(answerStatus)),
    company_roles: [],
  };
}

function parseNfe(document: Document, schema: string, companyCnpj: string): DfeDocumentMeta | null {
  // Vale o que o XML é (a raiz); o nome do schema só decide quando a raiz não é conhecida.
  const root = rootName(document);
  if (root === "resNFe") return nfeSummary(document, schema, companyCnpj);
  if (root === "nfeProc") return nfeFull(document, schema, companyCnpj);
  if (root === "resEvento" || root === "procEventoNFe") return nfeEvent(document, schema);
  const declared = schema.toLowerCase();
  if (declared.startsWith("procnfe")) return nfeFull(document, schema, companyCnpj);
  if (declared.startsWith("resevento") || declared.startsWith("proceventonfe")) return nfeEvent(document, schema);
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// CT-e: procCTe (57), procCTeOS (67), demais conhecimentos com infCte, e eventos (procEventoCTe)
// ---------------------------------------------------------------------------------------------------------------

function cteFull(document: Document, schema: string, companyCnpj: string): DfeDocumentMeta | null {
  const info = descendant(document, "infCte");
  if (!info) return null;
  const key = (info.getAttribute("Id") ?? "").replace(/^CTe/, "");
  if (!ACCESS_KEY.test(key)) return null;
  const ide = child(info, "ide");
  const issuer = child(info, "emit");
  const actors = { "0": child(info, "rem"), "1": child(info, "exped"), "2": child(info, "receb"), "3": child(info, "dest") };
  // Quem paga o frete: toma3 aponta um dos atores; toma4 (ou "toma" no CT-e OS e no simplificado) traz o próprio grupo.
  const pointer = child(ide, "toma3") ?? child(ide, "toma03");
  const explicit = child(ide, "toma4") ?? child(ide, "toma04") ?? child(info, "toma");
  const pointed = textAt(pointer, "toma") ?? textAt(explicit, "toma");
  const taker = explicit && personOf(explicit) ? explicit
    : pointed && pointed in actors ? actors[pointed as keyof typeof actors] : explicit;
  const parts = keyParts(key);
  const roles: DfeCompanyRole[] = [];
  if (personOf(issuer) === companyCnpj) roles.push("issuer");
  if (personOf(taker) === companyCnpj) roles.push("taker");
  if (personOf(actors["0"]) === companyCnpj) roles.push("sender");
  if (personOf(actors["3"]) === companyCnpj) roles.push("recipient");
  if (personOf(actors["1"]) === companyCnpj) roles.push("shipper");
  if (personOf(actors["2"]) === companyCnpj) roles.push("receiver");
  if (!roles.length) roles.push("other");
  return {
    schema_name: schemaName(schema), kind: "full", access_key: key,
    model: /^\d{2}$/.test(textAt(ide, "mod") ?? "") ? textAt(ide, "mod") : parts.model,
    number: integer(textAt(ide, "nCT"), 999999999) ?? parts.number,
    series: integer(textAt(ide, "serie"), 999) ?? parts.series,
    issuer_document: listedParty(issuer).document, issuer_name: listedParty(issuer).name,
    recipient_document: listedParty(actors["3"]).document, recipient_name: listedParty(actors["3"]).name,
    taker_document: listedParty(taker).document, taker_name: listedParty(taker).name,
    issued_at: instant(textAt(ide, "dhEmi")),
    amount_cents: cents(textAt(info, "vPrest/vTPrest") ?? textAt(info, "total/vTPrest")),
    situation: protocolSituation(text(descendant(descendant(document, "infProt"), "cStat"))),
    company_roles: roles,
  };
}

function cteEvent(document: Document, schema: string): DfeDocumentMeta | null {
  const info = descendant(document, "infEvento");
  const key = textAt(info, "chCTe");
  const type = textAt(info, "tpEvento");
  if (!key || !ACCESS_KEY.test(key) || !type || !/^\d{6}$/.test(type)) return null;
  const answers = descendants(document, "infEvento");
  const answer = answers.length > 1 ? answers[answers.length - 1] : null;
  const answerStatus = textAt(answer, "cStat");
  return {
    schema_name: schemaName(schema), kind: "event", access_key: key, ...keyParts(key),
    issuer_document: listedParty(info).document,
    issued_at: instant(textAt(info, "dhEvento")),
    event_type: type,
    event_description: label(text(descendant(info, "descEvento")) ?? textAt(answer, "xEvento")),
    cancels_document: type === "110111" && (!answerStatus || REGISTERED_EVENT.has(answerStatus)),
    company_roles: [],
  };
}

function parseCte(document: Document, schema: string, companyCnpj: string): DfeDocumentMeta | null {
  const root = rootName(document);
  if (/^procevento/i.test(schema) || root === "procEventoCTe" || descendant(document, "eventoCTe")) return cteEvent(document, schema);
  return cteFull(document, schema, companyCnpj);
}

/**
 * Lê um documento já descompactado. Nunca lança: XML inválido, schema desconhecido ou documento sem chave
 * devolvem "unreadable".
 */
export function parseDfeDocument(source: DfeSource, schema: string, xml: string, companyCnpj: string): DfeDocumentMeta {
  try {
    const document = parseXml(xml);
    const meta = source === "nfe" ? parseNfe(document, schema, companyCnpj) : parseCte(document, schema, companyCnpj);
    return meta ?? unreadable(schema);
  } catch {
    return unreadable(schema);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// docZip e cifra
// ---------------------------------------------------------------------------------------------------------------

type OpenedDocument = { compressed: Buffer; xml: Buffer; readable: boolean };
const OVERSIZED = Buffer.from("<ilegivel motivo=\"documento acima do limite de tamanho\"/>", "utf8");
const EMPTY = Buffer.from("<ilegivel motivo=\"documento vazio\"/>", "utf8");

/** Guarda bytes que não são um gzip válido dentro de um gzip nosso, para a leitura continuar única. */
function wrapUnreadable(raw: Buffer): OpenedDocument {
  let xml = raw.length === 0 ? EMPTY : raw.length > MAX_XML_BYTES ? OVERSIZED : raw;
  let compressed = gzipSync(xml);
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    xml = OVERSIZED;
    compressed = gzipSync(xml);
  }
  return { compressed, xml, readable: false };
}

export function openDocZip(base64: string): OpenedDocument {
  const encoded = (base64 ?? "").replace(/\s+/g, "");
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return wrapUnreadable(Buffer.from(base64 ?? "", "utf8"));
  const compressed = Buffer.from(encoded, "base64");
  if (compressed.length < 3 || compressed.length > MAX_COMPRESSED_BYTES || compressed[0] !== 0x1f || compressed[1] !== 0x8b) {
    return wrapUnreadable(compressed);
  }
  try {
    const xml = gunzipSync(compressed, { maxOutputLength: MAX_XML_BYTES });
    return xml.length === 0 ? wrapUnreadable(compressed) : { compressed, xml, readable: true };
  } catch {
    return wrapUnreadable(compressed);
  }
}

/** Uma linha pronta para gestao.ingest_fiscal_dfe_batch. */
export function prepareDfeEntry(source: DfeSource, zipped: DfeZippedDocument, companyCnpj: string, archiveKey: Buffer): DfeIngestEntry {
  if (source !== "nfe" && source !== "cte") throw new Error("DFE_SOURCE_INVALID");
  if (!/^\d{14}$/.test(companyCnpj)) throw new Error("DFE_COMPANY_INVALID");
  if (!Buffer.isBuffer(archiveKey) || archiveKey.length !== 32) throw new Error("DFE_KEY_INVALID");
  if (!/^\d{15}$/.test(zipped.nsu)) throw new Error("DFE_NSU_INVALID");
  const opened = openDocZip(zipped.base64);
  const meta = opened.readable ? parseDfeDocument(source, zipped.schema, opened.xml.toString("utf8"), companyCnpj) : unreadable(zipped.schema);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", archiveKey, iv);
  const ciphertext = Buffer.concat([cipher.update(opened.compressed), cipher.final()]);
  return {
    nsu: zipped.nsu,
    ...meta,
    payload_sha256: createHash("sha256").update(opened.xml).digest("hex"),
    payload_ciphertext: ciphertext.toString("base64"),
    payload_iv: iv.toString("base64"),
    payload_tag: cipher.getAuthTag().toString("base64"),
  };
}

/** Prepara um lote, sem repetir NSU. */
export function prepareDfeEntries(source: DfeSource, documents: readonly DfeZippedDocument[], companyCnpj: string, archiveKey: Buffer): DfeIngestEntry[] {
  const seen = new Set<string>();
  const entries: DfeIngestEntry[] = [];
  for (const document of documents) {
    if (seen.has(document.nsu)) continue;
    seen.add(document.nsu);
    entries.push(prepareDfeEntry(source, document, companyCnpj, archiveKey));
  }
  return entries;
}
