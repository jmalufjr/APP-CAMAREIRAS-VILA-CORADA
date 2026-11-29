import type { Ref } from "react";
import Link from "next/link";
import { gestaoPath } from "@/gestao/lib/base-path";
import { fiscalSections, type FiscalSectionKey } from "../fiscal-sections";
import legacy from "../fiscal.module.css";
import styles from "./fiscal-kit.module.css";
import { cx } from "./tone";

/**
 * Seletor compacto de seção: uma linha rolável com as seis seções fiscais. Só existe para telas pequenas, onde o
 * menu lateral do sistema vira gaveta; no computador o CSS não o desenha (display: none), e ele também some dos
 * leitores de tela, porque ali o menu lateral já é a navegação. Peça pura: quem sabe a seção atual passa "active".
 */
export function SectionSwitcher({ active, navRef }: { active: FiscalSectionKey | null; navRef?: Ref<HTMLElement> }) {
  return <nav ref={navRef} className={cx(legacy.tokens, styles.switcher)} aria-label="Seções da área fiscal">
    {fiscalSections.map(section => <Link key={section.key} href={gestaoPath(section.path)}
      aria-current={active === section.key ? "page" : undefined}>{section.label}</Link>)}
  </nav>;
}
