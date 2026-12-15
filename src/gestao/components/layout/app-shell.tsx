"use client";

import { usePathname } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";

// A area nao tem mais navegacao propria (barra lateral, cabecalho, "Voltar ao sistema"): o menu e o do
// sistema principal, colocado pelo layout da area. Aqui fica so o conteudo, dentro de .gestao-root,
// que e onde o CSS escopado da area vale. O id "gestao-root" e usado pelo mapa de reservas.
//
// O CSS gerado da area supoe a moldura antiga (pagina inteira, grade com a barra lateral na 1a coluna).
// Em vez de reescreve-lo, estes ajustes pontuais fazem o conteudo ocupar a area util da moldura nova.
const rootStyle: CSSProperties = { minHeight: 0, minWidth: 0 };
const shellStyle: CSSProperties = { display: "block", minHeight: 0 };

// Toda a area usa as cores do site principal (claro, escuro bordo e escuro azul, conforme o seletor de tema do menu).
// As cores vem de src/gestao/styles/gestao-tema.css (gerado por scripts/tema-gestao/gerar.mjs), que so vale com
// data-tema="site"; sem o atributo a area volta a paleta antiga.

export function AppShell({ children, readOnly = false }: { children: ReactNode; readOnly?: boolean }) {
  const pathname = usePathname();
  const isMap = pathname.startsWith(gestaoPath("/reservas/mapa"));
  return <div className="gestao-root" id="gestao-root" data-tema="site" style={rootStyle}>
    <div className="appShell" data-read-only={readOnly ? "true" : undefined} style={shellStyle}>
      <div className="workspace">
        <main id="main" className={isMap ? "reservationMapMain" : undefined}>{children}</main>
      </div>
    </div>
  </div>;
}
