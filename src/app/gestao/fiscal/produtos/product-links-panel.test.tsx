import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CatalogLine } from "./product-links";
import { CatalogCodeDetails } from "./product-links-panel";

const line: CatalogLine = {
  sourceRow: 7, section: "Frigobar", description: "Água sem gás 500 ml", unit: "UN", referencePriceCents: 800,
  ncm: "22011000", cest: null, cfop: "5405", icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04",
  accountantNote: "Linha sintética de teste", pending: false,
};

describe("códigos de imposto na linha do produto", () => {
  it("ficam recolhidos em “Códigos de imposto desta linha”, fora da leitura corrida", () => {
    const html = renderToStaticMarkup(<CatalogCodeDetails line={line} />);
    expect(html).toMatch(/^<details[^>]*><summary>Códigos de imposto desta linha<\/summary>/);
    // Recolhido por padrão: as siglas só aparecem para quem abrir.
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    const [summary] = html.split("</summary>");
    expect(summary).not.toMatch(/NCM|CFOP|CSOSN|CEST|PIS/);
    expect(html).toContain("22011000");
    expect(html).toContain("não tem");
  });
});
