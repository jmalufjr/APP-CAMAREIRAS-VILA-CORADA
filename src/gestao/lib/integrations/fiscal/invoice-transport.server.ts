import "server-only";
import { request } from "node:https";
import { gzipSync, gunzipSync } from "node:zlib";
import { createPrivateKey, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { DOMParser } from "@xmldom/xmldom";
import type { Recipient } from "./invoice";
import { fiscalCompanyCnpj } from "./fiscal-company.server";

const NS = "http://www.sped.fazenda.gov.br/nfse";
const escape = (value: string) => value.replace(/[<>&"']/g, c => ({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"})[c]!);
export type DpsInput = { dpsNumber: number; competence: string; description: string; amountCents: number; recipient: Recipient };
export function dpsId(number: number) {
  if (!Number.isSafeInteger(number) || number < 1 || number > 999999999999999) throw new Error("DPS_NUMBER_INVALID");
  return `DPS24142092${fiscalCompanyCnpj()}49002${String(number).padStart(15, "0")}`;
}
export function unsignedDps(input: DpsInput, now = new Date()) {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > 999999999999
    || !/^\d{4}-\d{2}-\d{2}$/.test(input.competence) || input.description.length > 1800) throw new Error("DPS_INPUT_INVALID");
  const recipient = input.recipient;
  const tomador = recipient.document ? `<toma><${recipient.document.length === 11 ? "CPF" : "CNPJ"}>${recipient.document}</${recipient.document.length === 11 ? "CPF" : "CNPJ"}><xNome>${escape(recipient.name)}</xNome>${recipient.phone && /^\d{6,20}$/.test(recipient.phone) ? `<fone>${recipient.phone}</fone>` : ""}${recipient.email ? `<email>${escape(recipient.email)}</email>` : ""}</toma>` : "";
  // O portal nacional recusa (E0008) a DPS com hora de emissao a frente do relogio dele: 60 s de folga.
  const issuedAt = new Date(now.getTime() - 3 * 3600000 - 60000).toISOString().slice(0,19) + "-03:00";
  return `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="${NS}" versao="1.01"><infDPS Id="${dpsId(input.dpsNumber)}"><tpAmb>1</tpAmb><dhEmi>${issuedAt}</dhEmi><verAplic>VilaCorada-API-2</verAplic><serie>49002</serie><nDPS>${input.dpsNumber}</nDPS><dCompet>${input.competence}</dCompet><tpEmit>1</tpEmit><cLocEmi>2414209</cLocEmi><prest><CNPJ>${fiscalCompanyCnpj()}</CNPJ><regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib></prest>${tomador}<serv><locPrest><cLocPrestacao>2414209</cLocPrestacao></locPrest><cServ><cTribNac>090102</cTribNac><xDescServ>${escape(input.description)}</xDescServ></cServ></serv><valores><vServPrest><vServ>${(input.amountCents / 100).toFixed(2)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><tribFed><piscofins><CST>00</CST><tpRetPisCofins>0</tpRetPisCofins></piscofins></tribFed><totTrib><vTotTrib><vTotTribFed>0.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst><vTotTribMun>0.00</vTotTribMun></vTotTrib></totTrib></trib></valores></infDPS></DPS>`;
}
function certificate() {
  if (!process.env.FISCAL_NFSE_PFX_BASE64 || !process.env.FISCAL_NFSE_PFX_PASSPHRASE) throw new Error("CERTIFICATE_MISSING");
  const pfx = Buffer.from(process.env.FISCAL_NFSE_PFX_BASE64, "base64");
  if (pfx.length > 48000 || pfx.length < 1000) throw new Error("CERTIFICATE_INVALID");
  return { pfx, passphrase: process.env.FISCAL_NFSE_PFX_PASSPHRASE };
}
/** Assina o elemento `signed` (infDPS ou infPedReg) com o certificado da empresa; a assinatura vai no fim de `root`. */
function signFiscalXml(build: () => string, root: string, signed: string, companyCnpj: string) {
  const { pfx, passphrase } = certificate();
  try {
    const store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), false, passphrase);
    const keyBags = store.getBags({bagType: forge.pki.oids.pkcs8ShroudedKeyBag})[forge.pki.oids.pkcs8ShroudedKeyBag] ?? [];
    const certBags = store.getBags({bagType: forge.pki.oids.certBag})[forge.pki.oids.certBag] ?? [];
    const privateKey = keyBags.find(b => b.key)?.key;
    if (!privateKey) throw new Error("CERTIFICATE_INVALID");
    const pemKey = forge.pki.privateKeyToPem(privateKey);
    const keyObject = createPrivateKey(pemKey);
    const cert = certBags.map(b => b.cert ? new X509Certificate(forge.pki.certificateToPem(b.cert)) : null)
      .find(c => c?.checkPrivateKey(keyObject) && c.subject.includes(companyCnpj));
    if (!cert || Date.parse(cert.validFrom) > Date.now() || Date.parse(cert.validTo) <= Date.now()) throw new Error("CERTIFICATE_INVALID");
    const signer = new SignedXml({privateKey: pemKey, publicCert: cert.toString(),
      canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
      signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"});
    signer.addReference({xpath:`//*[local-name()='${signed}']`, transforms:["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"], digestAlgorithm:"http://www.w3.org/2001/04/xmlenc#sha256"});
    signer.computeSignature(build(), {location:{reference:`/*[local-name()='${root}']`,action:"append"}});
    return signer.getSignedXml();
  } catch { throw new Error("CERTIFICATE_SIGNING_FAILED"); } finally { pfx.fill(0); }
}
export function signDps(input: DpsInput) {
  const companyCnpj = fiscalCompanyCnpj();
  return signFiscalXml(() => unsignedDps(input), "DPS", "infDPS", companyCnpj);
}

