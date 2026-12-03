import { fileURLToPath } from "node:url";

// cores da area de gestao viram variaveis do tema do site (ver scripts/tema-gestao/postcss-tema-gestao.mjs). Caminho absoluto: o
// Turbopack resolve o nome de cada plugin a partir da pasta do CSS que esta processando, nao da raiz do projeto.
const temaGestao = fileURLToPath(new URL("./scripts/tema-gestao/postcss-tema-gestao.mjs", import.meta.url));

const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    [temaGestao]: {},
  },
};

export default config;
