import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("situacao=pendentes") }));

import { CatalogSheet } from "./catalog-sheet";
import {
  describeProduct, productFilterFromParam, productFilterHref, productStatus, type CatalogLine, type ProductFilter, type ProductView, type RealProduct,
} from "./product-links";
import { CatalogCodeDetails, ProductLinksPanel, ProductsBoard, confirmationNote, type ProductsBoardProps } from "./product-links-panel";

const line = (sourceRow: number, section: string, description: string, pending = false): CatalogLine => ({
  sourceRow, section, description, unit: "UN", referencePriceCents: 800,
  ncm: pending ? null : "22011000", cest: null, cfop: pending ? null : "5405", icmsOrigin: "0", csosn: "500", pisCst: "04", cofinsCst: "04",
  accountantNote: pending ? "Aguardando a classificação sintética" : "Linha sintética de teste", pending,
});
const catalog: CatalogLine[] = [
  line(7, "Frigobar", "Água sem gás 500 ml"), line(8, "Frigobar", "Cerveja long neck"),
  line(20, "Bar da piscina", "Caipirinha", true), line(21, "Bar da piscina", "Porção de batata"),
];
const product = (category: RealProduct["category"], productId: string, name: string, extra: Partial<RealProduct> = {}): RealProduct => ({
  category, productId, name, active: true, priceCents: 1200, link: null, revision: 0, routeState: null, suggestedRow: null, suggestedExact: null, ...extra,
});
const linkTo = (catalogSourceRow: number) => ({ catalogSourceRow, catalogVersion: "2026-11-01", status: "approved" as const, revision: 2, actor: "Ana", updatedAt: "2026-11-12T15:00:00Z" });
const products: RealProduct[] = [
  product("minibar", "agua", "Água sem gás 500 ml", { priceCents: 800 }),
  product("minibar", "cerveja", "Cerveja long neck", { link: linkTo(8), revision: 2 }),
  product("pool_bar", "caipirinha", "Caipirinha", { link: linkTo(20), revision: 2 }),
  product("pool_bar", "batata", "Batata frita porção", { active: false }),
  product("pool_bar", "suco", "Suco de laranja natural", { priceCents: null }),
  product("pool_bar", "antigo", "Drinque antigo", { link: linkTo(99), revision: 2 }),
];
const views: ProductView[] = products.map(item => describeProduct(item, catalog));
const noop = () => {};
const board = (extra: Partial<ProductsBoardProps> = {}) => renderToStaticMarkup(<ProductsBoard views={views} catalog={catalog} filter="todos" canWrite
  working={null} editing={null} choices={{}} feedback={null} onBulk={noop} onEdit={noop} onCancel={noop} onChoose={noop} onConfirm={noop} onRemove={noop} {...extra} />);
const rowOf = (html: string, name: string) => html.split("<tr").find(part => part.includes(`<strong>${name}</strong>`)) ?? "";
const withoutDetails = (html: string) => html.replace(/<details[\s\S]*?<\/details>/g, "");
const statCard = (html: string, label: string) => new RegExp(`<a [^>]*data-tone="([a-z]+)"[^>]*href="([^"]+)"[^>]*><span[^>]*>(\\d+)</span><span[^>]*>${label}</span>`).exec(html);

describe("códigos de imposto na linha do produto", () => {
  it("ficam recolhidos em “Códigos de imposto desta linha”, fora da leitura corrida", () => {
    const html = renderToStaticMarkup(<CatalogCodeDetails line={catalog[0]} />);
    expect(html).toMatch(/^<details[^>]*><summary>Códigos de imposto desta linha<\/summary>/);
    // Recolhido por padrão: as siglas só aparecem para quem abrir.
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    const [summary] = html.split("</summary>");
    expect(summary).not.toMatch(/NCM|CFOP|CSOSN|CEST|PIS/);
    expect(html).toContain("22011000");
    expect(html).toContain("não tem");
  });

  it("na lista inteira, nenhuma sigla de imposto aparece fora de um bloco recolhido", () => {
    const html = board();
    expect(html).toContain("22011000");
    expect(withoutDetails(html)).not.toMatch(/NCM|CFOP|CSOSN|CEST|PIS|22011000/);
  });
});

