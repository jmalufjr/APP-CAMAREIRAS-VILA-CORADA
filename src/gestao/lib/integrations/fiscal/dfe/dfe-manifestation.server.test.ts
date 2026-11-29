import { X509Certificate } from "node:crypto";
import { SignedXml } from "xml-crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ, syntheticCertificate } from "../certificate.test-fixture";
import { loadDfeCredential } from "./dfe-certificate.server";
import {
  acknowledgementEventId, acknowledgementLot, eventTimestamp, parseAcknowledgementResponse, unsignedAcknowledgementEvent,
} from "./dfe-manifestation.server";
import { descendant, descendants, parseXml, text } from "./dfe-xml";
import { accessKey } from "./dfe.test-fixture";

const NOW = new Date("2026-11-29T15:04:05Z");
const KEY_A = accessKey("55", 11);
const KEY_B = accessKey("55", 12);
const certificate = syntheticCertificate(SYNTHETIC_CNPJ);
const credential = loadDfeCredential(Buffer.from(certificate.base64, "base64"), certificate.passphrase, SYNTHETIC_CNPJ);

describe("certificado da coleta", () => {
  it("abre o PFX e devolve PEM do certificado, da cadeia e da chave", () => {
    expect(credential.certificatePem).toContain("BEGIN CERTIFICATE");
    expect(credential.chainPem.startsWith(credential.certificatePem.trimEnd())).toBe(true);
    expect(credential.keyPem).toContain("PRIVATE KEY");
    expect(new X509Certificate(credential.certificatePem).subject).toContain(SYNTHETIC_CNPJ);
  });

  it("falha fechado com senha errada, CNPJ de outra empresa, certificado vencido ou arquivo ausente", () => {
    const pfx = Buffer.from(certificate.base64, "base64");
    expect(() => loadDfeCredential(pfx, "senha-errada", SYNTHETIC_CNPJ)).toThrow("FISCAL_CERTIFICATE_UNREADABLE");
    expect(() => loadDfeCredential(pfx, certificate.passphrase, OTHER_SYNTHETIC_CNPJ)).toThrow("FISCAL_CERTIFICATE_HOLDER_MISMATCH");
    expect(() => loadDfeCredential(pfx, certificate.passphrase, "123")).toThrow("FISCAL_CERTIFICATE_COMPANY_INVALID");
    expect(() => loadDfeCredential(pfx, certificate.passphrase, SYNTHETIC_CNPJ, new Date(Date.now() + 3 * 86_400_000))).toThrow("FISCAL_CERTIFICATE_EXPIRED");
    expect(() => loadDfeCredential(Buffer.alloc(0), certificate.passphrase, SYNTHETIC_CNPJ)).toThrow("FISCAL_CERTIFICATE_UNCONFIGURED");
  });
});

describe("ciência da operação (210210)", () => {
  it("monta o evento no leiaute 1.00, órgão 91, produção e hora de Brasília", () => {
    expect(eventTimestamp(NOW)).toBe("2026-11-29T12:04:05-03:00");
    expect(acknowledgementEventId(KEY_A)).toBe(`ID210210${KEY_A}01`);
    expect(unsignedAcknowledgementEvent(SYNTHETIC_CNPJ, KEY_A, NOW)).toBe(
      `<evento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><infEvento Id="ID210210${KEY_A}01"><cOrgao>91</cOrgao><tpAmb>1</tpAmb>`
      + `<CNPJ>${SYNTHETIC_CNPJ}</CNPJ><chNFe>${KEY_A}</chNFe><dhEvento>2026-11-29T12:04:05-03:00</dhEvento><tpEvento>210210</tpEvento>`
      + "<nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao=\"1.00\"><descEvento>Ciencia da Operacao</descEvento></detEvento></infEvento></evento>");
    expect(() => acknowledgementEventId("123")).toThrow("DFE_ACCESS_KEY_INVALID");
    expect(() => unsignedAcknowledgementEvent("1", KEY_A, NOW)).toThrow("DFE_COMPANY_INVALID");
  });

  it("assina cada evento (RSA-SHA1, referência ao Id de infEvento) com o certificado da empresa", () => {
    const lot = acknowledgementLot(SYNTHETIC_CNPJ, [KEY_A, KEY_B, KEY_A], credential, NOW);
    expect(lot.startsWith(`<envEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>${NOW.getTime()}</idLote><evento `)).toBe(true);
    const document = parseXml(lot);
    const events = descendants(document, "evento");
    expect(events).toHaveLength(2);
    for (const [index, key] of [KEY_A, KEY_B].entries()) {
      const event = events[index];
      expect(descendant(event, "Reference")?.getAttribute("URI")).toBe(`#ID210210${key}01`);
      expect(descendant(event, "SignatureMethod")?.getAttribute("Algorithm")).toBe("http://www.w3.org/2000/09/xmldsig#rsa-sha1");
      expect(descendant(event, "DigestMethod")?.getAttribute("Algorithm")).toBe("http://www.w3.org/2000/09/xmldsig#sha1");
      expect(text(descendant(event, "X509Certificate"))).toBe(credential.certificatePem.replace(/-----[A-Z ]+-----|\s/g, ""));
      // A assinatura fica depois de infEvento, como filha de evento.
      expect(event.lastChild?.nodeName).toBe("Signature");
      const verifier = new SignedXml({ publicCert: credential.certificatePem });
      verifier.loadSignature(descendant(event, "Signature")!.toString());
      expect(verifier.checkSignature(event.toString())).toBe(true);
    }
  });

  it("recusa lote vazio ou com mais de 20 notas", () => {
    expect(() => acknowledgementLot(SYNTHETIC_CNPJ, [], credential, NOW)).toThrow("DFE_LOT_SIZE_INVALID");
    const many = Array.from({ length: 21 }, (_, index) => accessKey("55", 100 + index));
    expect(() => acknowledgementLot(SYNTHETIC_CNPJ, many, credential, NOW)).toThrow("DFE_LOT_SIZE_INVALID");
  });

  it("lê a resposta do lote: só eventos de ciência das chaves pedidas", () => {
    const answer = (key: string, status: string, type = "210210") => `<retEvento versao="1.00"><infEvento><tpAmb>1</tpAmb><cOrgao>91</cOrgao><cStat>${status}</cStat>`
      + `<xMotivo>texto</xMotivo><chNFe>${key}</chNFe><tpEvento>${type}</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-11-29T12:04:09-03:00</dhRegEvento>`
      + "<nProt>891260000000001</nProt></infEvento></retEvento>";
    const soap = `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeRecepcaoEventoNFResult>`
      + `<retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote><tpAmb>1</tpAmb><cOrgao>91</cOrgao><cStat>128</cStat><xMotivo>Lote processado</xMotivo>`
      + answer(KEY_A, "135") + answer(KEY_B, "596") + answer(accessKey("55", 99), "135") + answer(KEY_A, "135", "210200")
      + "</retEnvEvento></nfeRecepcaoEventoNFResult></soap:Body></soap:Envelope>";
    expect(parseAcknowledgementResponse(soap, [KEY_A, KEY_B])).toEqual({ lotStatusCode: "128", events: [
      { accessKey: KEY_A, statusCode: "135", protocol: "891260000000001", registeredAt: "2026-11-29T12:04:09-03:00" },
      { accessKey: KEY_B, statusCode: "596", protocol: "891260000000001", registeredAt: "2026-11-29T12:04:09-03:00" },
    ] });
    expect(() => parseAcknowledgementResponse("<x/>", [KEY_A])).toThrow("DFE_RESPONSE_INVALID");
  });
});
