import type { ReactNode } from "react";
import Link from "next/link";
import styles from "./fiscal-kit.module.css";
import { Icon } from "./icon";
import { kitTone, type AnyTone } from "./tone";

export type StatCardProps = {
  /** O número (ou valor em reais), já formatado. Use "—" quando não deu para consultar. */
  value: string;
  /** O que o número conta, em minúsculas (ex.: "reservas sem nota de hospedagem"). */
  label: string;
  /** Linha de apoio: de onde vem o número, ou o detalhe dele. */
  hint?: ReactNode;
  /** neutral (padrão), warn (atenção), bad (problema) ou ok (tudo certo). */
  tone?: AnyTone;
  /** Com endereço, o cartão inteiro vira link. */
  href?: string;
  /** Texto do convite no pé do cartão (ex.: "Emitir"). Só aparece com "href". */
  action?: string;
  /** "compact" diminui o número: para valores longos, como dinheiro. */
  size?: "default" | "compact";
};

/** Cartão de número grande. Lido em voz alta: valor, rótulo, apoio e convite, nessa ordem. */
export function StatCard({ value, label, hint, tone = "neutral", href, action, size = "default" }: StatCardProps) {
  const body = <>
    <span className={styles.statValue}>{value}</span>
    <span className={styles.statLabel}>{label}</span>
    {hint ? <span className={styles.statHint}>{hint}</span> : null}
    {href && action ? <span className={styles.statAction}>{action} <Icon name="arrow-right" size={14} /></span> : null}
  </>;
  const common = { className: styles.stat, "data-tone": kitTone(tone), "data-size": size };
  return href ? <Link href={href} {...common}>{body}</Link> : <div {...common}>{body}</div>;
}

/** Grade dos cartões de número: quantas colunas couberem, uma só no celular. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <div className={styles.statGrid}>{children}</div>;
}

export type LinkCardProps = { href: string; title: string; children?: ReactNode };

/** Cartão de atalho: um título, uma frase e uma seta. Use dentro de LinkGrid. */
export function LinkCard({ href, title, children }: LinkCardProps) {
  return <li><Link className={styles.linkCard} href={href}>
    <strong>{title}</strong>
    {children ? <span>{children}</span> : null}
    <Icon name="arrow-right" size={18} />
  </Link></li>;
}

export function LinkGrid({ children }: { children: ReactNode }) {
  return <ul className={styles.linkGrid}>{children}</ul>;
}
