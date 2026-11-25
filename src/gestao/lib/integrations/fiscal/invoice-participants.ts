import { DOMParser, type Element } from "@xmldom/xmldom";

const NS = "http://www.sped.fazenda.gov.br/nfse";

export type InvoiceParticipants = { providerName: string | null; recipientName: string | null };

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
  return { providerName: name(child(info, "emit")), recipientName: name(child(dps, "toma")) };
}
