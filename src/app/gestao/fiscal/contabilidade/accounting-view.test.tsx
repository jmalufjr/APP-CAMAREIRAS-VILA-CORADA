import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { AccountingView } from "./accounting-view";

const preview = {
  available: true,
  nfce: { environment: "production" as const, authorized: 3, cancelled: 1, totalCents: 15400, serviceFeeCents: 1200 },
  nfse: { authorized: 12, cancelled: 0, totalCents: 1234500 },
};

describe("tela Contabilidade", () => {
  it("mostra o mês, a prévia e os quatro downloads", () => {
    const html = renderToStaticMarkup(<AccountingView month="2026-11" basis="emissao" preview={preview} />);
    expect(html).toContain("Novembro de 2026");
    expect(html).toContain("Taxa de serviço 10% (bar)");
    expect(html).toMatch(/R\$\s12,00/);
    for (const href of [
      "/gestao/api/fiscal/contabilidade?tipo=consumo&amp;mes=2026-11&amp;formato=xlsx",
      "/gestao/api/fiscal/contabilidade?tipo=consumo&amp;mes=2026-11&amp;formato=zip",
      "/gestao/api/fiscal/contabilidade?tipo=hospedagem&amp;mes=2026-11&amp;formato=xlsx",
      "/gestao/api/fiscal/contabilidade?tipo=hospedagem&amp;mes=2026-11&amp;formato=zip",
    ]) expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain("Ambiente de teste");
  });

  it("competência vai para o download da hospedagem; teste e falha da prévia aparecem", () => {
    const html = renderToStaticMarkup(<AccountingView month="2026-10" basis="competencia"
      preview={{ available: false, nfce: { ...preview.nfce, environment: "homologation" }, nfse: null }} />);
    expect(html).toContain("tipo=hospedagem&amp;mes=2026-10&amp;formato=zip&amp;base=competencia");
    expect(html).not.toContain("tipo=consumo&amp;mes=2026-10&amp;formato=zip&amp;base=");
    expect(html).toContain("Ambiente de teste");
    expect(html).toContain("Não foi possível ler as notas agora");
    expect(html).toContain("Notas com competência em Outubro de 2026");
  });
});