/** Motivos do cancelamento de NFS-e no leiaute nacional (TSCodJustCanc): 1 erro na emissão, 2 serviço não prestado, 9 outros. */
export const NFSE_CANCEL_CODES = ["1", "2", "9"] as const;
export type NfseCancelCode = typeof NFSE_CANCEL_CODES[number];
export const NFSE_CANCEL_REASON_MIN = 15;
export const NFSE_CANCEL_REASON_MAX = 255;
export type CancellationInput = { key: string; code: NfseCancelCode; reason: string };
/** Motivo como vai no XML (TSMotivo: 15 a 255 caracteres, só Latin-1, sem espaço nas pontas). */
export function nfseCancelReasonText(reason: unknown) {
  const text = typeof reason === "string" ? reason.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
  if (text.length < NFSE_CANCEL_REASON_MIN || text.length > NFSE_CANCEL_REASON_MAX || /[^\u0020-\u00ff]/.test(text)) throw new Error("CANCEL_REASON_INVALID");
  return text;
}
/**
 * Pedido de registro do evento de cancelamento (101101), ainda sem assinatura. Leiaute 1.01 sem nPedRegEvento:
 * Id = "PRE" + chave (50) + tipo do evento (6). O autor é a própria empresa, a mesma da chave.
 */
export function unsignedCancellation(input: CancellationInput, now = new Date()) {
  const companyCnpj = fiscalCompanyCnpj();
  if (!/^\d{50}$/.test(input.key) || input.key[8] !== "2" || input.key.slice(9, 23) !== companyCnpj) throw new Error("CANCELLATION_KEY_INVALID");
  if (!(NFSE_CANCEL_CODES as readonly string[]).includes(input.code)) throw new Error("CANCEL_REASON_INVALID");
  const reason = nfseCancelReasonText(input.reason);
  // Mesma folga da DPS: o portal recusa hora à frente do relógio dele.
  const at = new Date(now.getTime() - 3 * 3600000 - 60000).toISOString().slice(0,19) + "-03:00";
  return `<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="${NS}" versao="1.01"><infPedReg Id="PRE${input.key}101101"><tpAmb>1</tpAmb><verAplic>VilaCorada-API-2</verAplic><dhEvento>${at}</dhEvento><CNPJAutor>${companyCnpj}</CNPJAutor><chNFSe>${input.key}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>${input.code}</cMotivo><xMotivo>${escape(reason)}</xMotivo></e101101></infPedReg></pedRegEvento>`;
}
export function signCancellation(input: CancellationInput) {
  // Valida antes de abrir o certificado: motivo ou chave errados dão o erro deles, não "falha no certificado".
  const xml = unsignedCancellation(input);
  return signFiscalXml(() => xml, "pedRegEvento", "infPedReg", fiscalCompanyCnpj());
}
export type FiscalResponse = { status: number; data: Record<string, unknown> };
/** POST só em /nfse (DPS) e /nfse/{chave}/eventos (pedido de evento), e só com o XML assinado; o resto é GET. */
export async function fiscalRequest(path: string, signedXml?: string): Promise<FiscalResponse> {
  const eventPost = /^\/nfse\/\d{50}\/eventos$/.test(path);
  if (!/^\/(nfse|dps\/DPS\d{42}|nfse\/\d{50}(?:\/eventos\/101101\/1)?|nfse\/\d{50}\/eventos|swagger\/docs\/v1)$/.test(path)
    || (signedXml ? path !== "/nfse" && !eventPost : path === "/nfse" || eventPost)) throw new Error("FISCAL_PATH_INVALID");
  const cert = certificate();
  const body = signedXml ? JSON.stringify(eventPost ? { pedidoRegistroEventoXmlGZipB64: gzipSync(signedXml).toString("base64") }
    : { dpsXmlGZipB64: gzipSync(signedXml).toString("base64") }) : undefined;
  try {
    return await new Promise((resolve, reject) => {
      const req = request({hostname:"sefin.nfse.gov.br",path:`/SefinNacional${path}`,method:body ? "POST":"GET",...cert,
        rejectUnauthorized:true,agent:false,headers:{Accept:"application/json",...(body ? {"Content-Type":"application/json","Content-Length":Buffer.byteLength(body)} : {})}}, res => {
        const chunks: Buffer[] = []; let length = 0;
        res.on("data", chunk => { length += chunk.length; if (length > 4_000_000) req.destroy(new Error("FISCAL_RESPONSE_LIMIT")); else chunks.push(chunk); });
        res.on("end", () => { try { const raw = Buffer.concat(chunks).toString("utf8"); const data = raw ? JSON.parse(raw) : {}; resolve({status:res.statusCode ?? 0,data}); } catch { reject(new Error("FISCAL_RESPONSE_INVALID")); } });
        res.on("error", () => reject(new Error("FISCAL_TRANSPORT_FAILED")));
      });
      const timer = setTimeout(() => req.destroy(new Error("FISCAL_TIMEOUT")), 18000);
      req.on("close", () => clearTimeout(timer)); req.on("error", () => reject(new Error("FISCAL_TRANSPORT_FAILED")));
      req.end(body);
    });
  } finally { cert.pfx.fill(0); }
}
export function verifyIssuedXml(encoded: unknown, key: string, expected: DpsInput) {
  if (typeof encoded !== "string" || !/^\d{50}$/.test(key) || encoded.length > 4_000_000) throw new Error("FISCAL_RESPONSE_INVALID");
  const xml = gunzipSync(Buffer.from(encoded, "base64"),{maxOutputLength:4_000_000}).toString("utf8");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("FISCAL_XML_INVALID");
  const doc = new DOMParser({onError:() => { throw new Error("FISCAL_XML_INVALID"); }}).parseFromString(xml,"text/xml");
  const one = (parent: import("@xmldom/xmldom").Element, name: string): import("@xmldom/xmldom").Element => {
    const matches = Array.from(parent.childNodes).filter(n => n.nodeType === 1).map(n => n as import("@xmldom/xmldom").Element).filter(n => n.localName === name && n.namespaceURI === NS);
    if (matches.length !== 1) throw new Error("FISCAL_XML_INVALID"); return matches[0] as import("@xmldom/xmldom").Element;
  };
  const root = doc.documentElement;
  if (!root || root.localName !== "NFSe" || root.namespaceURI !== NS) throw new Error("FISCAL_XML_INVALID");
  const info = one(root,"infNFSe"); const dps = one(one(info,"DPS"),"infDPS");
  const service = one(one(dps,"serv"),"cServ");
  if (info.getAttribute("Id") !== `NFS${key}` || dps.getAttribute("Id") !== dpsId(expected.dpsNumber)
    || one(dps,"tpAmb").textContent !== "1" || one(one(dps,"prest"),"CNPJ").textContent !== fiscalCompanyCnpj()
    || one(dps,"dCompet").textContent !== expected.competence || one(service,"cTribNac").textContent !== "090102"
    || one(service,"xDescServ").textContent !== expected.description
    || one(one(one(dps,"valores"),"vServPrest"),"vServ").textContent !== (expected.amountCents/100).toFixed(2)
    || one(info,"cStat").textContent !== "100") throw new Error("FISCAL_NOTE_MISMATCH");
  if (expected.recipient.document) {
    const recipient = one(dps,"toma");
    if (one(recipient,expected.recipient.document.length === 11 ? "CPF":"CNPJ").textContent !== expected.recipient.document
      || one(recipient,"xNome").textContent !== expected.recipient.name) throw new Error("FISCAL_RECIPIENT_MISMATCH");
  }
  const number = one(info,"nNFSe").textContent ?? "";
  if (!/^\d{1,20}$/.test(number)) throw new Error("FISCAL_NUMBER_INVALID");
  return {xml,number,key};
}
/** Arquivo de evento do portal: gzip em base64, às vezes com mais uma camada de base64 por fora. */
function eventFileXml(encoded: unknown) {
  if (typeof encoded !== "string" || encoded.length > 4_000_000) throw new Error("CANCELLATION_INVALID");
  let bytes=Buffer.from(encoded,"base64");
  if (bytes[0]!==31 || bytes[1]!==139) bytes=Buffer.from(bytes.toString("utf8"),"base64");
  try { return gunzipSync(bytes,{maxOutputLength:4_000_000}).toString("utf8"); } catch { throw new Error("CANCELLATION_INVALID"); }
}
/** O evento é o cancelamento (101101) desta nota, em produção. */
export function verifyCancellationXml(xml: string, key: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("CANCELLATION_INVALID");
  const doc=new DOMParser({onError:()=>{throw new Error("CANCELLATION_INVALID");}}).parseFromString(xml,"text/xml");
  const values=(name:string)=>Array.from(doc.getElementsByTagNameNS(NS,name));
  if (doc.documentElement?.localName!=="evento" || values("chNFSe").length!==1 || values("chNFSe")[0].textContent!==key
    || values("e101101").length!==1 || values("tpAmb").length!==1 || values("tpAmb")[0].textContent!=="1") throw new Error("CANCELLATION_INVALID");
  return {xml,event:101101};
}
/** Resposta da consulta GET /nfse/{chave}/eventos/101101/1. */
export function verifyCancellation(data: Record<string,unknown>, key: string) {
  if (data.tipoAmbiente!==1 || !Array.isArray(data.eventos) || data.eventos.length!==1) throw new Error("CANCELLATION_INVALID");
  const event=data.eventos[0];
  if (event.chaveAcesso!==key || event.tipoEvento!==101101) throw new Error("CANCELLATION_INVALID");
  return verifyCancellationXml(eventFileXml(event.arquivoXml),key);
}
/** Resposta de sucesso do POST /nfse/{chave}/eventos: o evento gerado vem em eventoXmlGZipB64. */
export function verifyRegisteredCancellation(data: Record<string,unknown>, key: string) {
  if (data.tipoAmbiente!==1) throw new Error("CANCELLATION_INVALID");
  return verifyCancellationXml(eventFileXml(data.eventoXmlGZipB64),key);
}
export type PortalError = { code: string; description: string };
/** Erros de uma recusa do portal: "erro" (objeto ou lista) ou "erros". Textos curtos e sem caracteres de controle. */
export function portalErrors(data: Record<string,unknown>): PortalError[] {
  const raw = ([] as unknown[]).concat(data.erro ?? [], data.erros ?? []);
  const clean = (value: unknown, max: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
  return raw.filter((entry): entry is Record<string,unknown> => !!entry && typeof entry === "object")
    .map(entry => ({code: clean(entry.codigo ?? entry.Codigo, 12), description: clean(entry.descricao ?? entry.Descricao, 300)}))
    .filter(entry => /^[A-Z]?\d{1,6}$/.test(entry.code) || entry.description).slice(0, 5);
}
