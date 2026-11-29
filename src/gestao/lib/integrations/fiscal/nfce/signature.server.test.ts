import { createHash, createVerify, generateKeyPairSync, X509Certificate } from "node:crypto";
import { DOMParser, type Element } from "@xmldom/xmldom";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ } from "../certificate.test-fixture";
import { buildCancelEvent } from "./cancel-event";
import { openNfceCertificate } from "./certificate.server";
import { buildQrCodeUrl } from "./qr";
import { buildSignedNfce, signCancelEvent } from "./service.server";
import { appendSupplement, signNfceXml, signatureDigestValue, verifyNfeSignature, verifyNfceSignature } from "./signature.server";
import { buildNfceXml } from "./xml";
import { NFE, URL_CHAVE, URL_QR, buildInput, syntheticEmitter, syntheticNfceCertificate, waterItem } from "./nfce.test-fixture";

const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const certificate = syntheticNfceCertificate();

const parse = (xml: string) => new DOMParser({ onError: () => { throw new Error("XML"); } }).parseFromString(xml, "text/xml");
const kids = (parent: Element) => Array.from(parent.childNodes).filter(node => node.nodeType === 1).map(node => node as Element);

/**
 * Canonicalização (C14N 1.0 inclusivo) feita à mão, sem xml-crypto: o elemento ganha o namespace herdado da raiz,
 * os atributos ficam em ordem alfabética (Id antes de versao), aspas e apóstrofos de texto voltam ao literal e
 * tag vazia vira par abre/fecha. Serve para recalcular o digest de forma independente.
 */
function canonicalInfNFe(signedXml: string): string {
  const fragment = signedXml.slice(signedXml.indexOf("<infNFe "), signedXml.indexOf("</infNFe>") + "</infNFe>".length);
  const id = /^<infNFe versao="4\.00" Id="(NFe\d{44})">/.exec(fragment)![1];
  return fragment.replace(/^<infNFe [^>]*>/, `<infNFe xmlns="${NFE}" Id="${id}" versao="4.00">`).replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function canonicalSignedInfo(signedXml: string): string {
  const fragment = signedXml.slice(signedXml.indexOf("<SignedInfo>"), signedXml.indexOf("</SignedInfo>") + "</SignedInfo>".length);
  return fragment.replace("<SignedInfo>", `<SignedInfo xmlns="${DSIG}">`).replace(/<(\w+)( [^<>]*?)\/>/g, "<$1$2></$1>");
}
const between = (xml: string, name: string) => new RegExp(`<${name}>([^<]+)</${name}>`).exec(xml)![1];

/** PFX com raiz, intermediária e folha (CNPJ no titular), gravadas fora de ordem como os arquivos reais costumam vir. */
function chainedCertificate(cnpj: string) {
  const make = (commonName: string, issuer: { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey } | null, ca: boolean) => {
    const pem = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
    const cert = forge.pki.createCertificate();
    const key = forge.pki.privateKeyFromPem(pem.privateKey);
    cert.publicKey = forge.pki.publicKeyFromPem(pem.publicKey);
    cert.serialNumber = String(Math.floor(Math.random() * 1e9) + 1);
    cert.validity.notBefore = new Date(Date.now() - 86_400_000);
    cert.validity.notAfter = new Date(Date.now() + 86_400_000);
    cert.setSubject([{ name: "commonName", value: commonName }]);
    cert.setIssuer(issuer ? issuer.cert.subject.attributes : [{ name: "commonName", value: commonName }]);
    cert.setExtensions([{ name: "basicConstraints", cA: ca }]);
    cert.sign(issuer ? issuer.key : key, forge.md.sha256.create());
    return { cert, key };
  };
  const root = make("AC RAIZ SINTETICA", null, true);
  const intermediate = make("AC INTERMEDIARIA SINTETICA", root, true);
  const leaf = make(`EMPRESA SINTETICA:${cnpj}`, intermediate, false);
  const passphrase = "senha-sintetica";
  const der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(leaf.key, [root.cert, leaf.cert, intermediate.cert], passphrase, { algorithm: "3des" })).getBytes();
  const derOf = (cert: forge.pki.Certificate) => Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), "binary").toString("base64");
  return { certificate: { pfx: Buffer.from(der, "binary"), passphrase, cnpj }, leaf: derOf(leaf.cert), intermediate: derOf(intermediate.cert), root: derOf(root.cert) };
}

