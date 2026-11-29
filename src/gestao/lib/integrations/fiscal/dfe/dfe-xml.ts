import { DOMParser, type Document, type Element } from "@xmldom/xmldom";

/**
 * Leitura de XML da SEFAZ sem DTD nem entidades externas. As buscas ignoram o prefixo e o namespace
 * (a SEFAZ e os emissores variam), mas "child" olha só os filhos diretos: o CNPJ do emitente não pode ser
 * confundido com o do remetente.
 */

const MAX_XML_CHARS = 8 * 1024 * 1024;

export function parseXml(text: string, code = "DFE_XML_INVALID", maxChars = MAX_XML_CHARS): Document {
  if (typeof text !== "string" || !text || text.length > maxChars || /<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error(code);
  let document: Document;
  try {
    document = new DOMParser({ onError: level => { if (level !== "warning") throw new Error(code); } }).parseFromString(text, "text/xml");
  } catch {
    throw new Error(code);
  }
  if (!document.documentElement) throw new Error(code);
  return document;
}

const localName = (element: Element) => element.localName ?? element.nodeName.replace(/^.*:/, "");

/** Filhos diretos, opcionalmente só os de um nome. */
export function children(parent: Element | null | undefined, name?: string): Element[] {
  if (!parent) return [];
  const found: Element[] = [];
  for (let index = 0; index < parent.childNodes.length; index += 1) {
    const node = parent.childNodes[index] as Element;
    if (node.nodeType === 1 && (!name || localName(node) === name)) found.push(node);
  }
  return found;
}
export function child(parent: Element | null | undefined, name: string): Element | null {
  return children(parent, name)[0] ?? null;
}
/** Caminho de filhos diretos: at(infNFe, "total/ICMSTot/vNF"). */
export function at(parent: Element | null | undefined, path: string): Element | null {
  let current: Element | null = parent ?? null;
  for (const name of path.split("/")) current = child(current, name);
  return current;
}
export function text(element: Element | null | undefined): string | null {
  const value = element?.textContent?.replace(/\s+/g, " ").trim();
  return value ? value : null;
}
export function textAt(parent: Element | null | undefined, path: string): string | null {
  return text(at(parent, path));
}
/** Todos os descendentes com o nome, em qualquer namespace. */
export function descendants(root: Document | Element | null | undefined, name: string): Element[] {
  if (!root) return [];
  const list = root.getElementsByTagNameNS("*", name);
  const found: Element[] = [];
  for (let index = 0; index < list.length; index += 1) found.push(list[index] as Element);
  return found;
}
export function descendant(root: Document | Element | null | undefined, name: string): Element | null {
  return descendants(root, name)[0] ?? null;
}
export function rootName(document: Document): string {
  return document.documentElement ? localName(document.documentElement as Element) : "";
}
export function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, character => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "\"": "&quot;", "'": "&apos;" })[character]!);
}
