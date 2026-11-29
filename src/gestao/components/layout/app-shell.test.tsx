import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let pathname = "/gestao/reservas";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

async function render(at: string, readOnly = false) {
  pathname = at;
  const { AppShell } = await import("./app-shell");
  return renderToStaticMarkup(<AppShell readOnly={readOnly}><p>conteudo da tela</p></AppShell>);
}

describe("moldura da area de gestao", () => {
  it("so o conteudo, dentro de .gestao-root: sem menu, cabecalho ou botao proprios", async () => {
    const html = await render("/gestao/reservas");
    expect(html).toContain('class="gestao-root"');
    expect(html).toContain('id="gestao-root"');
    expect(html).toContain('<main id="main">');
    expect(html).toContain("conteudo da tela");
    for (const gone of ["<aside", "<nav", "<header", "<footer", "<form", "<button", "Voltar ao sistema", "Ambiente protegido", "sidebar", "topbar", "GESTÃO · INTERNO"]) {
      expect(html, gone).not.toContain(gone);
    }
  });

  it("desfaz a grade da barra lateral antiga para o conteudo ocupar a largura toda", async () => {
    const html = await render("/gestao/consumo");
    expect(html).toMatch(/class="appShell"[^>]*style="display:block;min-height:0"/);
    expect(html).toMatch(/class="gestao-root"[^>]*style="min-height:0;min-width:0"/);
  });

  it("mapa de reservas mantem a classe de largura total", async () => {
    expect(await render("/gestao/reservas/mapa")).toContain('<main id="main" class="reservationMapMain">');
    expect(await render("/gestao/reservas/ABC")).toContain('<main id="main">');
  });

  it("somente leitura continua sinalizado para o CSS da area", async () => {
    expect(await render("/gestao/reservas", true)).toContain('data-read-only="true"');
    expect(await render("/gestao/reservas", false)).not.toContain("data-read-only");
  });
});
