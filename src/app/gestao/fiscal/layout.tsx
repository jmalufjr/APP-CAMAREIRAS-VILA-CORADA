import type { ReactNode } from "react";
import { FiscalSectionNav } from "./fiscal-section-nav";

/**
 * Layout da área fiscal. A navegação entre as seções é o menu lateral do sistema; aqui entra só o seletor
 * compacto de seção, que o CSS desenha apenas em tela pequena (ver fiscal-section-nav.tsx).
 */
export default function FiscalLayout({ children }: { children: ReactNode }) {
  return <div>
    <FiscalSectionNav />
    {children}
  </div>;
}
