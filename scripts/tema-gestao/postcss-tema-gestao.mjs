/*
 * Tema da área de gestão: as cores do site principal (claro, escuro bordô e escuro azul).
 * Plugin de PostCSS e regras de tradução num arquivo só, sem imports: o Turbopack copia o plugin para .next/build
 * sem os arquivos que ele importasse.
 *
 * O CSS da gestão (gerado em gestao-scoped.css e os .module.css das telas) usa centenas de cores fixas da paleta
 * antiga da área (vinho arroxeado, creme rosado, dourado). Em vez de reescrever esse CSS, este plugin de PostCSS
 * (ligado em postcss.config.mjs) troca, na hora do build, cada cor fixa por uma variável com a própria cor como reserva:
 *
 *   color:#241f20            ->  color:var(--gt-fg-241f20,#241f20)
 *   --wine:#451525           ->  --wine:var(--gt-tk-451525,#451525)
 *
 * Sem tema ligado nada muda (a variável não existe e vale a reserva). Com o tema ligado (.gestao-root[data-tema="site"]),
 * gestao-tema.css define cada variável com a cor equivalente na paleta do site, uma vez por tema. Esse arquivo é gerado
 * por gerar.mjs a partir das funções deste módulo; a estrutura, os tamanhos e as fontes nunca são tocados.
 *
 * Papéis (o mesmo tom pode virar cores diferentes no escuro conforme o uso):
 *   bg  fundos          fg  texto, ícones (fill/stroke)          bd  bordas, contornos, réguas
 *   sh  sombras         tk  variável de cor (token) cujo uso não se sabe, como --wine (fundo de botão e cor de título)
 */

export const ARQUIVOS_DA_GESTAO = /[\\/]src[\\/](gestao|app[\\/]gestao)[\\/]/;
export const ARQUIVO_DO_TEMA = /[\\/]gestao-tema\.css$/;

// ---------------------------------------------------------------------------------------------------------------
// Cor: leitura, OKLCH e volta para sRGB

const NOMES = { white: "#ffffff", black: "#000000" };

export function lerCor(texto) {
  const t = texto.toLowerCase();
  if (NOMES[t]) return lerCor(NOMES[t]);
  let m = t.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0) / 255, g: n(2) / 255, b: n(4) / 255, a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = t.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a };
  }
  return null;
}

