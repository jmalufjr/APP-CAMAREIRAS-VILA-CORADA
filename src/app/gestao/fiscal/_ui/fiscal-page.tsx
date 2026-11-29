import { useId, type ReactNode } from "react";
import Link from "next/link";
import { gestaoPath } from "@/gestao/lib/base-path";
import legacy from "../fiscal.module.css";
import styles from "./fiscal-kit.module.css";
import { cx } from "./tone";

export type TrailItem = { label: string; href?: string };

/** Trilha padrão das seções: "Fiscal", que leva à Visão geral. Na própria Visão geral passe [{ label: "Fiscal" }]. */
export const FISCAL_TRAIL: readonly TrailItem[] = [{ label: "Fiscal", href: gestaoPath("/fiscal") }];

export type FiscalPageProps = {
  /** Nome da seção, como está no menu lateral (ex.: "Notas emitidas"). */
  title: string;
  /** Uma frase curta, em português simples, dizendo para que serve a página. */
  lead?: ReactNode;
  /** Ações da página, à direita do título (no máximo uma "primary"). */
  actions?: ReactNode;
  /** Trilha pequena acima do título. Padrão: "Fiscal" com link para a Visão geral. */
  trail?: readonly TrailItem[];
  /** true enquanto a página carrega (loading.tsx). */
  busy?: boolean;
  children?: ReactNode;
};

/**
 * Moldura de toda página fiscal: cabeçalho enxuto (trilha "Fiscal", título, frase, ações à direita) e o conteúdo
 * com o mesmo respiro em todas as seções. Não desenha navegação: quem navega entre seções é o menu lateral do
 * sistema; no celular, o seletor compacto vem do layout da área (fiscal-section-nav.tsx), acima deste cabeçalho.
 * Também é quem liga os tokens de cor (classe .tokens de fiscal.module.css) para todo o kit.
 */
export function FiscalPage({ title, lead, actions, trail = FISCAL_TRAIL, busy, children }: FiscalPageProps) {
  return <div className={cx(legacy.tokens, styles.page)} aria-busy={busy ? "true" : undefined}>
    <header className={styles.header}>
      <div className={styles.headerText}>
        {trail.length ? <nav aria-label="Você está em"><ol className={styles.trail}>
          {trail.map(item => <li key={item.label}>{item.href ? <Link href={item.href}>{item.label}</Link> : item.label}</li>)}
        </ol></nav> : null}
        <h1 className={styles.title}>{title}</h1>
        {lead ? <p className={styles.lead}>{lead}</p> : null}
      </div>
      {actions ? <div className={styles.headerActions}>{actions}</div> : null}
    </header>
    {children}
  </div>;
}

export type SectionProps = {
  title: string;
  description?: ReactNode;
  /** Ações do bloco, à direita do título. */
  actions?: ReactNode;
  /** "card" (padrão) põe o conteúdo num cartão branco; "plain" deixa solto (ex.: uma grade de StatCard). */
  surface?: "card" | "plain";
  /** Só para "card": false tira o espaço interno, para tabela, filtros e abas encostarem na borda. */
  padded?: boolean;
  /** id do título, se a página precisar apontar para ele. */
  id?: string;
  children?: ReactNode;
};

/** Bloco de página: título serifado + descrição + ações, e o conteúdo embaixo. */
export function Section({ title, description, actions, surface = "card", padded = true, id, children }: SectionProps) {
  const generated = useId();
  const headingId = id ?? `secao-${generated}`;
  return <section className={styles.section} aria-labelledby={headingId}>
    <div className={styles.sectionHead}>
      <div><h2 className={styles.sectionTitle} id={headingId}>{title}</h2>
        {description ? <p className={styles.sectionDescription}>{description}</p> : null}</div>
      {actions ? <div className={styles.sectionActions}>{actions}</div> : null}
    </div>
    {surface === "card" ? <Card padded={padded}>{children}</Card> : children}
  </section>;
}

/** Cartão branco de borda fina. Use direto quando o bloco não tem título próprio. */
export function Card({ padded = true, children }: { padded?: boolean; children?: ReactNode }) {
  return <div className={styles.card} data-padded={padded ? "true" : "false"}>{children}</div>;
}

/** Empilha blocos com o espaço padrão (ex.: vários avisos seguidos). */
export function Stack({ children }: { children?: ReactNode }) {
  return <div className={styles.stack}>{children}</div>;
}

/** Observação pequena no pé de um bloco ou da página. */
export function Footnote({ children }: { children: ReactNode }) {
  return <p className={styles.footnote}>{children}</p>;
}
