"use client";

import { useEffect, useId, useRef } from "react";
import { mapaDoVidro, navegadorEntortaFundo } from "@/lib/vidro-liquido";

const RAIO = 26;
const BORDA = 24;
const ESPESSURA = 70;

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

  // O mapa tem o tamanho exato do painel: refaz quando ele muda.
  useEffect(() => {
    const lente = lenteRef.current;
    const filtro = filtroRef.current;
    if (!lente || !filtro || !navegadorEntortaFundo()) return;

    const desenhar = () => {
      const largura = lente.offsetWidth;
      const altura = lente.offsetHeight;
      if (largura < BORDA * 2 || altura < BORDA * 2) return;
      const { pontos, escala } = mapaDoVidro({ largura, altura, raio: RAIO, borda: BORDA, espessura: ESPESSURA });
      const tela = document.createElement("canvas");
      tela.width = largura;
      tela.height = altura;
      const contexto = tela.getContext("2d");
      if (!contexto) return;
      contexto.putImageData(new ImageData(pontos, largura, altura), 0, 0);
      const [imagem, desvio] = filtro.children;
      for (const alvo of [filtro, imagem]) {
        alvo.setAttribute("width", String(largura));
        alvo.setAttribute("height", String(altura));
      }
      imagem.setAttribute("href", tela.toDataURL());
      desvio.setAttribute("scale", String(escala));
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
      lente.style.backdropFilter = ligada ? `blur(1.5px) url(#${id}) saturate(1.5)` : "";
    };
    const espera = setTimeout(aplicar, ligada ? 0 : 450);
    return () => clearTimeout(espera);
  }, [ligada, id]);

  return (
    <div className="vidro" aria-hidden="true">
      <svg width="0" height="0" className="absolute">
        <filter ref={filtroRef} id={id} x="0" y="0" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feImage x="0" y="0" preserveAspectRatio="none" result="mapa" />
          <feDisplacementMap in="SourceGraphic" in2="mapa" scale="0" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <div ref={lenteRef} className="vidro-lente" />
      <div className="vidro-fosco" />
      <div className="vidro-brilho" />
    </div>
  );
}
