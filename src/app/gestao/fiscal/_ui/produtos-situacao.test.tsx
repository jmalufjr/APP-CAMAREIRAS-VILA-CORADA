import { readFileSync } from "node:fs";
import path from "node:path";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InlineNotice, Tabs } from "./index";
import { ConfirmDialog, InstantTabs } from "./produtos-situacao-client";
import { Meter, NoticeBlock, NoticeList, ResultList, SwitchItem, SwitchList } from "./produtos-situacao-pieces";

const html = renderToStaticMarkup;
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const read = (...parts: string[]) => readFileSync(path.resolve(__dirname, ...parts), "utf8");
const legacyCss = read("..", "fiscal.module.css");
const sheets = {
  "_ui/produtos-situacao.module.css": read("produtos-situacao.module.css"),
  "produtos/produtos.module.css": read("..", "produtos", "produtos.module.css"),
  "situacao/situacao.module.css": read("..", "situacao", "situacao.module.css"),
};

describe("folhas de Produtos e Situação: só os tokens da área", () => {
  it.each(Object.entries(sheets))("%s não cria cor nem variável", (_name, css) => {
    const used = new Set(css.match(/var\((--[a-z0-9-]+)/g)?.map(item => item.slice(4)));
    expect(used.size).toBeGreaterThan(3);
    for (const name of used) expect(legacyCss, name).toContain(`${name}:`);
    expect(css).not.toMatch(/^\s*--[a-z0-9-]+\s*:/m);
    // Fora dos comentários, a única cor escrita por extenso é o branco; o resto são tokens (e o véu das janelas em rgba).
    const colors = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/#[0-9a-f]{3,8}\b/gi) ?? [];
    expect(colors.filter(color => color.toLowerCase() !== "#fff")).toEqual([]);
  });

  it("tem foco visível no que recebe foco e respeita quem pede menos movimento", () => {
    expect(sheets["produtos/produtos.module.css"]).toMatch(/\.codeDetails > summary:focus-visible \{ outline: 3px solid var\(--f-gold\)/);
    expect(sheets["_ui/produtos-situacao.module.css"]).toMatch(/prefers-reduced-motion: reduce[^}]*\{\s*\.meter span \{ transition: none; \}/);
  });
});

describe("NoticeBlock: a faixa de aviso do kit com conteúdo em bloco", () => {
  it("tem a mesma moldura do InlineNotice e aceita lista (que não pode ir dentro de parágrafo)", () => {
    const inline = html(<InlineNotice tone="warn" title="Atenção">Uma frase.</InlineNotice>);
    const block = html(<NoticeBlock tone="warn" title="2 pontos pedem atenção"><NoticeList items={["Falta o CNPJ.", "Falta a chave."]} /></NoticeBlock>);
    const outer = (text: string) => /^<div class="([^"]+)" data-tone="warn" role="status"/.exec(text)?.[1];
    expect(outer(block)).toBeTruthy();
    expect(outer(block)).toBe(outer(inline));
    expect(block).toContain("<strong>2 pontos pedem atenção</strong>");
    expect(block).toMatch(/<ul[^>]*><li>Falta o CNPJ\.<\/li><li>Falta a chave\.<\/li><\/ul>/);
    expect(block).not.toMatch(/<p[^>]*><ul/);
  });

  it("erro interrompe o leitor de tela; o papel pode ser trocado e os tons dos selos de nota são aceitos", () => {
    expect(html(<NoticeBlock tone="bad" title="Falhou" />)).toContain('role="alert"');
    expect(html(<NoticeBlock tone="danger" role="status" title="Falhou" id="aviso" />)).toMatch(/data-tone="bad" role="status" id="aviso"/);
    expect(html(<NoticeBlock title="Só um aviso" />)).toMatch(/data-tone="info" role="status"/);
  });

  it("ResultList mostra uma linha por serviço, com o tom de cada uma", () => {
    const out = html(<ResultList lines={[{ label: "Fretes (CT-e)", text: "Sem notas novas", tone: "ok" }, { label: "Notas de compra (NF-e)", text: "Não conseguiu atualizar", tone: "danger" }]} />);
    expect(out).toMatch(/<li data-tone="ok"><strong>Fretes \(CT-e\)<\/strong><span>Sem notas novas<\/span><\/li>/);
    expect(out).toMatch(/<li data-tone="bad"><strong>Notas de compra \(NF-e\)<\/strong>/);
  });
});

