import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OtaBatchesManager } from "@/gestao/components/finance/ota-batches-manager";

describe("Lotes operacionais", () => {
  it("shows loading honestly, manual batch entry and status filters", () => {
    const html = renderToStaticMarkup(createElement(OtaBatchesManager));
    expect(html).toContain("<h1>Lotes</h1>");
    expect(html).toContain("Novo lote");
    expect(html).toContain("Carregando lotes");
    expect(html).toContain("Recebidos");
    expect(html).toContain("Lotes por OTA");
    expect(html).toContain("Expedia");
    expect(html).toContain("Buscar");
    expect(html).not.toContain("Em breve");
    expect(html).not.toContain("R$");
  });
});
