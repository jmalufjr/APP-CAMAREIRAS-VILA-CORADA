import "server-only";

import { createPrivateKey, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { isValidCnpj } from "../fiscal-company.server";

/** Certificado da empresa já em PEM. Fica só em memória, nunca em log, arquivo ou resposta. */
export type DfeCredential = {
  /** Só o certificado da empresa (vai dentro da assinatura do evento). */
  certificatePem: string;
  /** Certificado da empresa seguido da cadeia (apresentado na conexão). */
  chainPem: string;
  keyPem: string;
  validTo: string;
};

function fail(code: string): never {
  throw new Error(`FISCAL_CERTIFICATE_${code}`);
}

/**
 * Abre o PFX com node-forge e devolve PEM. Passar PEM ao Node evita o problema de PFX com cifra antiga
 * no OpenSSL 3. Falha fechado: o certificado precisa ter a chave privada, estar dentro da validade e
 * trazer no titular o CNPJ configurado.
 */
export function loadDfeCredential(pfx: Buffer, passphrase: string, companyCnpj: string, now: Date = new Date()): DfeCredential {
  if (!Buffer.isBuffer(pfx) || pfx.length < 1000 || pfx.length > 48000 || !passphrase) fail("UNCONFIGURED");
  if (!isValidCnpj(companyCnpj)) fail("COMPANY_INVALID");
  let keyPem: string;
  let certificates: X509Certificate[];
  try {
    const store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), false, passphrase);
    const keyBags = [
      ...(store.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
      ...(store.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
    ];
    const privateKey = keyBags.find(bag => bag.key)?.key;
    if (!privateKey) throw new Error("no key");
    keyPem = forge.pki.privateKeyToPem(privateKey);
    certificates = (store.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
      .flatMap(bag => bag.cert ? [new X509Certificate(forge.pki.certificateToPem(bag.cert))] : []);
  } catch {
    fail("UNREADABLE");
  }
  const keyObject = createPrivateKey(keyPem);
  const own = certificates.find(certificate => certificate.checkPrivateKey(keyObject));
  if (!own) fail("KEY_MISMATCH");
  if (!own.subject.includes(companyCnpj)) fail("HOLDER_MISMATCH");
  if (Date.parse(own.validFrom) > now.getTime() || Date.parse(own.validTo) <= now.getTime()) fail("EXPIRED");
  const others = certificates.filter(certificate => certificate !== own);
  return {
    certificatePem: own.toString(),
    chainPem: [own, ...others].map(certificate => certificate.toString().trimEnd()).join("\n") + "\n",
    keyPem,
    validTo: new Date(own.validTo).toISOString(),
  };
}
