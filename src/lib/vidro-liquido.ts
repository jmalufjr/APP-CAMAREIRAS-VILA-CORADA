/**
 * Vidro líquido: desenha o mapa que entorta o que passa atrás da borda de um painel, como a borda grossa de uma lente.
 *
 * A borda é tratada como vidro de verdade (lei de Snell). O mapa entra num filtro SVG usado como `backdrop-filter`: só
 * é calculado ao montar ou mudar de tamanho, nada roda a cada quadro.
 *
 * Adaptado de https://github.com/LeonardSEO/liquid-glass-react (src/maps.ts), licença MIT, © LeonardSEO.
 */
export interface FormaDoVidro {
  largura: number;
  altura: number;
  /** Raio dos cantos, em px. */
  raio: number;
  /** Largura da faixa curva da borda, em px. Para dentro dela o vidro é plano e não entorta nada. */
  borda: number;
  /** Altura do vidro, em px. Mais alto entorta mais. */
  espessura: number;
}

const AMOSTRAS = 128;
const INDICE_DO_VIDRO = 1.5;

const perfil = (t: number) => Math.pow(1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 4), 1 / 4);

/** Quantos px para dentro a imagem é buscada, da beirada (primeira posição) até o fim da faixa curva (última). */
export function desvioDaBorda(borda: number, espessura: number): number[] {
  const eta = 1 / INDICE_DO_VIDRO;
  const h = 1e-3;
  return Array.from({ length: AMOSTRAS }, (_, i) => {
    const t = (i + 0.5) / AMOSTRAS;
    const inclinacao = ((perfil(t + h) - perfil(t - h)) / (2 * h)) * (espessura / borda);
    const nz = 1 / Math.hypot(inclinacao, 1);
    const nx = -inclinacao * nz;
    const f = eta * nz - Math.sqrt(1 - eta * eta * (1 - nz * nz));
    return ((f * nx) / (eta - f * nz)) * perfil(t) * espessura;
  });
}

/** Pontos do mapa (vermelho = desvio na horizontal, verde = na vertical, 128 = nenhum) e a escala do filtro. */
export function mapaDoVidro({ largura, altura, raio, borda, espessura }: FormaDoVidro) {
  const desvio = desvioDaBorda(borda, espessura);
  const maior = Math.max(...desvio.map(Math.abs)) || 1;
  const pontos = new Uint8ClampedArray(largura * altura * 4);
  const meiaL = largura / 2;
  const meiaA = altura / 2;

  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const dx = x + 0.5 - meiaL;
      const dy = y + 0.5 - meiaA;
      const qx = Math.abs(dx) - (meiaL - raio);
      const qy = Math.abs(dy) - (meiaA - raio);
      // Distância até a beirada e a direção "para fora" naquele ponto.
      let distancia: number;
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const comprimento = Math.hypot(qx, qy);
        distancia = raio - comprimento;
        nx = (Math.sign(dx) * qx) / comprimento;
        ny = (Math.sign(dy) * qy) / comprimento;
      } else if (qx > qy) {
        distancia = raio - qx;
        nx = Math.sign(dx);
      } else {
        distancia = raio - qy;
        ny = Math.sign(dy);
      }
      const forca =
        distancia >= 0 && distancia < borda ? desvio[Math.floor((distancia / borda) * AMOSTRAS)] / maior : 0;
      const o = (y * largura + x) * 4;
      pontos[o] = 128 - nx * forca * 127;
      pontos[o + 1] = 128 - ny * forca * 127;
      pontos[o + 2] = 128;
      pontos[o + 3] = 255;
    }
  }
  return { pontos, escala: maior * 2 };
}

/**
 * Só os navegadores da família do Chrome (Chrome, Edge, Opera, Android) aplicam filtro SVG no que está atrás do
 * elemento. Safari e Firefox aceitam a regra mas não desenham nada, então ficam com o vidro fosco comum.
 */
export function navegadorEntortaFundo(): boolean {
  const marcas = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  return marcas?.some(({ brand }) => brand === "Chromium") ?? false;
}
