import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import ConsumptionLoading from "./loading";

it("mostra um carregamento discreto sem texto incorreto sobre homologação", () => {
  const html = renderToStaticMarkup(<ConsumptionLoading/>);
  expect(html).toContain("Consumo");
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain("Carregando contas de consumo.");
  expect(html).not.toContain("Consultando contas de consumo");
  expect(html).not.toContain("Aguardando a resposta completa da homologação");
});
