import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NOTE_STATE_LABELS, NOTE_STATE_TONES, type NoteState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { fiscalSections } from "../fiscal-sections";
import {
  ActionBar, Button, ButtonLink, Card, DataCell, DataRow, DataTable, Disclosure, EmptyState, Field, FilterBar, FiscalPage,
  ICON_NAMES, Icon, IconButton, InlineNotice, KeyValueGrid, LinkCard, LinkGrid, Pagination, Section, SectionSwitcher, Skeleton,
  StatCard, StatGrid, StatusPill, Tabs, TextLink, Toolbar, kitTone,
} from "./index";

const html = renderToStaticMarkup;
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const css = readFileSync(path.resolve(__dirname, "fiscal-kit.module.css"), "utf8");
const legacyCss = readFileSync(path.resolve(__dirname, "..", "fiscal.module.css"), "utf8");

describe("FiscalPage: cabeçalho enxuto, sem navegação duplicada", () => {
  it("mostra trilha, título, frase e ações, e liga os tokens de cor da área", () => {
    const out = html(<FiscalPage title="Notas emitidas" lead="Consulte e baixe as notas." actions={<Button variant="primary">Emitir</Button>}><p>conteúdo</p></FiscalPage>);
    expect(count(out, /<h1/g)).toBe(1);
    expect(out).toMatch(/<h1[^>]*>Notas emitidas<\/h1>/);
    expect(out).toMatch(/<nav aria-label="Você está em"><ol[^>]*><li><a[^>]*href="\/gestao\/fiscal"[^>]*>Fiscal<\/a><\/li><\/ol><\/nav>/);
    expect(out).toContain("Consulte e baixe as notas.");
    expect(out).toMatch(/<button[^>]*data-variant="primary"[^>]*>Emitir<\/button>/);
    expect(out).toContain("<p>conteúdo</p>");
    // A classe .tokens da folha da área (onde moram as variáveis --f-*) e a .page do kit, no mesmo elemento.
    expect(out).toMatch(/^<div class="[^"]*tokens[^"]*page[^"]*"/);
    // Um menu só: o cabeçalho não lista as seções.
    for (const section of fiscalSections.filter(item => item.label !== "Notas emitidas")) expect(out).not.toContain(section.label);
  });

  it("na Visão geral a trilha não é link; carregando, avisa com aria-busy", () => {
    const out = html(<FiscalPage title="Visão geral" trail={[{ label: "Fiscal" }]} busy />);
    expect(out).toContain("<li>Fiscal</li>");
    expect(out).toContain('aria-busy="true"');
    expect(html(<FiscalPage title="Produtos" />)).not.toContain("aria-busy");
  });
});