describe("Produtos: resumo, aviso da contabilidade e abas", () => {
  it("resume em quatro cartões de número, cada um levando para a sua aba da lista", () => {
    const html = board();
    expect(statCard(html, "produtos do bar e do frigobar")?.slice(1)).toEqual(["neutral", "/gestao/fiscal/produtos#produtos-lista", "6"]);
    expect(statCard(html, "confirmado")?.slice(1)).toEqual(["ok", "/gestao/fiscal/produtos?situacao=confirmados#produtos-lista", "1"]);
    expect(statCard(html, "falta confirmar")?.slice(1)).toEqual(["warn", "/gestao/fiscal/produtos?situacao=pendentes#produtos-lista", "4"]);
    expect(statCard(html, "bloqueado")?.slice(1)).toEqual(["bad", "/gestao/fiscal/produtos?situacao=bloqueados#produtos-lista", "1"]);
    // O resumo vem antes do aviso, e o aviso antes da lista.
    expect(html.indexOf("falta confirmar")).toBeLessThan(html.indexOf("aguarda a contabilidade"));
    expect(html.indexOf("aguarda a contabilidade")).toBeLessThan(html.indexOf('id="produtos-lista"'));
  });

  it("sem nada pendente nem bloqueado, esses cartões ficam verdes", () => {
    const html = board({ views: views.filter(view => view.state === "approved") });
    expect(statCard(html, "falta confirmar")?.[1]).toBe("ok");
    expect(statCard(html, "bloqueados")?.[1]).toBe("ok");
  });

  it("avisa, numa faixa só, quais linhas da planilha aguardam a contabilidade", () => {
    const html = board();
    expect(html).toMatch(/role="note"[^>]*>.*<strong>1 linha da planilha aguarda a contabilidade<\/strong><p>Caipirinha\. Nota de consumo com produto ligado a ela fica bloqueada/);
    const many = board({ catalog: [...catalog, ...Array.from({ length: 7 }, (_, index) => line(40 + index, "Frigobar", `Item ${index + 1}`, true))] });
    expect(many).toContain("8 linhas da planilha aguardam a contabilidade");
    expect(many).toContain("Item 5 e mais 2. Nota de consumo com produto ligado a uma delas");
    expect(board({ catalog: catalog.filter(item => !item.pending) })).not.toContain("a contabilidade</strong>");
  });

  it("filtra por situação em abas que são links, com a contagem de cada uma e só a atual marcada", () => {
    const html = board({ filter: "pendentes" });
    const nav = /<nav[^>]*aria-label="Situação dos produtos"[^>]*>(.*?)<\/nav>/.exec(html)?.[1] ?? "";
    expect(nav.match(/<a /g)).toHaveLength(4);
    expect(nav).toMatch(/href="\/gestao\/fiscal\/produtos"[^>]*>Todos<span[^>]*>6<\/span>/);
    expect(nav).toMatch(/aria-current="page"[^>]*href="\/gestao\/fiscal\/produtos\?situacao=pendentes"[^>]*>Falta confirmar<span[^>]*>4<\/span>/);
    expect(nav).toMatch(/situacao=confirmados"[^>]*>Confirmados<span[^>]*>1<\/span>/);
    expect(nav).toMatch(/situacao=bloqueados"[^>]*>Bloqueados<span[^>]*>1<\/span>/);
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    // Só os que faltam confirmar ficam na lista.
    expect(rowOf(html, "Água sem gás 500 ml")).not.toBe("");
    expect(rowOf(html, "Drinque antigo")).not.toBe("");
    expect(rowOf(html, "Cerveja long neck")).toBe("");
    expect(rowOf(html, "Caipirinha")).toBe("");
  });

  it("o filtro vem do endereço e qualquer valor estranho mostra todos", () => {
    const expected: Array<[string | null | undefined, ProductFilter]> = [["pendentes", "pendentes"], ["confirmados", "confirmados"],
      ["bloqueados", "bloqueados"], ["todos", "todos"], [null, "todos"], [undefined, "todos"], ["<script>", "todos"]];
    for (const [param, filter] of expected) expect(productFilterFromParam(param)).toBe(filter);
    expect(productFilterHref("/gestao/fiscal/produtos", "todos")).toBe("/gestao/fiscal/produtos");
    expect(productFilterHref("/gestao/fiscal/produtos", "bloqueados")).toBe("/gestao/fiscal/produtos?situacao=bloqueados");
  });

  it("aba sem nenhum produto explica e oferece voltar para todos", () => {
    const html = board({ views: views.filter(view => view.state === "approved"), filter: "bloqueados" });
    expect(html).toContain("Nenhum produto nesta aba");
    expect(html).toMatch(/<a [^>]*href="\/gestao\/fiscal\/produtos"[^>]*>Ver todos os produtos<\/a>/);
    expect(html).not.toContain("<table");
    expect(board({ views: [] })).toContain("Nenhum produto cadastrado");
  });
});

describe("Produtos: abas dentro do cartão da lista", () => {
  it("as abas são a primeira faixa do cartão e os grupos (Frigobar, Bar) ficam no mesmo cartão, abaixo delas", () => {
    const html = board();
    const card = html.indexOf('data-padded="false"><nav');
    expect(card).toBeGreaterThan(-1);
    expect(html.slice(card)).toMatch(/^data-padded="false"><nav class="[^"]*" data-variant="line" aria-label="Situação dos produtos"/);
    // Um cartão só para a lista: nenhum outro cartão começa depois das abas.
    expect(html.slice(card + 1).includes('data-padded=')).toBe(false);
  });
});

describe("Produtos: lista agrupada e linha de cada produto", () => {
  it("agrupa em Frigobar e Bar da piscina, nessa ordem, com a contagem de cada grupo", () => {
    const html = board();
    expect(html).toMatch(/<h3>Frigobar<\/h3><span>2 produtos<\/span>/);
    expect(html).toMatch(/<h3>Bar da piscina<\/h3><span>4 produtos<\/span>/);
    expect(html.indexOf("<h3>Frigobar</h3>")).toBeLessThan(html.indexOf("<h3>Bar da piscina</h3>"));
    expect(html).toContain("<caption>Produtos: Frigobar</caption>");
    expect(html.match(/<table/g)).toHaveLength(2);
    expect(html.match(/<tr/g)).toHaveLength(2 + 6);
  });

  it("sugestão de nome igual: mostra a linha sugerida, o selo Falta confirmar e os botões Confirmar e Trocar linha", () => {
    const row = rowOf(board(), "Água sem gás 500 ml");
    expect(row).toMatch(/<small>R\$\s8,00<\/small>/);
    expect(row).toContain("Sugestão · nome igual");
    expect(row).toMatch(/data-tone="warn"[^>]*title="Sem confirmação, a nota de consumo com este produto não sai"[^>]*>Falta confirmar/);
    expect(row).toMatch(/role="group" aria-label="Ações de Água sem gás 500 ml"/);
    expect(row).toMatch(/<button[^>]*data-variant="primary"[^>]*>.*Confirmar<\/button><button[^>]*data-variant="quiet"[^>]*>Trocar linha<\/button>/);
    expect(row).not.toContain("Remover vínculo");
    expect(row).not.toContain("<select");
  });

  it("sugestão de nome só parecido não entra na confirmação em lote e diz que é parecido", () => {
    const html = board();
    const row = rowOf(html, "Batata frita porção");
    expect(row).toContain("Sugestão · nome parecido");
    expect(row).toContain("Porção de batata");
    expect(row).toContain("fora do cardápio hoje");
    expect(html).toMatch(/<button[^>]*data-variant="primary"[^>]*>.*Confirmar todos de nome igual \(1\)<\/button>/);
  });

  it("confirmado: selo com quem confirmou e quando, e as ações Trocar linha e Remover vínculo (perigo discreto)", () => {
    const row = rowOf(board(), "Cerveja long neck");
    expect(row).toMatch(/data-tone="ok"[^>]*>Confirmado/);
    expect(row).toContain("<small>por Ana em 12/11/2026</small>");
    expect(row).not.toContain("Sugestão");
    expect(row).toMatch(/<button[^>]*data-variant="quiet"[^>]*>Trocar linha<\/button><button[^>]*data-variant="danger"[^>]*>Remover vínculo<\/button>/);
    expect(row).not.toMatch(/>Confirmar<\/button>/);
    expect(confirmationNote({ actor: null, updatedAt: "2026-11-12T15:00:00Z" })).toBe("em 12/11/2026");
    expect(confirmationNote({ actor: "Ana", updatedAt: null })).toBe("por Ana");
    expect(confirmationNote(null)).toBe("");
  });

  it("bloqueado: selo vermelho e a explicação de que a linha está com a contabilidade", () => {
    const row = rowOf(board(), "Caipirinha");
    expect(row).toMatch(/data-tone="bad"[^>]*>Bloqueado/);
    expect(row).toContain("Confirmado por Ana em 12/11/2026, mas a linha ainda está com a contabilidade.");
    expect(row).toContain("Remover vínculo");
    expect(productStatus("blocked").description).toContain("não sai");
  });

  it("sem sugestão pede a escolha; vínculo com linha que sumiu da planilha pede para escolher de novo", () => {
    const html = board();
    const none = rowOf(html, "Suco de laranja natural");
    expect(none).toContain("Sem preço cadastrado");
    expect(none).toContain("Sem sugestão pelo nome. Escolha a linha da planilha.");
    expect(none).toMatch(/<button[^>]*data-variant="secondary"[^>]*>Escolher linha<\/button>/);
    expect(none).not.toMatch(/>Confirmar<\/button>|Remover vínculo/);
    const stale = rowOf(html, "Drinque antigo");
    expect(stale).toContain("A linha confirmada não existe mais na planilha. Escolha outra.");
    expect(stale).toMatch(/>Falta confirmar/);
    expect(stale).toMatch(/<button[^>]*>Escolher de novo<\/button><button[^>]*data-variant="danger"[^>]*>Remover vínculo<\/button>/);
  });

  it("Trocar linha abre a escolha na própria linha: as linhas do mesmo grupo primeiro, e só salva depois de escolher", () => {
    const key = views.find(view => view.product.productId === "cerveja")!.key;
    const open = rowOf(board({ editing: key }), "Cerveja long neck");
    expect(open).toMatch(/<select[^>]*aria-label="Escolher a linha da planilha para Cerveja long neck"/);
    const options = [...open.matchAll(/<option value="(\d*)"[^>]*>([^<]+)<\/option>/g)].map(match => match[2]);
    expect(options).toEqual(["Escolher a linha…", "Frigobar · Água sem gás 500 ml", "Frigobar · Cerveja long neck",
      "Bar da piscina · Caipirinha (aguardando a contabilidade)", "Bar da piscina · Porção de batata"]);
    expect(open).toContain("Hoje: Cerveja long neck");
    expect(open).toMatch(/<button[^>]*disabled=""[^>]*>Salvar a troca<\/button><button[^>]*>Cancelar<\/button>/);
    expect(open).not.toContain("Remover vínculo");

    const chosen = rowOf(board({ editing: key, choices: { [key]: "7" } }), "Cerveja long neck");
    expect(chosen).toMatch(/<option value="7" selected="">/);
    expect(chosen).not.toMatch(/<button[^>]*disabled=""[^>]*>Salvar a troca/);
    expect(chosen).toContain("Códigos de imposto desta linha");
    // Escolher uma linha que a contabilidade ainda não fechou avisa, antes de salvar, que isso bloqueia a nota.
    const pending = rowOf(board({ editing: key, choices: { [key]: "20" } }), "Cerveja long neck");
    expect(pending).toContain("Aguardando a contabilidade: bloqueia a nota");
  });

  it("enquanto grava, os botões esperam e a linha diz que está salvando", () => {
    const key = views.find(view => view.product.productId === "agua")!.key;
    const html = board({ working: key });
    expect(rowOf(html, "Água sem gás 500 ml")).toMatch(/<button[^>]*disabled=""[^>]*>.*Salvando…<\/button>/);
    expect(rowOf(html, "Cerveja long neck")).toMatch(/<button[^>]*disabled=""[^>]*>Trocar linha<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Confirmar todos de nome igual \(1\)<\/button>/);
    expect(board({ working: "bulk" })).toContain("Confirmando…");
  });

  it("quem só consulta vê tudo, sem nenhum botão de gravar e sem a coluna de ações", () => {
    const html = board({ canWrite: false });
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Ações");
    expect(html).toContain("Falta confirmar");
    expect(rowOf(html, "Cerveja long neck")).toContain("por Ana em 12/11/2026");
  });

  it("mostra o resultado da última gravação na faixa de aviso (erro interrompe o leitor de tela)", () => {
    expect(board({ feedback: { tone: "ok", text: "“Água sem gás 500 ml” confirmado." } })).toMatch(/data-tone="ok" role="status".*“Água sem gás 500 ml” confirmado\./);
    expect(board({ feedback: { tone: "bad", text: "A situação mudou enquanto você olhava." } })).toMatch(/data-tone="bad" role="alert"/);
  });
});

describe("Produtos: carregando e planilha da contabilidade", () => {
  it("antes de os produtos chegarem mostra o esqueleto, com a frase para leitor de tela", () => {
    const html = renderToStaticMarkup(<ProductLinksPanel catalog={catalog} catalogVersion="2026-11-01" canWrite />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Buscando os produtos do frigobar e do bar…");
    expect(html).not.toContain("<table");
  });

  it("a planilha lista cada linha por seção, com a situação, os códigos e a observação da contabilidade", () => {
    const html = renderToStaticMarkup(<CatalogSheet catalog={catalog} />);
    expect(html).toMatch(/<h3>Frigobar<\/h3><span>2 linhas<\/span>/);
    expect(html).toMatch(/<h3>Bar da piscina<\/h3><span>2 linhas<\/span>/);
    expect(html).toMatch(/UN · preço de referência R\$\s8,00/);
    expect(html.match(/Informado pela contabilidade/g)).toHaveLength(3);
    const pending = rowOf(html, "Caipirinha");
    expect(pending).toMatch(/data-tone="bad"[^>]*>Aguardando a contabilidade/);
    expect(pending).toContain("a definir");
    expect(pending).toContain("Aguardando a classificação sintética");
  });
});
