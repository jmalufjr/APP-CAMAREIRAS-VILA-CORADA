import { DOMParser, XMLSerializer, type Document, type Element } from "@xmldom/xmldom";
import { NFE_NS } from "./text";

/** Limite de qualquer XML lido pelo núcleo (resposta da SEFAZ, nfeProc guardado). */
export const NFCE_MAX_XML_CHARS = 2_000_000;

/**
 * Lê um XML sem aceitar DTD nem entidade (nada de resolver externo) e sem tolerar erro de sintaxe.
 * Devolve null quando o texto não serve; nunca lança.
 */
export function parseXml(xml: unknown, maxChars = NFCE_MAX_XML_CHARS): Document | null {
  if (typeof xml !== "string" || !xml.trim() || xml.length > maxChars || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  try {
    const document = new DOMParser({ onError: () => { throw new Error("XML_INVALID"); } }).parseFromString(xml.replace(/^﻿/, ""), "text/xml");
    return document.documentElement ? document : null;
  } catch {
    return null;
  }
}

/** Todos os elementos do namespace da NF-e com esse nome, em qualquer profundidade. */
export function descendants(scope: Document | Element, name: string): Element[] {
  return Array.from(scope.getElementsByTagNameNS(NFE_NS, name)) as Element[];
}

/** Filhos diretos do namespace da NF-e com esse nome. */
export function childElements(parent: Element, name: string): Element[] {
  return Array.from(parent.childNodes).filter(node => node.nodeType === 1).map(node => node as Element)
    .filter(node => node.namespaceURI === NFE_NS && node.localName === name);
}

/** O único filho direto com esse nome; null quando não há ou há mais de um. */
export function onlyChild(parent: Element | null, name: string): Element | null {
  if (!parent) return null;
  const matches = childElements(parent, name);
  return matches.length === 1 ? matches[0] : null;
}

/** Segue um caminho de filhos diretos ("ide/nNF"); null se algum passo falta ou se repete. */
export function at(parent: Element | null, path: string): Element | null {
  let current = parent;
  for (const name of path.split("/")) current = onlyChild(current, name);
  return current;
}

export function textAt(parent: Element | null, path: string): string {
  return at(parent, path)?.textContent?.trim() ?? "";
}

/** Texto do elemento como veio, com o namespace declarado nele (pode ser colado dentro de outro documento da NF-e). */
export function serializeElement(element: Element): string {
  return new XMLSerializer().serializeToString(element).trim();
}
