import "server-only";
import { createPrivateKey, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { certificateHolderIs } from "../certificate-holder.server";
import { isValidCnpj } from "../fiscal-company.server";
import type { NfceCertificate } from "./types";

/** Certificado A1 aberto em PEM: serve para assinar (xml-crypto) e para o TLS mútuo (node:https). */
export type NfcePemCertificate = {
  keyPem: string;
  /** Certificado da empresa (folha). */
  certPem: string;
  /** Certificados intermediários do arquivo, da folha para cima, sem a raiz. */
  chainPem: string[];
  /** DER do certificado folha em base64, sem quebras: o conteúdo de <X509Certificate>. */
  certBase64: string;
  validFrom: Date;
  validTo: Date;
};

/**
 * Abre o PFX em memória e devolve chave e certificados em PEM. O OpenSSL 3 do Node recusa PFX com cifra antiga
 * (RC2/3DES), por isso a conversão é feita com node-forge e o node:https recebe PEM.
 * Só aceita o certificado cuja chave confere, que traz o CNPJ da empresa no titular e que está dentro da validade.
 * Não altera nem zera o buffer recebido: quem chamou é o dono dele.
 */
export function openNfceCertificate(certificate: NfceCertificate, now = new Date()): NfcePemCertificate {
  const { pfx, passphrase, cnpj } = certificate ?? ({} as NfceCertificate);
  if (!Buffer.isBuffer(pfx) || pfx.length < 1000 || pfx.length > 48_000 || typeof passphrase !== "string" || !passphrase || !isValidCnpj(cnpj ?? "")) throw new Error("NFCE_CERTIFICATE_INVALID");
  if (!certificateHolderIs(pfx, passphrase, cnpj)) throw new Error("NFCE_CERTIFICATE_INVALID");
  let opened: NfcePemCertificate | null = null;
  try {
    const store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), false, passphrase);
    const keyBags = [
      ...(store.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
      ...(store.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
    ];
    const certBags = store.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
    const privateKey = keyBags.find(bag => bag.key)?.key;
    if (privateKey) {
      const keyPem = forge.pki.privateKeyToPem(privateKey);
      const keyObject = createPrivateKey(keyPem);
      const certificates = certBags.flatMap(bag => (bag.cert ? [new X509Certificate(forge.pki.certificateToPem(bag.cert))] : []));
      const leaf = certificates.find(candidate => candidate.checkPrivateKey(keyObject) && candidate.subject.includes(cnpj));
      if (leaf) {
        // Cadeia em ordem de emissão a partir da folha, sem a raiz autoassinada: é assim que o TLS espera receber.
        const chain: X509Certificate[] = [];
        let current = leaf;
        for (let depth = 0; depth < 6; depth += 1) {
          const issuer = certificates.find(candidate => candidate !== current && !chain.includes(candidate) && candidate !== leaf && current.checkIssued(candidate));
          if (!issuer || issuer.checkIssued(issuer)) break;
          chain.push(issuer);
          current = issuer;
        }
        opened = {
          keyPem,
          certPem: leaf.toString(),
          chainPem: chain.map(candidate => candidate.toString()),
          certBase64: leaf.raw.toString("base64"),
          validFrom: new Date(leaf.validFrom),
          validTo: new Date(leaf.validTo),
        };
      }
    }
  } catch {
    opened = null;
  }
  if (!opened || Number.isNaN(opened.validFrom.getTime()) || Number.isNaN(opened.validTo.getTime())) throw new Error("NFCE_CERTIFICATE_INVALID");
  if (opened.validFrom.getTime() > now.getTime() || opened.validTo.getTime() <= now.getTime()) throw new Error("NFCE_CERTIFICATE_EXPIRED");
  return opened;
}

/**
 * Certificado configurado no servidor (o mesmo e-CNPJ da NFS-e): FISCAL_NFSE_PFX_BASE64, FISCAL_NFSE_PFX_PASSPHRASE
 * e FISCAL_CNPJ. Devolve null quando falta alguma das três ou o conteúdo não tem forma de PFX. Nunca registra em log.
 */
export function configuredNfceCertificate(env: Record<string, string | undefined> = process.env): NfceCertificate | null {
  const encoded = env.FISCAL_NFSE_PFX_BASE64;
  const passphrase = env.FISCAL_NFSE_PFX_PASSPHRASE;
  const cnpj = env.FISCAL_CNPJ ?? "";
  if (!encoded || !passphrase || !isValidCnpj(cnpj)) return null;
  const pfx = Buffer.from(encoded, "base64");
  if (pfx.length < 1000 || pfx.length > 48_000) return null;
  return { pfx, passphrase, cnpj };
}
