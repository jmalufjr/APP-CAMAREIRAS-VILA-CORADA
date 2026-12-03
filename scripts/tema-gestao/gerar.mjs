/*
 * Gera src/gestao/styles/gestao-tema.css: o valor de cada variável --gt-papel-cor nos três temas do site.
 *
 *   node scripts/tema-gestao/gerar.mjs            grava o arquivo
 *   node scripts/tema-gestao/gerar.mjs --conferir  só confere se o arquivo cobre todas as cores (sai com 1 se não)
 *
 * Rodar de novo sempre que um CSS da gestão ganhar uma cor nova. Cor sem variável não quebra nada: fica com o tom
 * antigo da área (a reserva do var), só destoa do tema.
 */
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { ARQUIVO_DO_TEMA, TEMAS, coresDaDeclaracao, ehFaixa, traduzir } from "./postcss-tema-gestao.mjs";

const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../..");
const destino = path.join(raiz, "src/gestao/styles/gestao-tema.css");

function arquivosCss(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return arquivosCss(p);
    return e.name.endsWith(".css") && !ARQUIVO_DO_TEMA.test(p) ? [p] : [];
  });
}

const pares = new Map(); // "papel-chave" -> { papel, chave }
for (const arquivo of [...arquivosCss(path.join(raiz, "src/gestao")), ...arquivosCss(path.join(raiz, "src/app/gestao"))]) {
  postcss.parse(fs.readFileSync(arquivo, "utf8"), { from: arquivo }).walkDecls((d) => {
    for (const { papel, chave } of coresDaDeclaracao(d.prop, d.value, ehFaixa(arquivo, d.parent?.selector))) pares.set(`${papel}-${chave}`, { papel, chave });
  });
}
const ordenados = [...pares.values()].sort((a, b) => (a.papel + a.chave).localeCompare(b.papel + b.chave));

function bloco(tema, extra) {
  const linhas = [];
  for (const { papel, chave } of ordenados) {
    const valor = traduzir(papel, chave, tema);
    if (tema === "claro" && valor === "#" + chave) continue; // no claro só entra o que muda
    linhas.push(`--gt-${papel}-${chave}:${valor}`);
  }
  return `${TEMAS[tema].seletor}{${extra}\n${linhas.join(";")}}\n`;
}

const css =
  `/* ARQUIVO GERADO por scripts/tema-gestao/gerar.mjs. Nao editar a mao: mudar as regras em postcss-tema-gestao.mjs e gerar de novo.\n` +
  ` * Cores do site principal (claro, escuro bordo, escuro azul) para a area de gestao, ligadas por data-tema="site"\n` +
  ` * em .gestao-root (AppShell). ${ordenados.length} combinacoes de papel e cor. */\n` +
  bloco("claro", "color-scheme:light;") +
  bloco("bordo", `color-scheme:dark;--gt-faixa:${TEMAS.bordo.faixa};`) +
  bloco("azul", `color-scheme:dark;--gt-faixa:${TEMAS.azul.faixa};`);

if (process.argv.includes("--conferir")) {
  const atual = fs.existsSync(destino) ? fs.readFileSync(destino, "utf8") : "";
  if (atual.replace(/\r\n/g, "\n") !== css) { // checkout no Windows (autocrlf) troca as quebras de linha
    console.error("gestao-tema.css desatualizado: rode node scripts/tema-gestao/gerar.mjs");
    process.exit(1);
  }
  console.log("gestao-tema.css em dia.");
} else {
  fs.writeFileSync(destino, css);
  console.log(`gestao-tema.css: ${ordenados.length} cores, ${css.length} bytes.`);
}
