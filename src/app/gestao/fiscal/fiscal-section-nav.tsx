"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { SectionSwitcher } from "./_ui/section-switcher";
import { activeFiscalSection } from "./fiscal-sections";

/**
 * A área fiscal tem um menu só: o lateral do sistema, que já lista as seis seções. Por isso este componente
 * não desenha nada no computador. Em tela pequena, onde o menu lateral vira gaveta, ele mostra o seletor
 * compacto de seção (uma linha rolável), para trocar de seção sem abrir a gaveta. Fica no layout da área:
 * as páginas não precisam chamá-lo.
 */
export function FiscalSectionNav() {
  const active = activeFiscalSection(usePathname() ?? "");
  const navRef = useRef<HTMLElement>(null);

  // Deixa a seção atual à vista quando ela estaria fora da linha rolável (ex.: "Situação" num celular estreito).
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current) return;
    nav.scrollLeft = Math.max(0, current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2);
  }, [active]);

  return <SectionSwitcher active={active} navRef={navRef} />;
}