describe("SwitchItem: interruptor somente leitura", () => {
  it("escreve o estado ao lado do desenho, que é só decorativo, e não é um controle", () => {
    const out = html(<SwitchList label="O que está ligado">
      <SwitchItem title="Emitir nota de consumo" on onLabel="Ligada em teste">Nota do bar e do frigobar.</SwitchItem>
      <SwitchItem title="Buscar notas de compra" on={false}>Traz as notas de fornecedores.</SwitchItem>
    </SwitchList>);
    expect(out).toMatch(/^<ul[^>]*aria-label="O que está ligado"/);
    expect(count(out, /<li /g)).toBe(2);
    expect(out).toMatch(/<li[^>]*data-on="true"><span[^>]*aria-hidden="true"><\/span><strong[^>]*>Emitir nota de consumo<\/strong><span[^>]*>Ligada em teste<\/span><span[^>]*>Nota do bar e do frigobar\.<\/span><\/li>/);
    expect(out).toMatch(/<li[^>]*data-on="false">.*Buscar notas de compra.*>Desligada</);
    expect(out).not.toMatch(/<button|<input|role="switch"|tabindex/i);
  });
});

describe("Meter: barra de quanto resta", () => {
  it("diz o valor por extenso para leitor de tela e desenha a proporção", () => {
    const out = html(<Meter label="Prazo do certificado digital" value={73} max={365} valueText="73 dias restantes de 365" tone="ok" />);
    expect(out).toMatch(/role="meter" aria-label="Prazo do certificado digital" aria-valuemin="0" aria-valuemax="365" aria-valuenow="73" aria-valuetext="73 dias restantes de 365"/);
    expect(out).toContain('style="width:20%"');
    expect(out).toContain('data-tone="ok"');
  });

  it("pouco não parece nada, zero é zero e o valor nunca passa do total", () => {
    expect(html(<Meter label="x" value={1} max={365} valueText="1 dia" tone="warn" />)).toContain('style="width:2%"');
    expect(html(<Meter label="x" value={0} max={365} valueText="0 dias" tone="bad" />)).toContain('style="width:0%"');
    const over = html(<Meter label="x" value={900} max={365} valueText="900" />);
    expect(over).toContain('aria-valuenow="365"');
    expect(over).toContain('style="width:100%"');
    expect(html(<Meter label="x" value={5} max={0} valueText="5" />)).toContain('aria-valuemax="1"');
  });
});

describe("InstantTabs: as abas do kit, sem ir ao servidor", () => {
  const items = [
    { key: "todos", label: "Todos", href: "/gestao/fiscal/produtos", count: 12 },
    { key: "pendentes", label: "Falta confirmar", href: "/gestao/fiscal/produtos?situacao=pendentes", count: 3 },
  ];

  it("desenha o mesmo que Tabs: links com endereço, a atual com aria-current e o contador", () => {
    const instant = html(<InstantTabs label="Situação dos produtos" items={items} active="pendentes" />);
    expect(instant).toBe(html(<Tabs label="Situação dos produtos" items={items} active="pendentes" />));
    expect(instant).toMatch(/^<nav[^>]*data-variant="line"[^>]*aria-label="Situação dos produtos"/);
    expect(count(instant, /aria-current="page"/g)).toBe(1);
    expect(instant).toMatch(/<a [^>]*aria-current="page"[^>]*href="\/gestao\/fiscal\/produtos\?situacao=pendentes"[^>]*>Falta confirmar<span[^>]*>3<\/span><\/a>/);
  });
});

describe("ConfirmDialog: janela de confirmação", () => {
  it("tem título ligado à janela, a frase do que vai acontecer, Voltar e a confirmação", () => {
    const out = html(<ConfirmDialog dialogRef={createRef<HTMLDialogElement>()} context="Produtos" title="Remover o vínculo" confirmLabel="Remover o vínculo" danger onConfirm={() => {}}>
      <p>O produto volta a ficar sem classificação.</p>
    </ConfirmDialog>);
    const id = /<dialog[^>]*aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`<h2 id="${id}">Remover o vínculo</h2>`);
    expect(out).not.toMatch(/<dialog[^>]*\sopen/);
    expect(out).toContain("<p>O produto volta a ficar sem classificação.</p>");
    expect(out).toMatch(/<button[^>]*data-variant="quiet"[^>]*>Voltar<\/button><button[^>]*data-variant="danger"[^>]*>Remover o vínculo<\/button>/);
  });

  it("sem perigo, a confirmação é o botão principal", () => {
    const out = html(<ConfirmDialog dialogRef={createRef<HTMLDialogElement>()} context="Produtos" title="Confirmar" confirmLabel="Confirmar 3 produtos" onConfirm={() => {}} />);
    expect(out).toMatch(/<button[^>]*data-variant="primary"[^>]*>Confirmar 3 produtos<\/button>/);
  });
});
