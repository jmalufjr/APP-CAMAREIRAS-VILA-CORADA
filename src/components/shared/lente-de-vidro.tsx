"use client";

import { Fragment, useEffect, useId, useRef } from "react";
import { mapaDoVidro, navegadorEntortaFundo } from "@/lib/vidro-liquido";

const RAIO = 26;
const BORDA = 30;
const ESPESSURA = 52;

// Na beirada, vermelho, verde e azul entortam um pouco diferente, como num vidro de verdade: aparece um arco-íris
// bem fino. `so` mantém uma cor por vez; as três são somadas no fim.
const CORES = [
  { nome: "vermelho", desvio: 1, so: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" },
  { nome: "verde", desvio: 0.97, so: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" },
  { nome: "azul", desvio: 0.94, so: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" },
];

/**
 * Fundo de vidro líquido de um painel: a beirada fica clara e entorta o que passa atrás, o meio é fosco para o texto
 * continuar legível, e um fio de luz contorna o vidro. As cores vêm do CSS (`.vidro-*`, em menu-vidro.css).
 *
 * `ligada` em false tira o filtro depois que o painel termina de fechar, para não pesar na rolagem da página.
 */
export function LenteDeVidro({ ligada = true }: { ligada?: boolean }) {
  const id = `vidro-${useId().replace(/[^a-z0-9]/gi, "")}`;
  const lenteRef = useRef<HTMLDivElement>(null);
  const filtroRef = useRef<SVGFilterElement>(null);

  // O mapa acompanha o tamanho do painel: refaz quando ele muda. A lente cobre só a faixa da beirada que aparece (o
  // CSS diz qual), porque entortar o painel inteiro derruba a rolagem em placa de vídeo simples.
  useEffect(() => {
    const lente = lenteRef.current;
    const filtro = filtroRef.current;
    if (!lente || !filtro || !navegadorEntortaFundo()) return;

    const desenhar = () => {
      const painel = lente.parentElement as HTMLElement;
      const largura = painel.offsetWidth;
      const altura = painel.offsetHeight;
      if (largura < BORDA * 2 || altura < BORDA * 2) return;
      const faixa = { largura: lente.offsetWidth, altura: lente.offsetHeight };
      const { pontos, escala } = mapaDoVidro({ largura, altura, raio: RAIO, borda: BORDA, espessura: ESPESSURA });
      const tela = document.createElement("canvas");
      tela.width = faixa.largura;
      tela.height = faixa.altura;
      const contexto = tela.getContext("2d");
      if (!contexto) return;
      contexto.putImageData(new ImageData(pontos, largura, altura), -lente.offsetLeft, -lente.offsetTop);
      const imagem = filtro.children[0];
      for (const alvo of [filtro, imagem]) {
        alvo.setAttribute("width", String(faixa.largura));
        alvo.setAttribute("height", String(faixa.altura));
      }
      imagem.setAttribute("href", tela.toDataURL());
      filtro.querySelectorAll("feDisplacementMap").forEach((desvio, i) => {
        desvio.setAttribute("scale", String(escala * CORES[i].desvio));
      });
    };

    let espera: ReturnType<typeof setTimeout> | undefined;
    const observador = new ResizeObserver(() => {
      clearTimeout(espera);
      espera = setTimeout(desenhar, 80);
    });
    desenhar();
    observador.observe(lente);
    return () => {
      clearTimeout(espera);
      observador.disconnect();
    };
  }, []);

  useEffect(() => {
    const lente = lenteRef.current;
    if (!lente || !navegadorEntortaFundo()) return;
    const aplicar = () => {
      lente.style.backdropFilter = ligada ? `blur(2px) url(#${id}) saturate(1.6)` : "";
    };
    const espera = setTimeout(aplicar, ligada ? 0 : 450);
    return () => clearTimeout(espera);
  }, [ligada, id]);

  return (
    <div className="vidro" aria-hidden="true">
      <svg width="0" height="0" className="absolute">
        <filter ref={filtroRef} id={id} x="0" y="0" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feImage x="0" y="0" preserveAspectRatio="none" result="mapa" />
          {CORES.map(({ nome, so }) => (
            <Fragment key={nome}>
              <feDisplacementMap
                in="SourceGraphic"
                in2="mapa"
                scale="0"
                xChannelSelector="R"
                yChannelSelector="G"
                result={`${nome}-torto`}
              />
              <feColorMatrix in={`${nome}-torto`} type="matrix" values={so} result={nome} />
            </Fragment>
          ))}
          <feBlend in="vermelho" in2="verde" mode="screen" result="dois" />
          <feBlend in="dois" in2="azul" mode="screen" />
        </filter>
      </svg>
      <div ref={lenteRef} className="vidro-lente" />
      <div className="vidro-fosco" />
      <div className="vidro-brilho" />
    </div>
  );
}
