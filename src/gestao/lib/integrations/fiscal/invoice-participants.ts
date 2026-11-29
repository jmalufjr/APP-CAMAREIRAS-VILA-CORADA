import { DOMParser, type Element } from "@xmldom/xmldom";

const NS = "http://www.sped.fazenda.gov.br/nfse";

export type InvoiceParticipants = {
  providerName: string | null;
  /** Para quem a nota saiu (tomador); null = nota sem identificação de quem recebe. */
  recipientName: string | null;
  /** CPF mascarado (***.123.456-**) ou CNPJ formatado de quem recebe a nota; null quando a nota não traz. */
  recipientDocumentMasked: string | null;
  /** Hóspede e código da reserva, como estão escritos no texto do serviço da própria nota. */
  guestName: string | null;
  reservationReference: string | null;
};

/** CPF nunca aparece inteiro em lista; CNPJ é dado público da empresa e vai formatado. */
export function maskTaxDocument(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  if (digits.length === 14) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  return null;
}

function child(parent: Element | null, name: string): Element | null {
  if (!parent) return null;
  const matches = Array.from(parent.childNodes).filter(node => node.nodeType === 1)
    .map(node => node as Element).filter(node => node.localName === name && node.namespaceURI === NS);
  if (matches.length > 1) throw new Error("FISCAL_PARTICIPANTS_INVALID");
  return matches[0] ?? null;
}

function name(parent: Element | null): string | null {
  const value = child(parent, "xNome")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return value || null;
}

/** Names come only from the archived NFS-e, never from the reservation or an event. */
export function parseInvoiceParticipants(xml: string, expectedKey?: string): InvoiceParticipants {
  if (xml.length > 8_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("FISCAL_PARTICIPANTS_INVALID");
  const document = new DOMParser({ onError: () => { throw new Error("FISCAL_PARTICIPANTS_INVALID"); } })
    .parseFromString(xml, "text/xml");
  const root = document.documentElement;
  if (!root || root.localName !== "NFSe" || root.namespaceURI !== NS) throw new Error("FISCAL_PARTICIPANTS_INVALID");
  const info = child(root, "infNFSe");
  if (!info || (expectedKey && (!/^\d{50}$/.test(expectedKey) || info.getAttribute("Id") !== `NFS${expectedKey}`)))
    throw new Error("FISCAL_PARTICIPANTS_INVALID");
  const dps = child(child(info, "DPS"), "infDPS");
  const recipient = child(dps, "toma");
  const taxDocument = child(recipient, "CNPJ")?.textContent ?? child(recipient, "CPF")?.textContent ?? null;
  // O texto do serviço é o que este sistema escreve na emissão: "... da reserva X, ... Hóspede: Y; Check-in: ...".
  const description = child(child(child(dps, "serv"), "cServ"), "xDescServ")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const guest = /Hóspede: (.+?); Check-in:/.exec(description)?.[1]?.trim() ?? "";
  const reference = /da reserva ([A-Za-z0-9_-]{1,80}),/.exec(description)?.[1] ?? "";
  return {
    providerName: name(child(info, "emit")), recipientName: name(recipient), recipientDocumentMasked: maskTaxDocument(taxDocument),
    guestName: guest && guest !== "Não informado na origem" ? guest.slice(0, 150) : null, reservationReference: reference || null,
  };
}
