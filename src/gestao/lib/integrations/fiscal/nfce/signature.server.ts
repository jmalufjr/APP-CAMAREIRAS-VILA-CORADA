import "server-only";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { SignedXml } from "xml-crypto";
import type { AppendSupplement, NfceCertificate, SignNfceXml } from "./types";
import { openNfceCertificate, type NfcePemCertificate } from "./certificate.server";
import { DSIG_NS, NFE_NS, escapeXml } from "./text";
import { assertUrlChave } from "./xml";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const RSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
const SHA1 = "http://www.w3.org/2000/09/xmldsig#sha1";
const MAX_XML = 2_000_000;

function parse(xml: string): Element {
  if (typeof xml !== "string" || !xml || xml.length > MAX_XML || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("NFCE_XML_INVALID");
  const document = new DOMParser({ onError: () => { throw new Error("NFCE_XML_INVALID"); } }).parseFromString(xml, "text/xml");
  if (!document.documentElement) throw new Error("NFCE_XML_INVALID");
  return document.documentElement;
}
const children = (parent: Element, namespace: string, name: string): Element[] =>
  Array.from(parent.childNodes).filter(node => node.nodeType === 1).map(node => node as Element).filter(node => node.namespaceURI === namespace && node.localName === name);

/**
 * Confere a assinatura de um documento da NF-e (NFe -> infNFe, evento -> infEvento): uma única <Signature> como último
 * filho da raiz, uma única referência para o Id do elemento assinado, rsa-sha1/sha1, C14N 1.0 e enveloped.
 * Com `certPem`, a assinatura tem de ser daquele certificado; sem, usa o certificado do próprio KeyInfo (só integridade).
 */
export function verifyNfeSignature(signedXml: string, rootName: "NFe" | "evento", targetName: "infNFe" | "infEvento", certPem?: string): boolean {
  try {
    const root = parse(signedXml);
    if (root.namespaceURI !== NFE_NS || root.localName !== rootName) return false;
    const targets = children(root, NFE_NS, targetName);
    const signatures = children(root, DSIG_NS, "Signature");
    const last = Array.from(root.childNodes).filter(node => node.nodeType === 1).pop();
    const id = targets[0]?.getAttribute("Id") ?? "";
    if (targets.length !== 1 || signatures.length !== 1 || last !== signatures[0] || !id) return false;
    const signature = signatures[0];
    const signedInfo = children(signature, DSIG_NS, "SignedInfo")[0];
    const references = signedInfo ? children(signedInfo, DSIG_NS, "Reference") : [];
    if (references.length !== 1 || references[0].getAttribute("URI") !== `#${id}`) return false;
    const algorithm = (name: string, parent: Element) => children(parent, DSIG_NS, name)[0]?.getAttribute("Algorithm");
    const transforms = children(references[0], DSIG_NS, "Transforms")[0];
    const transformList = transforms ? children(transforms, DSIG_NS, "Transform").map(node => node.getAttribute("Algorithm")) : [];
    if (algorithm("CanonicalizationMethod", signedInfo) !== C14N || algorithm("SignatureMethod", signedInfo) !== RSA_SHA1
      || algorithm("DigestMethod", references[0]) !== SHA1 || transformList.length !== 2 || transformList[0] !== ENVELOPED || transformList[1] !== C14N) return false;
    const publicCert = certPem ?? SignedXml.getCertFromKeyInfo(children(signature, DSIG_NS, "KeyInfo")[0] as unknown as Node) ?? undefined;
    if (!publicCert) return false;
    const verifier = new SignedXml({ publicCert });
    verifier.loadSignature(signature as unknown as Node);
    return verifier.checkSignature(signedXml) === true;
  } catch {
    return false;
  }
}

/** Assinatura da NFC-e confere? Ver verifyNfeSignature. */
export function verifyNfceSignature(signedXml: string, certPem?: string): boolean {
  return verifyNfeSignature(signedXml, "NFe", "infNFe", certPem);
}

/** DigestValue (SHA-1 em base64 do infNFe/infEvento canônico) de um documento assinado. */
export function signatureDigestValue(signedXml: string): string {
  const matches = signedXml.match(/<DigestValue>([A-Za-z0-9+/=]+)<\/DigestValue>/g) ?? [];
  if (matches.length !== 1) throw new Error("NFCE_SIGNATURE_INVALID");
  return matches[0].slice("<DigestValue>".length, -"</DigestValue>".length);
}

/**
 * Assina `targetName` (filho direto da raiz) e põe <Signature> como último filho da raiz.
 * O texto original é preservado byte a byte: a assinatura é calculada por xml-crypto e inserida por texto.
 */
export function signNfeDocument(xml: string, rootName: "NFe" | "evento", targetName: "infNFe" | "infEvento", pem: NfcePemCertificate): string {
  const closing = `</${rootName}>`;
  if (typeof xml !== "string" || !xml.startsWith(`<${rootName} xmlns="${NFE_NS}"`) || !xml.endsWith(closing) || xml.includes("<Signature") || /[\r\n\t]/.test(xml)) throw new Error("NFCE_XML_INVALID");
  const root = parse(xml);
  if (children(root, NFE_NS, targetName).length !== 1) throw new Error("NFCE_XML_INVALID");
  let signature: string;
  try {
    const signer = new SignedXml({ privateKey: pem.keyPem, publicCert: pem.certPem, canonicalizationAlgorithm: C14N, signatureAlgorithm: RSA_SHA1 });
    signer.addReference({ xpath: `/*[local-name()='${rootName}']/*[local-name()='${targetName}']`, transforms: [ENVELOPED, C14N], digestAlgorithm: SHA1 });
    signer.computeSignature(xml, { location: { reference: `/*[local-name()='${rootName}']`, action: "append" } });
    signature = signer.getSignatureXml().replace(/[\r\n\t]/g, "");
  } catch {
    throw new Error("NFCE_SIGNING_FAILED");
  }
  // KeyInfo só com o certificado folha, uma referência e nada de espaço entre tags (a SEFAZ rejeita).
  if (!signature.startsWith(`<Signature xmlns="${DSIG_NS}">`) || !signature.endsWith("</Signature>") || />\s+</.test(signature)
    || (signature.match(/<X509Certificate>/g) ?? []).length !== 1 || (signature.match(/<Reference /g) ?? []).length !== 1) throw new Error("NFCE_SIGNING_FAILED");
  const signed = `${xml.slice(0, -closing.length)}${signature}${closing}`;
  // A própria assinatura é conferida antes de sair daqui, como o script que autorizou em homologação fazia.
  if (!verifyNfeSignature(signed, rootName, targetName, pem.certPem)) throw new Error("NFCE_SIGNATURE_INVALID");
  return signed;
}

/** Assina infNFe: rsa-sha1, digest sha1, C14N 1.0 inclusivo, enveloped, Reference #NFe{chave}, KeyInfo só com o certificado folha. */
export const signNfceXml: SignNfceXml = (xml, certificate: NfceCertificate) => signNfeDocument(xml, "NFe", "infNFe", openNfceCertificate(certificate));

/**
 * Insere <infNFeSupl> entre </infNFe> e <Signature>. infNFeSupl fica fora do trecho assinado, então a assinatura continua valendo.
 * qrCode vai como texto puro (sem CDATA), igual ao XML autorizado em homologação.
 */
export const appendSupplement: AppendSupplement = (signedXml, supplement) => {
  const marker = "</infNFe><Signature ";
  if (typeof signedXml !== "string" || signedXml.split(marker).length !== 2 || signedXml.includes("<infNFeSupl") || !signedXml.endsWith("</Signature></NFe>")) throw new Error("NFCE_XML_INVALID");
  const qrCode = supplement?.qrCode ?? "";
  if (!/^https?:\/\/\S+\?p=\d{44}\|[23]\|[12](\|[0-9A-Fa-f|.]+)?$/.test(qrCode) || qrCode.length < 60 || qrCode.length > 600 || /[<>&"']/.test(qrCode)) throw new Error("NFCE_QR_CODE_INVALID");
  const key = /Id="NFe(\d{44})"/.exec(signedXml)?.[1];
  if (!key || !qrCode.includes(`?p=${key}|`)) throw new Error("NFCE_QR_CODE_INVALID");
  const urlChave = assertUrlChave(supplement.urlChave);
  return signedXml.replace(marker, `</infNFe><infNFeSupl><qrCode>${escapeXml(qrCode)}</qrCode><urlChave>${escapeXml(urlChave)}</urlChave></infNFeSupl><Signature `);
};