const hex2 = (x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0");

/** Nome estável da cor para a variável: 6 ou 8 dígitos hex, minúsculos. */
export function chaveDaCor(cor) {
  const base = hex2(cor.r) + hex2(cor.g) + hex2(cor.b);
  return cor.a >= 0.999 ? base : base + hex2(cor.a);
}

export function paraHex(cor) {
  return "#" + chaveDaCor(cor);
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function paraOklch({ r, g, b }) {
  [r, g, b] = [r, g, b].map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function oklchParaRgbCru(L, C, H) {
  const A = C * Math.cos((H * Math.PI) / 180);
  const B = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH -> sRGB; fora da gama, reduz a croma (mantém claridade e matiz). */
export function deOklch(L, C, H, a = 1) {
  L = Math.min(1, Math.max(0, L));
  let c = Math.max(0, C);
  const dentro = (rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
  let rgb = oklchParaRgbCru(L, c, H);
  if (!dentro(rgb)) {
    let lo = 0, hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (dentro(oklchParaRgbCru(L, mid, H))) lo = mid; else hi = mid;
    }
    c = lo;
    rgb = oklchParaRgbCru(L, c, H);
  }
  const [r, g, b] = rgb.map((v) => gam(Math.min(1, Math.max(0, v))));
  return { r, g, b, a };
}

// ---------------------------------------------------------------------------------------------------------------
// Papel de cada cor

const PROP_BG = /^(background|background-color|background-image)$/;
const PROP_BD = /^(border|border-(top|right|bottom|left|block|inline)(-(start|end))?(-color)?|border-color|outline|outline-color|column-rule(-color)?|scrollbar-color|text-decoration(-color)?)$/;
const PROP_FG = /^(color|fill|stroke|caret-color|-webkit-text-fill-color|-webkit-text-stroke(-color)?|accent-color)$/;
const PROP_SH = /^(box-shadow|text-shadow|filter|-webkit-box-shadow)$/;

export function papelDaPropriedade(prop) {
  const p = prop.toLowerCase();
  if (p.startsWith("--")) return papelDaVariavel(p);
  if (PROP_BG.test(p)) return "bg";
  if (PROP_FG.test(p)) return "fg";
  if (PROP_BD.test(p)) return "bd";
  if (PROP_SH.test(p)) return "sh";
  return null; // propriedade que não pinta nada (ou que não vale mexer)
}

// Faixas: superfícies grandes pintadas de vinho com texto claro por cima (o banner do mapa, o cabeçalho da coluna de
// suítes). Num botão, o vinho vira o claro do site no escuro (--primary do escuro); numa faixa isso daria um bloco
// claro enorme na tela, então ela vira o tom mais fundo da barra lateral do site e o texto dela continua claro.
// Por arquivo, para um .hero de outra tela não virar faixa sem querer.
const FAIXAS = {
  "reservation-map.module.css": /\.(hero|kicker|unitHeading)\b/,
  "reception.module.css": /\.(dayboard|dayboardTop|metrics|occupancy|occupancyTrack)\b/, // painel do dia da Recepção
  "financial-accounts.module.css": /\.balance\b/, // cartão de saldo de Financeiro › Contas
  "gestao-scoped.css": /\.(reservationSourceCard|reservationMetricFeatured)\b/, // destaques da lista de Reservas
};
const PAPEL_DA_FAIXA = { bg: "fb", fg: "ff", bd: "fd" };

// Barras coloridas (as reservas no mapa): como a faixa, ficam escuras com texto claro nos temas escuros, mas cada uma
// guarda o seu matiz (vinho, verde hospedado, marrom finalizada...), para a legenda continuar valendo.
const BARRAS = {
  "reservation-map.module.css": /\.(bar|noteDot)\b|\.legend i\b/,
};
const PAPEL_DA_BARRA = { bg: "fc", fg: "ff", bd: "fd" };

/** A regra é de uma faixa? Todos os seletores da lista precisam ser da faixa. */
export function ehFaixa(arquivo, seletor) {
  const nome = (arquivo ?? "").split(/[\\/]/).pop();
  if (!seletor) return false;
  const todas = (re) => re && seletor.split(",").every((parte) => re.test(parte));
  if (todas(FAIXAS[nome])) return true;
  if (todas(BARRAS[nome])) return "barra";
  return false;
}

function papelDaVariavel(nome) {
  if (/(paper|white|soft|mist|tint|surface|bg|background)/.test(nome)) return "bg";
  if (/(ink|muted|text)/.test(nome)) return "fg";
  if (/(line|border|rule)/.test(nome)) return "bd";
  return "tk";
}

// cor fixa dentro de um valor (hex, rgb/rgba, white/black). Não entra em url(...) nem em nomes de variável.
const COR_NO_VALOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b/g;

/**
 * Troca as cores fixas de uma declaração por var(--gt-papel-cor, cor). Devolve null se não há o que trocar.
 * Cores já dentro de var(...) como reserva (var(--wine,#451525)) também viram variável do tema.
 */
export function temaDeclaracao(prop, valor, faixa = false) {
  let papel = papelDaPropriedade(prop);
  const papeis = faixa === "barra" ? PAPEL_DA_BARRA : faixa ? PAPEL_DA_FAIXA : null;
  if (papeis && papeis[papel]) papel = papeis[papel];
  if (!papel || !valor || valor.includes("--gt-")) return null;
  if (/url\(/i.test(valor)) return null;
  let mudou = false;
  const novo = valor.replace(COR_NO_VALOR, (literal, offset, inteiro) => {
    const antes = inteiro.slice(Math.max(0, offset - 2), offset);
    if (/[\w-]$/.test(antes) && !/^#/.test(literal)) return literal; // parte de um nome (ex.: --white)
    const cor = lerCor(literal);
    if (!cor) return literal;
    mudou = true;
    return `var(--gt-${papel}-${chaveDaCor(cor)},${literal})`;
  });
  // fundo de faixa pintado com a variável do vinho: --gt-faixa só existe nos temas escuros
  const VINHO_DA_FAIXA = /var\(--(?:map-wine|wine|reservation-plum)\)/g;
  if (papel === "fb" && VINHO_DA_FAIXA.test(novo)) return novo.replace(VINHO_DA_FAIXA, (v) => `var(--gt-faixa,${v})`);
  return mudou ? novo : null;
}

/** Todas as combinações papel+cor que temaDeclaracao criaria para um valor. */
export function coresDaDeclaracao(prop, valor, faixa = false) {
  const novo = temaDeclaracao(prop, valor, faixa);
  if (!novo) return [];
  return [...novo.matchAll(/var\(--gt-(bg|fg|bd|sh|tk|fb|fc|ff|fd)-([0-9a-f]{6,8}),/g)].map((m) => ({ papel: m[1], chave: m[2] }));
}

// ---------------------------------------------------------------------------------------------------------------
// Paleta do site (src/app/globals.css) e tradução de cada tom

export const TEMAS = {
  claro: {
    seletor: '.gestao-root[data-tema="site"]',
    fundo: "#f9f9f7", cartao: "#ffffff", texto: "#2b2622", textoSuave: "#71685f", linha: "#e4e0d6", primaria: "#5a2025",
  },
  bordo: {
    seletor: '.dark .gestao-root[data-tema="site"]',
    matiz: 16, croma: 0.088,
    fundo: "#5a2025", cartao: "#692730", faixa: "#4c1b1f", texto: "#f9f9f7", textoSuave: "#e3c9cb", primaria: "#f9f9f7", sobrePrimaria: "#5a2025",
  },
  azul: {
    seletor: '.dark-blue .gestao-root[data-tema="site"]',
    matiz: 270, croma: 0.058,
    fundo: "#3b4564", cartao: "#434f72", faixa: "#343d58", texto: "#f9f9f7", textoSuave: "#c9cfe3", primaria: "#f9f9f7", sobrePrimaria: "#3b4564",
  },
};

// Dourado de destaque do site nos dois temas escuros (Resumo executivo: dark:text-[#E8B85C]).
const OURO_ESCURO = "#e8b85c";

// Cores de marca (Booking, Airbnb, Expedia, bancos...) não seguem a paleta da pousada no tema claro.
const MARCAS = new Set(["003580", "191e3b", "550fed", "c92848", "ff385c", "465eff", "fcfc30", "edf3fa", "f0f1f7", "f4f0ff", "fff0f2"]);

// Os tons-base da área, traduzidos à mão para os tons exatos do site; o resto segue as regras de família abaixo.
const PAPEL_BASE = new Set(["f6f3ed"]); // --paper (fundo da página)
const CARTAO_BASE = new Set(["ffffff", "fffdf9", "fffdfa", "fffdfb", "fffefa"]); // --white (cartões)
const LINHA_BASE = new Set(["ded7cd"]); // --line
const TINTA_BASE = new Set(["241f20"]); // --ink
const SUAVE_BASE = new Set(["746d69"]); // --muted
const VINHO_BASE = new Set(["451525"]); // --wine
const OURO_BASE = new Set(["b99655"]); // --gold

function familia({ L, C, H }, chave) {
  const base = chave.slice(0, 6);
  if (MARCAS.has(base)) return "marca";
  const relativa = C / Math.max(Math.min(L, 1 - L), 0.02);
  if (C < 0.012 || (C < 0.045 && relativa < 0.3 && H >= 20 && H <= 115)) return "neutra";
  if ((H >= 300 || H <= 14) && C >= 0.012) return "vinho";
  if (H > 14 && H < 40 && C >= 0.012 && L < 0.6 && C < 0.1) return "vinho"; // vinhos acastanhados (#552033 já cai acima)
  if (H >= 76 && H <= 96 && C >= 0.06 && C <= 0.1 && L > 0.6) return "ouro"; // dourado da marca; âmbares de aviso ficam fora
  return "semantica"; // verdes, âmbares, vermelhos de alerta, azuis, roxos
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;

function traduzirClaro(cor, chave, papel) {
  const base = chave.slice(0, 6);
  const comAlfa = (hex) => ({ ...lerCor(hex), a: cor.a });
  if (PAPEL_BASE.has(base)) return comAlfa(TEMAS.claro.fundo);
  if (CARTAO_BASE.has(base)) return comAlfa(TEMAS.claro.cartao);
  if (LINHA_BASE.has(base)) return comAlfa(TEMAS.claro.linha);
  if (TINTA_BASE.has(base)) return comAlfa(TEMAS.claro.texto);
  if (SUAVE_BASE.has(base)) return comAlfa(TEMAS.claro.textoSuave);
  if (VINHO_BASE.has(base)) return comAlfa(TEMAS.claro.primaria);
  if (OURO_BASE.has(base)) return comAlfa("#b08968");
  const o = paraOklch(cor);
  switch (familia(o, chave)) {
    case "neutra": // creme rosado da área -> cinza quente do site (#F9F9F7, #F0EFEA, #E4E0D6, #71685F)
      return deOklch(o.L, Math.min(o.C * 0.62, 0.018), lerp(58, 88, clamp((o.L - 0.25) / 0.73, 0, 1)), cor.a);
    case "vinho": // vinho arroxeado -> bordô do site (#5A2025, matiz 18)
      return deOklch(o.L + 0.055 * clamp((0.62 - o.L) / 0.34, 0, 1), o.C * 1.04, 18, cor.a);
    case "ouro": // dourado -> caramelo do site (#B08968)
      return deOklch(o.L - 0.01, o.C * 0.76, o.H - 18, cor.a);
    default:
      return cor;
  }
  // papel não muda nada no claro: só a família importa
}

function traduzirEscuro(cor, chave, papel, tema) {
  const t = TEMAS[tema];
  const base = chave.slice(0, 6);
  const comAlfa = (hex) => ({ ...lerCor(hex), a: cor.a });
  const o = paraOklch(cor);
  const fam = familia(o, chave);
  const cartaoL = paraOklch(lerCor(t.cartao)).L;
  const fundoL = paraOklch(lerCor(t.fundo)).L;

  // véu de diálogo e sombras escuras continuam escuros
  if ((papel === "sh" || papel === "bg") && cor.a < 0.999 && cor.a >= 0.35 && o.L < 0.35) {
    return deOklch(0.16, 0.03, t.matiz, Math.min(1, cor.a * 1.15));
  }
  if (papel === "sh") {
    return o.L < 0.5 ? deOklch(0.12, 0.02, t.matiz, Math.min(1, cor.a * 1.6)) : deOklch(0.98, 0.004, t.matiz, cor.a * 0.5);
  }

  // tons-base exatos
  if (PAPEL_BASE.has(base)) return comAlfa(t.fundo);
  if (CARTAO_BASE.has(base) && (papel === "bg" || papel === "tk")) return comAlfa(t.cartao);
  if (CARTAO_BASE.has(base) && papel === "fg") return comAlfa(t.sobrePrimaria);
  if (TINTA_BASE.has(base) && papel !== "bg") return comAlfa(t.texto);
  if (SUAVE_BASE.has(base) && papel !== "bg") return comAlfa(t.textoSuave);
  if (VINHO_BASE.has(base) && papel !== "sh") return comAlfa(t.primaria);
  // dourado claro como texto estava sobre preenchimento vinho (que no escuro fica claro): vira caramelo escuro
  if (fam === "ouro" && papel === "fg" && o.L > 0.8) return deOklch(0.48, 0.08, 62, cor.a);
  if (fam === "ouro" && papel !== "bg") return { ...lerCor(OURO_ESCURO), a: cor.a };

  if (fam === "neutra" || fam === "vinho") {
    const hue = t.matiz;
    const cromaClara = (L) => lerp(0.03, 0.004, clamp((L - 0.86) / 0.12, 0, 1)) + (fam === "vinho" && o.C > 0.05 ? 0.006 : 0);
    const claro = (L) => deOklch(L, cromaClara(L), hue, cor.a);
    const superficie = (L) => deOklch(L, t.croma * (fam === "vinho" ? 1.1 : 1), hue, cor.a);
    // cor escura (texto, preenchimento de botão) -> clara; cor clara -> superfície escura
    const invertida = (L) => claro(clamp(0.985 - Math.max(0, L - 0.245) * 0.42, 0.6, 0.985));
    if (papel === "fg") {
      if (o.L < 0.65) return invertida(o.L);
      if (o.L < 0.8) return claro(clamp(1.35 - o.L, 0.55, 0.72)); // cinzas de apoio (marcadores, dicas)
      return superficie(fundoL + (1 - o.L) * 0.6); // texto claro sobre preenchimento escuro -> escuro
    }
    if (papel === "bd") {
      if (o.L >= 0.75) return superficie(cartaoL + 0.035 + (1 - o.L) * 0.5);
      return invertida(o.L);
    }
    // bg e tk
    if (o.L >= 0.985) return superficie(cartaoL);
    if (o.L >= 0.94) return superficie(lerp(cartaoL, fundoL, clamp((0.985 - o.L) / 0.035, 0, 1)));
    if (o.L >= 0.8) return superficie(cartaoL + (0.94 - o.L) * 0.6);
    if (o.L >= 0.55) return papel === "tk" ? claro(clamp(o.L, 0.6, 0.75)) : superficie(0.456 + (0.8 - o.L) * 0.6);
    return invertida(o.L);
  }

  // ouro como fundo, verdes, âmbares, vermelhos, azuis, roxos e cores de marca: matiz própria, claridade invertida
  const C = Math.min(o.C, 0.13);
  if (papel === "fg" || papel === "tk") {
    if (o.L < 0.75) return deOklch(0.82, C, o.H, cor.a);
    return deOklch(0.36, Math.min(C, 0.08), o.H, cor.a);
  }
  if (papel === "bd") {
    if (o.L >= 0.75) return deOklch(0.56, Math.min(o.C * 1.6, 0.09), o.H, cor.a);
    return deOklch(0.76, C, o.H, cor.a);
  }
  // bg
  // Creme e âmbar (matiz 65-110) escurecidos puxam para o oliva. Creme quase neutro (coluna de hoje e de fim de semana
  // do mapa, fundo de aviso) vira o cartão do tema um pouco mais claro, tanto mais quanto mais marcado era o tom;
  // âmbar de verdade vira caramelo.
  const creme = o.H >= 65 && o.H <= 110;
  if (o.L >= 0.85 && creme && o.C < 0.035) return deOklch(cartaoL + (1 - o.L) * 0.9, t.croma, t.matiz, cor.a);
  if (o.L >= 0.85) return deOklch(cartaoL + 0.04, 0.03 + Math.min(o.C, 0.02), creme ? 58 : o.H, cor.a); // fundo de aviso: tom discreto
  if (o.L >= 0.5) return deOklch(0.7, C, o.H, cor.a);
  return deOklch(0.78, C, o.H, cor.a);
}

// Na faixa (tom da barra lateral do site) o que é claro continua claro e o dourado vira o dourado do escuro.
function traduzirFaixa(cor, chave, papel, tema) {
  const t = TEMAS[tema];
  const o = paraOklch(cor);
  const fam = familia(o, chave);
  if (fam === "ouro" || OURO_BASE.has(chave.slice(0, 6))) return { ...lerCor(OURO_ESCURO), a: cor.a };
  if (o.L < 0.6 && papel === "fb") {
    // fundo escuro da faixa: tom da barra lateral; degradês mantêm a diferença de claridade entre as paradas
    const f = paraOklch(lerCor(t.faixa));
    return deOklch(f.L + clamp((o.L - 0.32) * 0.6, -0.06, 0.06), f.C, f.H, cor.a);
  }
  if (o.L < 0.6) return deOklch(0.94, 0.012, t.matiz, cor.a);
  if (fam === "neutra" || fam === "vinho") return deOklch(Math.max(o.L, 0.86), Math.min(o.C, 0.03), t.matiz, cor.a);
  return cor;
}

// Barra colorida: o escuro vira um tom fundo, perto da barra lateral do site, mas com o matiz da própria cor.
function traduzirBarra(cor, chave, tema) {
  const o = paraOklch(cor);
  if (o.L >= 0.6) return traduzirFaixa(cor, chave, "fb", tema); // detalhe claro sobre a barra continua claro
  const f = paraOklch(lerCor(TEMAS[tema].faixa));
  return deOklch(f.L + clamp((o.L - 0.44) * 0.3, -0.03, 0.04), clamp(o.C, 0.02, 0.085), o.H, cor.a);
}

/** Valor de --gt-papel-chave em cada tema. */
export function traduzir(papel, chave, tema) {
  const cor = lerCor("#" + chave);
  const daFaixa = { fb: "bg", fc: "bg", ff: "fg", fd: "bd" }[papel];
  const nova =
    tema === "claro" ? traduzirClaro(cor, chave, daFaixa ?? papel)
    : papel === "fc" ? traduzirBarra(cor, chave, tema)
    : daFaixa ? traduzirFaixa(cor, chave, papel, tema)
    : traduzirEscuro(cor, chave, papel, tema);
  return paraHex(nova);
}

// ---------------------------------------------------------------------------------------------------------------
// Plugin
export default function temaGestao() {
  return {
    postcssPlugin: "tema-gestao",
    Once(root) {
      const arquivo = root.source?.input?.file ?? "";
      if (!ARQUIVOS_DA_GESTAO.test(arquivo) || ARQUIVO_DO_TEMA.test(arquivo)) return;
      root.walkDecls((decl) => {
        const novo = temaDeclaracao(decl.prop, decl.value, ehFaixa(arquivo, decl.parent?.selector));
        if (novo) decl.value = novo;
      });
    },
  };
}
temaGestao.postcss = true;
