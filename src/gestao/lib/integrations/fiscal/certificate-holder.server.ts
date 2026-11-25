import "server-only";

import { X509Certificate } from "node:crypto";
import forge from "node-forge";
import { isValidCnpj } from "./fiscal-company.server";

/**
 * Verdadeiro somente quando o arquivo PFX abre com a senha e algum certificado dele
 * traz o CNPJ informado no titular. Qualquer falha de leitura conta como "nao confere".
 */
export function certificateHolderIs(pfx: Buffer, passphrase: string, cnpj: string): boolean {
  if (!isValidCnpj(cnpj)) return false;
  try {
    const store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), false, passphrase);
    const bags = store.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
    return bags.some(bag => !!bag.cert && new X509Certificate(forge.pki.certificateToPem(bag.cert)).subject.includes(cnpj));
  } catch {
    return false;
  }
}
