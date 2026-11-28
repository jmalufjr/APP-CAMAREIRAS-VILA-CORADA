import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { decryptAdnOriginal, prepareAdnEntry } from "./adn-payload.server";
import type { AdnDfe } from "./adn-readonly.server";

const company = "12345678000190";
const note = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe><emit><CNPJ>${company}</CNPJ></emit><DPS><infDPS><toma><CNPJ>00000000000191</CNPJ></toma></infDPS></DPS></infNFSe></NFSe>`;

function document(xml: string, documentType: AdnDfe["documentType"] = "NFSE"): AdnDfe {
  return { nsu: "1", accessKey: "synthetic-access-key", documentType,
    eventType: documentType === "EVENTO" ? "CANCELAMENTO" : null,
    xmlBase64: gzipSync(Buffer.from(xml)).toString("base64"), generatedAt: "2026-09-27T12:00:00Z" };
}

describe("encrypted ADN archive payload", () => {
  it("validates the company role, encrypts the original and verifies recovery", () => {
    const key = randomBytes(32);
    const entry = prepareAdnEntry(document(note), company, key);
    expect(entry.company_roles).toEqual(["issuer"]);
    expect(entry.payload_ciphertext).not.toContain("NFSe");
    expect(decryptAdnOriginal(entry, key).toString("utf8")).toBe(note);
    expect(() => decryptAdnOriginal(entry, randomBytes(32))).toThrow("ADN_PAYLOAD_DECRYPTION_FAILED");
  });

  it("classifies recipient without inventing an issuer role", () => {
    const entry = prepareAdnEntry(document(note.replace(`<CNPJ>${company}</CNPJ></emit>`, "<CNPJ>00000000000191</CNPJ></emit>")
      .replace("<toma><CNPJ>00000000000191</CNPJ>", `<toma><CNPJ>${company}</CNPJ>`)), company, randomBytes(32));
    expect(entry.company_roles).toEqual(["recipient"]);
  });

  it("rejects documents outside the company and DTDs", () => {
    expect(() => prepareAdnEntry(document(note), "99999999000199", randomBytes(32)))
      .toThrow("ADN_PAYLOAD_COMPANY_NOT_IN_DOCUMENT");
    expect(() => prepareAdnEntry(document('<!DOCTYPE NFSe [<!ENTITY x "y">]><NFSe/>'), company, randomBytes(32)))
      .toThrow("ADN_PAYLOAD_XML_INVALID");
  });

  it("retains cancellation events as encrypted originals without assigning an unverified role", () => {
    const entry = prepareAdnEntry(document("<evento><tipo>CANCELAMENTO</tipo></evento>", "EVENTO"), company, randomBytes(32));
    expect(entry.document_type).toBe("EVENTO");
    expect(entry.event_type).toBe("CANCELAMENTO");
    expect(entry.company_roles).toEqual([]);
  });

  it("fails closed for invalid gzip, oversized expansion and key", () => {
    const good = document(note);
    expect(() => prepareAdnEntry({ ...good, xmlBase64: "%%%" }, company, randomBytes(32)))
      .toThrow("ADN_PAYLOAD_BASE64_INVALID");
    expect(() => prepareAdnEntry({ ...good, xmlBase64: Buffer.from(note).toString("base64") }, company, randomBytes(32)))
      .toThrow("ADN_PAYLOAD_GZIP_INVALID");
    expect(() => prepareAdnEntry(good, company, Buffer.alloc(8))).toThrow("ADN_PAYLOAD_KEY_INVALID");
    expect(() => prepareAdnEntry(document(`<NFSe>${"x".repeat(8 * 1024 * 1024)}</NFSe>`), company, randomBytes(32)))
      .toThrow("ADN_PAYLOAD_DECOMPRESSION_FAILED");
  });
});
