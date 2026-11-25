import { generateKeyPairSync, randomBytes } from "node:crypto";
import forge from "node-forge";

/** CNPJ sintetico com digitos verificadores validos; nao pertence a esta aplicacao. */
export const SYNTHETIC_CNPJ = "11222333000181";
export const OTHER_SYNTHETIC_CNPJ = "11444777000161";

/** Certificado autoassinado, gerado na hora, com o CNPJ no titular como no e-CNPJ. */
export function syntheticCertificate(cnpj: string) {
  const pem = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = forge.pki.publicKeyFromPem(pem.publicKey);
  certificate.serialNumber = "01";
  certificate.validity.notBefore = new Date(Date.now() - 86_400_000);
  certificate.validity.notAfter = new Date(Date.now() + 86_400_000);
  const holder = [{ name: "commonName", value: `EMPRESA SINTETICA:${cnpj}` }];
  certificate.setSubject(holder);
  certificate.setIssuer(holder);
  const privateKey = forge.pki.privateKeyFromPem(pem.privateKey);
  certificate.sign(privateKey, forge.md.sha256.create());
  const passphrase = randomBytes(9).toString("hex");
  const der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(privateKey, [certificate], passphrase, { algorithm: "3des" })).getBytes();
  return { base64: Buffer.from(der, "binary").toString("base64"), passphrase };
}