describe("assinatura da NFC-e", () => {
  const { xml, accessKey } = buildNfceXml(buildInput({ emitter: { ...syntheticEmitter, xFant: "Bar & Petiscos \"Mar\" d'Água" } }));
  const signed = signNfceXml(xml, certificate);
  const opened = openNfceCertificate(certificate);

  it("põe <Signature> como último filho de <NFe>, com os algoritmos e a referência exigidos", () => {
    expect(signed.startsWith(xml.slice(0, -"</NFe>".length))).toBe(true);
    expect(signed.endsWith("</Signature></NFe>")).toBe(true);
    expect(signed).not.toMatch(/[\r\n\t]|>\s+</);
    const root = parse(signed).documentElement!;
    expect(kids(root).map(node => node.localName)).toEqual(["infNFe", "Signature"]);
    const signature = kids(root)[1];
    expect(signature.namespaceURI).toBe(DSIG);
    expect(signature.prefix ?? null).toBeNull();
    expect(kids(signature).map(node => node.localName)).toEqual(["SignedInfo", "SignatureValue", "KeyInfo"]);
    const signedInfo = kids(signature)[0];
    expect(kids(signedInfo).map(node => node.localName)).toEqual(["CanonicalizationMethod", "SignatureMethod", "Reference"]);
    expect(kids(signedInfo)[0].getAttribute("Algorithm")).toBe(C14N);
    expect(kids(signedInfo)[1].getAttribute("Algorithm")).toBe("http://www.w3.org/2000/09/xmldsig#rsa-sha1");
    const reference = kids(signedInfo)[2];
    expect(reference.getAttribute("URI")).toBe(`#NFe${accessKey}`);
    expect(kids(reference).map(node => node.localName)).toEqual(["Transforms", "DigestMethod", "DigestValue"]);
    expect(kids(kids(reference)[0]).map(node => node.getAttribute("Algorithm"))).toEqual(["http://www.w3.org/2000/09/xmldsig#enveloped-signature", C14N]);
    expect(kids(reference)[1].getAttribute("Algorithm")).toBe("http://www.w3.org/2000/09/xmldsig#sha1");
  });

  it("publica no KeyInfo só o certificado folha, sem KeyValue, nome do titular ou cadeia", () => {
    const keyInfo = kids(kids(parse(signed).documentElement!)[1])[2];
    expect(kids(keyInfo).map(node => node.localName)).toEqual(["X509Data"]);
    expect(kids(kids(keyInfo)[0]).map(node => node.localName)).toEqual(["X509Certificate"]);
    expect(between(signed, "X509Certificate")).toBe(opened.certBase64);
    expect(signed).not.toContain("KeyValue");
    expect(signed).not.toContain("X509SubjectName");

    const chained = chainedCertificate(SYNTHETIC_CNPJ);
    const withChain = signNfceXml(xml, chained.certificate);
    expect(withChain.match(/<X509Certificate>/g)).toHaveLength(1);
    expect(between(withChain, "X509Certificate")).toBe(chained.leaf);
    expect(withChain).not.toContain(chained.intermediate);
    expect(withChain).not.toContain(chained.root);
    expect(verifyNfceSignature(withChain)).toBe(true);
    // Para o TLS: folha, depois só a intermediária (em ordem), sem a raiz autoassinada.
    const pem = openNfceCertificate(chained.certificate);
    expect(pem.certBase64).toBe(chained.leaf);
    expect(pem.chainPem.map(item => new X509Certificate(item).raw.toString("base64"))).toEqual([chained.intermediate]);
  });

  it("é verificável pelo xml-crypto com o certificado da empresa", () => {
    const document = parse(signed);
    const signatureNode = document.getElementsByTagNameNS(DSIG, "Signature")[0];
    const verifier = new SignedXml({ publicCert: opened.certPem });
    verifier.loadSignature(signatureNode as unknown as Node);
    expect(verifier.checkSignature(signed)).toBe(true);
    expect(verifier.getSignedReferences()).toHaveLength(1);
    expect(verifyNfceSignature(signed, opened.certPem)).toBe(true);
    expect(verifyNfceSignature(signed)).toBe(true);
    // Assinada por outro certificado: não confere com o da empresa.
    const other = signNfceXml(xml, syntheticNfceCertificate());
    expect(verifyNfceSignature(other)).toBe(true);
    expect(verifyNfceSignature(other, opened.certPem)).toBe(false);
  });

  it("tem o digest SHA-1 do infNFe canônico e a assinatura RSA-SHA1 do SignedInfo, recalculados sem xml-crypto", () => {
    const digest = createHash("sha1").update(canonicalInfNFe(signed), "utf8").digest("base64");
    expect(between(signed, "DigestValue")).toBe(digest);
    expect(signatureDigestValue(signed)).toBe(digest);
    expect(Buffer.from(digest, "base64")).toHaveLength(20);
    const publicKey = new X509Certificate(Buffer.from(between(signed, "X509Certificate"), "base64")).publicKey;
    const value = between(signed, "SignatureValue");
    expect(createVerify("RSA-SHA1").update(canonicalSignedInfo(signed), "utf8").verify(publicKey, value, "base64")).toBe(true);
    expect(Buffer.from(value, "base64")).toHaveLength(256);
    // A mesma conta falha se um único valor do infNFe muda.
    const changed = signed.replace("<vNF>161.70</vNF>", "<vNF>161.71</vNF>");
    expect(createHash("sha1").update(canonicalInfNFe(changed), "utf8").digest("base64")).not.toBe(digest);
  });

  it("deixa de valer quando o conteúdo assinado, a referência ou a própria assinatura mudam", () => {
    expect(signed).toContain("<vNF>161.70</vNF>");
    for (const tampered of [
      signed.replace("<vNF>161.70</vNF>", "<vNF>161.71</vNF>"),
      signed.replace("<qCom>2.0000</qCom>", "<qCom>3.0000</qCom>"),
      signed.replace(`URI="#NFe${accessKey}"`, `URI="#NFe${accessKey.slice(0, 43)}0"`),
      signed.replace(/<DigestValue>./, match => `<DigestValue>${match.endsWith("A") ? "B" : "A"}`),
      signed.replace(/<SignatureValue>./, match => `<SignatureValue>${match.endsWith("A") ? "B" : "A"}`),
      signed.replace("rsa-sha1", "rsa-sha256"),
      signed.replace("</infNFe>", "</infNFe><infNFe/>"),
      signed.replace("</Signature></NFe>", "</Signature><extra/></NFe>"),
      signed.replace("</NFe>", `${signed.slice(signed.indexOf("<Signature"), signed.indexOf("</NFe>"))}</NFe>`),
      `<!DOCTYPE x>${signed}`,
      xml,
      "",
    ]) {
      expect(verifyNfceSignature(tampered, opened.certPem)).toBe(false);
    }
  });

  it("aceita infNFeSupl entre infNFe e Signature sem invalidar a assinatura", () => {
    const qrCode = buildQrCodeUrl({ accessKey, environment: "homologation", qr: { version: "3", urlQr: URL_QR } });
    const complete = appendSupplement(signed, { qrCode, urlChave: URL_CHAVE });
    const root = parse(complete).documentElement!;
    expect(kids(root).map(node => node.localName)).toEqual(["infNFe", "infNFeSupl", "Signature"]);
    expect(kids(kids(root)[1]).map(node => [node.localName, node.textContent])).toEqual([["qrCode", `${URL_QR}?p=${accessKey}|3|2`], ["urlChave", URL_CHAVE]]);
    expect(complete).toContain(`</infNFe><infNFeSupl><qrCode>${URL_QR}?p=${accessKey}|3|2</qrCode><urlChave>${URL_CHAVE}</urlChave></infNFeSupl><Signature xmlns="${DSIG}">`);
    expect(complete).not.toContain("CDATA");
    expect(verifyNfceSignature(complete, opened.certPem)).toBe(true);
    expect(signatureDigestValue(complete)).toBe(signatureDigestValue(signed));
    // Trocar só a urlChave (o que resolveu a rejeição 878) mantém a assinatura.
    expect(verifyNfceSignature(complete.replace(URL_CHAVE, "www.sefaz.rn.gov.br/nfce/consulta"), opened.certPem)).toBe(true);

    expect(() => appendSupplement(complete, { qrCode, urlChave: URL_CHAVE })).toThrow("NFCE_XML_INVALID");
    expect(() => appendSupplement(xml, { qrCode, urlChave: URL_CHAVE })).toThrow("NFCE_XML_INVALID");
    expect(() => appendSupplement(signed, { qrCode: `${URL_QR}?p=${accessKey.slice(0, 43)}0|3|2`, urlChave: URL_CHAVE })).toThrow("NFCE_QR_CODE_INVALID");
    expect(() => appendSupplement(signed, { qrCode: `${qrCode}&x=<1>`, urlChave: URL_CHAVE })).toThrow("NFCE_QR_CODE_INVALID");
    expect(() => appendSupplement(signed, { qrCode: "", urlChave: URL_CHAVE })).toThrow("NFCE_QR_CODE_INVALID");
    expect(() => appendSupplement(signed, { qrCode, urlChave: "<x>" })).toThrow("NFCE_URL_CHAVE_INVALID");
  });

  it("monta, assina e completa de uma vez, com QR v2 ou v3", () => {
    const v3 = buildSignedNfce(buildInput(), certificate);
    expect(v3.qrCodeUrl).toBe(`${URL_QR}?p=${v3.accessKey}|3|2`);
    expect(v3.signedXml).toContain(`<qrCode>${v3.qrCodeUrl}</qrCode>`);
    expect(verifyNfceSignature(v3.signedXml, opened.certPem)).toBe(true);
    const v2 = buildSignedNfce(buildInput({ environment: "production", qr: { version: "2", urlQr: URL_QR, cscId: "000002", csc: "12345678-1234-1234-1234-123456789abc" } }), certificate);
    expect(v2.qrCodeUrl).toMatch(new RegExp(`^${URL_QR.replace(/[.]/g, "\\.")}\\?p=${v2.accessKey}\\|2\\|1\\|2\\|[0-9A-F]{40}$`));
    expect(v2.signedXml).not.toContain("12345678-1234-1234-1234-123456789abc");
    expect(verifyNfceSignature(v2.signedXml, opened.certPem)).toBe(true);
    expect(() => buildSignedNfce(buildInput({ emitter: { ...syntheticEmitter, cnpj: OTHER_SYNTHETIC_CNPJ } }), certificate)).toThrow("NFCE_EMITTER_MISMATCH");
  });

  it("recusa documento que não é a NFe montada pelo núcleo ou que já está assinado", () => {
    expect(() => signNfceXml(signed, certificate)).toThrow("NFCE_XML_INVALID");
    expect(() => signNfceXml(`<?xml version="1.0"?>${xml}`, certificate)).toThrow("NFCE_XML_INVALID");
    expect(() => signNfceXml(xml.replace("<ide>", "\n<ide>"), certificate)).toThrow("NFCE_XML_INVALID");
    expect(() => signNfceXml(xml.replace("</infNFe>", "</infNFe><infNFe/>"), certificate)).toThrow("NFCE_XML_INVALID");
    expect(() => signNfceXml("<NFe/>", certificate)).toThrow("NFCE_XML_INVALID");
  });

  it("só usa certificado que abre, está na validade e é da empresa, e não mexe no arquivo recebido", () => {
    const before = Buffer.from(certificate.pfx);
    signNfceXml(xml, certificate);
    expect(certificate.pfx.equals(before)).toBe(true);
    expect(opened.keyPem).toContain("PRIVATE KEY");
    expect(opened.chainPem).toEqual([]);
    expect(() => signNfceXml(xml, { ...certificate, passphrase: "errada" })).toThrow("NFCE_CERTIFICATE_INVALID");
    expect(() => signNfceXml(xml, { ...certificate, cnpj: OTHER_SYNTHETIC_CNPJ })).toThrow("NFCE_CERTIFICATE_INVALID");
    expect(() => signNfceXml(xml, { ...certificate, cnpj: "123" })).toThrow("NFCE_CERTIFICATE_INVALID");
    expect(() => signNfceXml(xml, { ...certificate, pfx: Buffer.alloc(2000, 1) })).toThrow("NFCE_CERTIFICATE_INVALID");
    expect(() => signNfceXml(xml, { ...certificate, pfx: Buffer.alloc(10) })).toThrow("NFCE_CERTIFICATE_INVALID");
    expect(() => openNfceCertificate(certificate, new Date(Date.now() + 3 * 86_400_000))).toThrow("NFCE_CERTIFICATE_EXPIRED");
    expect(() => openNfceCertificate(certificate, new Date(Date.now() - 3 * 86_400_000))).toThrow("NFCE_CERTIFICATE_EXPIRED");
  });
});

describe("assinatura do evento de cancelamento", () => {
  it("assina infEvento com as mesmas regras e a assinatura é verificável", () => {
    const { accessKey } = buildNfceXml(buildInput({ items: [waterItem], payments: [{ tPag: "01", amountCents: 1000 }] }));
    const event = buildCancelEvent({ environment: "homologation", cnpj: SYNTHETIC_CNPJ, accessKey, protocol: "324260000000123", reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") });
    const signedEvent = signCancelEvent(event.xml, certificate);
    const root = parse(signedEvent).documentElement!;
    expect(kids(root).map(node => node.localName)).toEqual(["infEvento", "Signature"]);
    expect(signedEvent).toContain(`<Reference URI="#${event.eventId}">`);
    expect(verifyNfeSignature(signedEvent, "evento", "infEvento", openNfceCertificate(certificate).certPem)).toBe(true);
    expect(verifyNfeSignature(signedEvent.replace("conta errada", "conta certa "), "evento", "infEvento")).toBe(false);
    expect(verifyNfeSignature(signedEvent, "NFe", "infNFe")).toBe(false);
  });
});