describe("SectionSwitcher: seletor de seção só para tela pequena", () => {
  it("lista as seis seções e marca só a atual", () => {
    const out = html(<SectionSwitcher active="received" />);
    for (const section of fiscalSections) expect(out).toContain(`>${section.label}</a>`);
    expect(count(out, /<a /g)).toBe(6);
    expect(count(out, /aria-current="page"/g)).toBe(1);
    expect(out).toMatch(/<a [^>]*aria-current="page"[^>]*href="\/gestao\/fiscal\/recebidas"/);
    expect(out).toContain('aria-label="Seções da área fiscal"');
    expect(out).not.toMatch(/\b0[1-6]\b/);
  });

  it("no computador o CSS não desenha nada; só aparece abaixo da largura em que o menu lateral vira gaveta", () => {
    const [desktop, small] = css.split("@media (max-width: 1023.98px)");
    expect(desktop).toMatch(/\.switcher \{ display: none; \}/);
    expect(small.slice(0, 200)).toMatch(/\.switcher \{ display: flex;/);
    expect(count(css, /\.switcher \{ display: none; \}/g)).toBe(1);
  });
});

describe("tokens: o kit usa os da área, sem paleta nova", () => {
  it("toda variável de cor usada existe em fiscal.module.css e o kit não declara nenhuma", () => {
    const used = new Set(css.match(/var\((--[a-z0-9-]+)/g)?.map(item => item.slice(4)));
    expect(used.size).toBeGreaterThan(10);
    for (const name of used) expect(legacyCss, name).toContain(`${name}:`);
    expect(css).not.toMatch(/^\s*--[a-z0-9-]+\s*:/m);
  });
});

describe("Section e Card", () => {
  it("título liga o bloco (aria-labelledby), com descrição e ações; cartão por padrão", () => {
    const out = html(<Section title="Este mês" description="Notas do mês." actions={<Button>Ver</Button>} id="mes"><p>x</p></Section>);
    expect(out).toMatch(/<section[^>]*aria-labelledby="mes"/);
    expect(out).toMatch(/<h2[^>]*id="mes"[^>]*>Este mês<\/h2>/);
    expect(out).toContain("Notas do mês.");
    expect(out).toMatch(/data-padded="true"[^>]*><p>x<\/p>/);
  });

  it("sem id informado gera um, e 'plain' não põe cartão", () => {
    const out = html(<Section title="Precisa de atenção" surface="plain"><p>x</p></Section>);
    const id = /aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`id="${id}"`);
    expect(out).not.toContain("data-padded");
    expect(html(<Card padded={false}>y</Card>)).toContain('data-padded="false"');
  });
});

describe("StatCard", () => {
  it("com endereço vira link inteiro, com valor, rótulo, apoio e convite", () => {
    const out = html(<StatGrid><StatCard value="3" label="reservas sem nota de hospedagem" hint="Últimos 60 dias" tone="warn" href="/gestao/fiscal/emissao?falta=hospedagem" action="Emitir" /></StatGrid>);
    expect(out).toMatch(/<a [^>]*data-tone="warn"[^>]*href="\/gestao\/fiscal\/emissao\?falta=hospedagem"/);
    expect(out.indexOf(">3<")).toBeLessThan(out.indexOf("reservas sem nota de hospedagem"));
    expect(out).toContain("Últimos 60 dias");
    expect(out).toContain("Emitir");
  });

  it("sem endereço é um bloco, sem convite; aceita os tons dos selos de nota", () => {
    const out = html(<StatCard value="R$ 1.200,00" label="emitidos em notas" tone="success" action="Ver" size="compact" />);
    expect(out).toMatch(/^<div [^>]*data-tone="ok"[^>]*data-size="compact"/);
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("Ver");
  });
});

describe("LinkCard", () => {
  it("é um item de lista com link, título e frase", () => {
    const out = html(<LinkGrid><LinkCard href="/gestao/fiscal/emissao" title="Nota de hospedagem">Para reservas encerradas.</LinkCard></LinkGrid>);
    expect(out).toMatch(/^<ul[^>]*><li><a [^>]*href="\/gestao\/fiscal\/emissao"[^>]*><strong>Nota de hospedagem<\/strong><span>Para reservas encerradas\.<\/span>/);
  });
});

describe("Toolbar, FilterBar e Field", () => {
  it("a barra de filtros é um formulário GET com os campos, o que precisa continuar na URL, Filtrar e Limpar", () => {
    const out = html(<FilterBar action="/gestao/fiscal/recebidas" label="Filtrar notas recebidas" keep={{ aba: "nfe", pagina: undefined }} clearHref="/gestao/fiscal/recebidas?aba=nfe">
      <Field label="Fornecedor" hint="opcional" grow><input name="q" /></Field>
    </FilterBar>);
    const form = /^<form [^>]*>/.exec(out)?.[0] ?? "";
    for (const attribute of ['method="get"', 'action="/gestao/fiscal/recebidas"', 'role="search"', 'aria-label="Filtrar notas recebidas"']) expect(form).toContain(attribute);
    expect(out).toContain('<input type="hidden" name="aba" value="nfe"/>');
    expect(out).not.toContain('name="pagina"');
    expect(out).toMatch(/<label[^>]*data-grow="true"[^>]*><span>Fornecedor<span[^>]*> · opcional<\/span><\/span><input name="q"\/><\/label>/);
    expect(out).toMatch(/<button type="submit"[^>]*>Filtrar<\/button>/);
    expect(out).toMatch(/<a [^>]*href="\/gestao\/fiscal\/recebidas\?aba=nfe"[^>]*>Limpar<\/a>/);
  });

  it("a barra de ferramentas separa texto e ações", () => {
    const out = html(<Toolbar inset actions={<Button>Baixar</Button>}>12 notas</Toolbar>);
    expect(out).toContain("12 notas");
    expect(out).toContain('data-inset="true"');
    expect(out.indexOf("12 notas")).toBeLessThan(out.indexOf("Baixar"));
  });
});

describe("Tabs", () => {
  const items = [
    { key: "nfe", label: "Compras", href: "/gestao/fiscal/recebidas?aba=nfe", count: 1234 },
    { key: "cte", label: "Fretes", href: "/gestao/fiscal/recebidas?aba=cte", count: 0 },
    { key: "nfce", label: "Cupons", href: "/gestao/fiscal/recebidas?aba=nfce" },
  ];

  it("são links; só a aba atual leva aria-current, e o contador é opcional", () => {
    const out = html(<Tabs label="Tipo de nota recebida" items={items} active="cte" />);
    expect(out).toMatch(/^<nav [^>]*data-variant="line"[^>]*aria-label="Tipo de nota recebida"/);
    expect(count(out, /<a /g)).toBe(3);
    expect(count(out, /aria-current="page"/g)).toBe(1);
    expect(out).toMatch(/<a [^>]*aria-current="page"[^>]*href="\/gestao\/fiscal\/recebidas\?aba=cte"/);
    expect(out).toMatch(/Compras<span[^>]*>1\.234<\/span>/);
    expect(out).toMatch(/Fretes<span[^>]*>0<\/span>/);
    expect(out).toMatch(/>Cupons<\/a>/);
    expect(out).not.toContain('role="tab"');
  });

  it("aceita o estilo de pílula; aba desconhecida não marca nenhuma", () => {
    const out = html(<Tabs label="Ambiente" items={items} active="x" variant="pill" />);
    expect(out).toContain('data-variant="pill"');
    expect(out).not.toContain("aria-current");
  });
});

describe("DataTable", () => {
  const table = <DataTable caption="Notas emitidas em novembro" columns={[{ label: "Data" }, { label: "Valor", numeric: true }, { label: "Ações", hidden: true }]}>
    <DataRow muted>
      <DataCell label="Data" primary>10/11/2026</DataCell>
      <DataCell label="Valor" numeric>R$ 100,00</DataCell>
      <DataCell actions><ActionBar align="end"><IconButton icon="download" label="Baixar XML" /></ActionBar></DataCell>
    </DataRow>
  </DataTable>;

  it("tem legenda, cabeçalhos de coluna e o cabeçalho de ações só para leitor de tela", () => {
    const out = html(table);
    expect(out).toContain("<caption>Notas emitidas em novembro</caption>");
    expect(count(out, /<th scope="col"/g)).toBe(3);
    expect(out).toMatch(/<th scope="col" data-numeric="true">Valor<\/th>/);
    expect(out).toMatch(/<th scope="col"><span class="[^"]+">Ações<\/span><\/th>/);
    expect(out).toContain('<tr data-muted="true">');
  });

  it("cada célula leva o nome da coluna em data-label, que vira o rótulo do cartão no celular", () => {
    const out = html(table);
    expect(out).toMatch(/<td data-label="Data" data-full="true" data-primary="true"><div>10\/11\/2026<\/div><\/td>/);
    expect(out).toMatch(/<td data-label="Valor" data-numeric="true"><div>R\$ 100,00<\/div><\/td>/);
    expect(out).toMatch(/<td data-label="" data-actions="true">/);
    const small = css.slice(css.indexOf("@media (max-width: 760px)"));
    expect(small).toMatch(/\.table td::before \{ content: attr\(data-label\);/);
    expect(small).toMatch(/\.table, \.table tbody, \.table td \{ display: block; \}/);
    // No cartão, a célula que identifica a linha vem primeiro.
    expect(small).toMatch(/\.table td\[data-primary="true"\] \{ order: -1;/);
  });

  it("a paginação some com uma página só e mostra só os botões que fazem sentido", () => {
    const href = (page: number) => `/gestao/fiscal/emitidas?pagina=${page}`;
    expect(html(<Pagination page={1} pageCount={1} href={href} label="Páginas" />)).toBe("");
    const first = html(<Pagination page={1} pageCount={3} href={href} label="Páginas das notas" />);
    expect(first).toContain("Página 1 de 3");
    expect(first).toContain('aria-label="Páginas das notas"');
    expect(first).not.toContain("Anterior");
    expect(first).toMatch(/href="\/gestao\/fiscal\/emitidas\?pagina=2"[^>]*>Próxima/);
    const last = html(<Pagination page={3} pageCount={3} href={href} label="Páginas" />);
    expect(last).toContain("Anterior");
    expect(last).not.toContain("Próxima");
  });
});

describe("StatusPill", () => {
  it("usa o nome e a cor do contrato das notas para cada estado", () => {
    for (const state of Object.keys(NOTE_STATE_LABELS) as NoteState[]) {
      const out = html(<StatusPill state={state} />);
      expect(out, state).toContain(`>${NOTE_STATE_LABELS[state]}<`);
      expect(out, state).toContain(`data-tone="${kitTone(NOTE_STATE_TONES[state])}"`);
    }
    expect(html(<StatusPill state="issued" />)).toContain('data-tone="ok"');
    expect(html(<StatusPill state="rejected" />)).toContain('data-tone="bad"');
  });

  it("nota de teste nunca fica verde e ganha a marca de teste; estado desconhecido nunca vira Emitida", () => {
    const test = html(<StatusPill state="test" tone="success" />);
    expect(test).toContain(">Teste<");
    expect(test).toContain('data-tone="neutral"');
    expect(test).toContain('data-test="true"');
    const unknown = html(<StatusPill state="qualquer-coisa" />);
    expect(unknown).not.toContain("Emitida");
    expect(unknown).toContain('data-tone="neutral"');
  });

  it("aceita complemento, troca de cor e frase por extenso para leitor de tela", () => {
    const out = html(<StatusPill state="issued" suffix="conferir diferença" tone="pending" description="Nota de hospedagem emitida com valor diferente" />);
    expect(out).toContain("Emitida · conferir diferença");
    expect(out).toContain('data-tone="warn"');
    expect(out).toContain('title="Nota de hospedagem emitida com valor diferente"');
    expect(out).toMatch(/<span class="[^"]+">: Nota de hospedagem emitida com valor diferente<\/span>/);
  });

  it("serve para selo livre, com texto e tom da página", () => {
    const out = html(<StatusPill tone="ok" plain>Atualizado</StatusPill>);
    expect(out).toMatch(/data-tone="ok"[^>]*data-plain="true"[^>]*>Atualizado<\/span>/);
    expect(html(<StatusPill>Desligada</StatusPill>)).toContain('data-tone="neutral"');
  });
});

describe("botões e barra de ações", () => {
  it("o botão é type=button por padrão e carrega a variante; perigo é variante própria", () => {
    expect(html(<Button>Consultar</Button>)).toMatch(/^<button type="button"[^>]*data-variant="quiet"[^>]*data-size="md"[^>]*>Consultar<\/button>$/);
    expect(html(<Button variant="danger" size="sm" disabled>Cancelar nota</Button>)).toMatch(/data-variant="danger"[^>]*data-size="sm"[^>]*disabled=""/);
    expect(html(<Button variant="primary" icon="plus" type="submit">Emitir</Button>)).toMatch(/^<button type="submit"[^>]*data-variant="primary"[^>]*><svg[^>]*aria-hidden="true"/);
  });

  it("link com cara de botão: página do sistema, arquivo para baixar e endereço de fora", () => {
    const page = html(<ButtonLink href="/gestao/fiscal/situacao" variant="secondary">Situação</ButtonLink>);
    expect(page).toMatch(/^<a [^>]*href="\/gestao\/fiscal\/situacao"[^>]*>Situação<\/a>$/);
    expect(page).toContain('data-variant="secondary"');
    const file = html(<ButtonLink href="/gestao/api/fiscal/x/xml" download="nota.xml" icon="download">Baixar XML</ButtonLink>);
    expect(file).toMatch(/^<a href="\/gestao\/api\/fiscal\/x\/xml" download="nota\.xml"/);
    const outside = html(<ButtonLink href="https://www.nfse.gov.br" external>Portal</ButtonLink>);
    expect(outside).toContain('target="_blank"');
    expect(outside).toContain('rel="noopener noreferrer"');
  });

  it("botão só com ícone sempre tem nome para leitor de tela", () => {
    const out = html(<IconButton icon="file" label="Ver PDF" variant="secondary" />);
    expect(out).toMatch(/^<button type="button"[^>]*data-variant="secondary"[^>]*aria-label="Ver PDF"[^>]*title="Ver PDF"/);
    expect(out).toContain('aria-hidden="true"');
    expect(html(<IconButton icon="download" label="Baixar XML" href="/gestao/api/x" download />)).toMatch(/^<a href="\/gestao\/api\/x" download=""[^>]*aria-label="Baixar XML"/);
    expect(html(<IconButton icon="eye" label="Abrir reserva" href="/gestao/reservas/ABC" />)).toMatch(/^<a [^>]*aria-label="Abrir reserva"[^>]*href="\/gestao\/reservas\/ABC"/);
  });

  it("a barra de ações alinha e, com nome, vira um grupo", () => {
    expect(html(<ActionBar align="end" label="Ações da nota 12"><Button>PDF</Button></ActionBar>)).toMatch(/^<div [^>]*data-align="end"[^>]*role="group"[^>]*aria-label="Ações da nota 12"/);
    expect(html(<ActionBar><Button>PDF</Button></ActionBar>)).not.toContain("role=");
    expect(html(<TextLink href="/gestao/fiscal/situacao">Situação</TextLink>)).toMatch(/^<a [^>]*href="\/gestao\/fiscal\/situacao"[^>]*>Situação<\/a>$/);
  });

  it("todo ícone do kit desenha e é decorativo", () => {
    expect(ICON_NAMES.length).toBeGreaterThan(8);
    for (const name of ICON_NAMES) expect(html(<Icon name={name} />), name).toMatch(/^<svg [^>]*aria-hidden="true"[^>]*><path d="[^"]+"><\/path><\/svg>$/);
  });
});

describe("EmptyState, InlineNotice e Skeleton", () => {
  it("estado vazio: título, frase e saída; erro interrompe o leitor de tela", () => {
    const empty = html(<EmptyState title="Nenhum cupom lançado" action={<ButtonLink href="/compras">Lançar compra</ButtonLink>}>Os cupons aparecem aqui depois de lançados em Compras.</EmptyState>);
    expect(empty).toMatch(/^<div [^>]*data-tone="neutral"[^>]*role="status"/);
    expect(empty).toContain("Nenhum cupom lançado");
    expect(empty).toContain("Os cupons aparecem aqui depois de lançados em Compras.");
    expect(empty).toMatch(/<a [^>]*href="\/compras"[^>]*>Lançar compra<\/a>/);
    expect(html(<EmptyState title="Não foi possível carregar" tone="bad" />)).toMatch(/data-tone="bad"[^>]*role="alert"/);
  });

  it("aviso: info por padrão; atenção e sucesso são status; erro é alerta; a página pode escolher o papel", () => {
    expect(html(<InlineNotice title="A SEFAZ não envia cupons de compras">Aqui aparecem os cupons lançados em Compras.</InlineNotice>)).toMatch(/^<div [^>]*data-tone="info"[^>]*role="status"/);
    expect(html(<InlineNotice tone="warn" title="Atenção" />)).toMatch(/data-tone="warn"[^>]*role="status"/);
    expect(html(<InlineNotice tone="success" title="Feito" />)).toMatch(/data-tone="ok"[^>]*role="status"/);
    expect(html(<InlineNotice tone="bad" title="Falhou" />)).toMatch(/data-tone="bad"[^>]*role="alert"/);
    expect(html(<InlineNotice tone="bad" role="note" title="Falhou" />)).toContain('role="note"');
    const withAction = html(<InlineNotice tone="warn" title="Certificado" action={<Button>Abrir</Button>}>Vence em 5 dias.</InlineNotice>);
    expect(withAction).toContain("<strong>Certificado</strong><p>Vence em 5 dias.</p>");
    expect(withAction).toContain(">Abrir</button>");
  });

  it("esqueleto: o leitor de tela ouve só a frase; as barras são decorativas", () => {
    const out = html(<Skeleton label="Carregando as notas…" variant="cards" count={3} />);
    expect(out).toMatch(/^<div role="status" aria-busy="true"><span class="[^"]+">Carregando as notas…<\/span><div [^>]*data-variant="cards"[^>]*aria-hidden="true">/);
    expect(count(out, /<span><\/span>/g)).toBe(3);
    expect(count(html(<Skeleton />), /<span><\/span>/g)).toBe(4);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.skeleton span \{ animation: none; \}/);
  });
});

describe("KeyValueGrid e Disclosure", () => {
  it("é uma lista de definição: rótulo, valor e apoio, em grade ou em linhas", () => {
    const out = html(<KeyValueGrid columns={3} items={[{ label: "Fretes", value: "Atualizado", hint: "há 2 horas" }, { label: "Compras", value: <StatusPill tone="warn">Atrasado</StatusPill> }]} />);
    expect(out).toMatch(/^<dl [^>]*data-layout="grid"[^>]*data-columns="3"/);
    expect(out).toContain("<dt>Fretes</dt><dd>Atualizado<small>há 2 horas</small></dd>");
    expect(out).toMatch(/<dt>Compras<\/dt><dd><span [^>]*data-tone="warn"[^>]*>Atrasado<\/span><\/dd>/);
    expect(html(<KeyValueGrid layout="rows" items={[]} />)).toMatch(/data-layout="rows"/);
  });

  it("os detalhes técnicos ficam recolhidos por padrão", () => {
    const closed = html(<Disclosure>Protocolo 123</Disclosure>);
    expect(closed).toMatch(/^<details class="[^"]+"><summary>Detalhes técnicos<\/summary>/);
    expect(closed).toContain("Protocolo 123");
    expect(html(<Disclosure summary="Meses importados" open standalone>x</Disclosure>)).toMatch(/<details [^>]*open=""[^>]*data-standalone="true"[^>]*><summary>Meses importados<\/summary>/);
  });
});

describe("acessibilidade do CSS", () => {
  it("tudo que recebe foco tem contorno visível", () => {
    for (const selector of [".trail a", ".switcher a", "a.stat", ".linkCard", ".tabs a", ".button", ".iconButton", ".textLink", ".disclosure > summary"]) {
      expect(css, selector).toContain(`${selector}:focus-visible`);
    }
    expect(css).toMatch(/\.field input:focus-visible[^{]*\{ outline:/);
  });
});
