import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Confere o menu do sistema principal (src/components/shared/app-sidebar.tsx) por fora:
// o que ele desenha para cada papel, com a chave da area ligada e desligada.
let pathname = "/dashboard";

vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next/link", () => ({
  default: ({ href, children, className, ...rest }: { href: string; children: ReactNode; className?: string; "aria-current"?: string; prefetch?: boolean }) =>
    createElement("a", { href, className, "aria-current": rest["aria-current"],
      "data-prefetch": rest.prefetch === undefined ? undefined : String(rest.prefetch) }, children),
}));
vi.mock("@/lib/actions/auth", () => ({ signOutAction: async () => {} }));
vi.mock("@/components/shared/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/shared/brand-logo", () => ({ BrandLogo: () => null }));
vi.mock("@/components/ui/button", () => ({ Button: () => null }));
// O menu de celular (Sheet) usa o MESMO conteudo do menu de mesa; aqui ele fica fechado.
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }: { children: ReactNode }) => createElement("div", { "data-sheet": "" }, children),
  SheetTrigger: () => null,
  SheetContent: ({ children }: { children: ReactNode }) => createElement("div", { "data-mobile-menu": "" }, children),
}));

type Role = "admin" | "camareira" | "manutencao" | "gerente";

async function render(role: Role, enabled: string | undefined, at: string) {
  vi.resetModules();
  if (enabled === undefined) vi.stubEnv("NEXT_PUBLIC_GESTAO_ENABLED", "");
  else vi.stubEnv("NEXT_PUBLIC_GESTAO_ENABLED", enabled);
  pathname = at;
  const { AppSidebar } = await import("@/components/shared/app-sidebar");
  return renderToStaticMarkup(createElement(AppSidebar, { role, userName: "Fulano" }));
}

const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1]);
const desktop = (html: string) => html.slice(html.indexOf("<aside"));

// Menu do administrador ANTES de existir a area de gestao.
const ADMIN_SEM_GESTAO = [
  "/dashboard", "/operacional", "/contabil", "/sincronizacao", "/tradutor", "/integracao", "/usuarios", "/questoes-respostas",
];

afterEach(() => vi.unstubAllEnvs());

describe("menu do sistema principal com a area desligada", () => {
  it.each(["false", "", "TRUE", "1", undefined])("chave %j: administrador ve o menu de antes, sem Gestão", async (value) => {
    const html = await render("admin", value, "/dashboard");
    expect(links(desktop(html))).toEqual(ADMIN_SEM_GESTAO);
    expect(html).not.toContain("Gestão");
    expect(html).not.toContain("/gestao");
    expect(html).not.toContain("aria-expanded");
  });
});

describe("menu do sistema principal com a area ligada", () => {
  it("fora da area: item Gestão fechado, sem navegar para lugar nenhum", async () => {
    const html = desktop(await render("admin", "true", "/dashboard"));
    expect(links(html)).toEqual(ADMIN_SEM_GESTAO);
    expect(html).toContain("Gestão");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Módulo de gestão");
    expect(html).not.toContain('href="/gestao"');
  });

  it("dentro da area: grupo aberto, as tres secoes com botao de abrir e so a secao atual aberta", async () => {
    const { gestaoMenuItems } = await import("@/gestao/lib/navigation/gestao-menu");
    const html = desktop(await render("admin", "true", "/gestao/reservas/mapa"));
    expect(html).toContain('aria-expanded="true"');
    const hospedagem = gestaoMenuItems.filter((item) => item.section === "Hospedagem");
    expect(links(html)).toEqual([...ADMIN_SEM_GESTAO, ...hospedagem.map((item) => item.href)]);
    for (const item of hospedagem) expect(html).toContain(`>${item.label}</a>`);
    expect([...html.matchAll(/aria-current="page"/g)]).toHaveLength(1);
    expect(html).toMatch(/<a href="\/gestao\/reservas\/mapa"[^>]*aria-current="page"/);
    const secao = (nome: string) => html.match(new RegExp(`<button[^>]*aria-expanded="(true|false)"[^>]*><svg(?:(?!</button>).)*</svg><span[^>]*>${nome}</span>`))?.[1];
    expect([secao("Hospedagem"), secao("Financeiro"), secao("Fiscal")]).toEqual(["true", "false", "false"]);
  });

  it("cada tela da area abre a sua secao e marca o seu item", async () => {
    const { gestaoMenuItems } = await import("@/gestao/lib/navigation/gestao-menu");
    for (const item of gestaoMenuItems) {
      const html = desktop(await render("admin", "true", item.href));
      const daSecao = gestaoMenuItems.filter((other) => other.section === item.section).map((other) => other.href);
      expect(links(html)).toEqual([...ADMIN_SEM_GESTAO, ...daSecao]);
      expect(html).toMatch(new RegExp(`<a href="${item.href}"[^>]*aria-current="page"`));
    }
  });

  it("subitens da area nao sao pre-carregados; os itens do sistema principal continuam como eram", async () => {
    const html = desktop(await render("admin", "true", "/gestao/consumo"));
    const anchors = [...html.matchAll(/<a [^>]*>/g)].map((match) => match[0]);
    const gestao = anchors.filter((tag) => tag.includes('href="/gestao/'));
    expect(gestao).toHaveLength(6);
    for (const tag of gestao) expect(tag).toContain('data-prefetch="false"');
    for (const tag of anchors.filter((item) => !item.includes('href="/gestao/'))) expect(tag).not.toContain("data-prefetch");
  });

  it("detalhe de uma reserva marca Reservas", async () => {
    const html = desktop(await render("admin", "true", "/gestao/reservas/ABC123"));
    expect(html).toMatch(/<a href="\/gestao\/reservas"[^>]*aria-current="page"/);
    expect([...html.matchAll(/aria-current="page"/g)]).toHaveLength(1);
  });

  it("o menu de celular traz os mesmos subitens", async () => {
    const html = await render("admin", "true", "/gestao/consumo");
    const mobile = html.slice(html.indexOf("data-mobile-menu"), html.indexOf("<aside"));
    expect(links(mobile)).toEqual(links(desktop(html)));
    expect(mobile).toMatch(/<a href="\/gestao\/consumo"[^>]*aria-current="page"/);
  });

  it("os outros itens do administrador continuam iguais (mesma marcacao)", async () => {
    const off = desktop(await render("admin", "false", "/usuarios"));
    const on = desktop(await render("admin", "true", "/usuarios"));
    const semGrupo = on.replace(/<div><button type="button" aria-expanded.*?<\/button><\/div>/, "");
    expect(semGrupo).toBe(off);
  });
});

describe("outros papeis nao mudam", () => {
  it.each(["gerente", "camareira", "manutencao"] as const)("%s: mesmo menu com a chave ligada ou desligada", async (role) => {
    const off = await render(role, "false", "/gestao/reservas");
    const on = await render(role, "true", "/gestao/reservas");
    expect(on).toBe(off);
    expect(on).not.toContain("Gestão");
    expect(on).not.toContain("/gestao");
  });
});
