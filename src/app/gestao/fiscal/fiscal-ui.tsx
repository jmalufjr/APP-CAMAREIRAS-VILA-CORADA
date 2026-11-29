import type { ReactNode } from "react";
import Link from "next/link";
import { noteStateView, type FiscalNoteState, type NoteStateView } from "./fiscal-note-state";
import styles from "./fiscal.module.css";

/** Peças de tela comuns às seis seções fiscais. Sem estado e sem servidor: servem em página e em componente cliente. */

export type Tone = "ok" | "warn" | "bad" | "neutral";

export function PageHeader({ eyebrow, title, lead, children }: { eyebrow: string; title: string; lead?: ReactNode; children?: ReactNode }) {
  return <header className={styles.header}>
    <div><p className={styles.eyebrow}>{eyebrow}</p><h1>{title}</h1>{lead ? <p className={styles.lead}>{lead}</p> : null}</div>
    {children ? <div className={styles.headerAside}>{children}</div> : null}
  </header>;
}

export function Notice({ tone, title, children, role = "status" }: { tone?: Exclude<Tone, "neutral">; title?: string; children?: ReactNode; role?: "status" | "alert" | "note" }) {
  return <div className={styles.notice} data-tone={tone} role={role}>
    {title ? <strong>{title}</strong> : null}
    {children ? <p>{children}</p> : null}
  </div>;
}

/**
 * Selo do estado de uma nota: o mesmo nome e a mesma cor dos selos da reserva (ver fiscal-note-state.ts).
 * "suffix" acrescenta um aviso ao nome (ex.: "Emitida · conferir diferença"); "tone" troca só a cor, para o
 * aviso não ficar verde.
 */
export function StatePill({ state, suffix, tone }: { state: FiscalNoteState | string; suffix?: string; tone?: NoteStateView["tone"] }) {
  const view = noteStateView(state);
  return <span className={styles.pill} data-tone={tone ?? view.tone}>{suffix ? `${view.label} · ${suffix}` : view.label}</span>;
}

export function Pill({ tone = "neutral", children, plain = false }: { tone?: Tone; children: ReactNode; plain?: boolean }) {
  return <span className={styles.pill} data-tone={tone} data-plain={plain ? "true" : undefined}>{children}</span>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return <div className={styles.empty} role="status"><strong>{title}</strong>{children ? <p>{children}</p> : null}</div>;
}

export function StatCard({ value, label, hint, href, action, tone = "neutral" }: {
  value: string; label: string; hint?: ReactNode; href?: string; action?: string; tone?: Tone;
}) {
  const body = <>
    <span className={styles.statValue}>{value}</span>
    <span className={styles.statLabel}>{label}</span>
    {hint ? <span className={styles.statHint}>{hint}</span> : null}
    {href && action ? <span className={styles.statAction}>{action} <span aria-hidden="true">→</span></span> : null}
  </>;
  return href ? <Link className={styles.stat} data-tone={tone} href={href}>{body}</Link>
    : <div className={styles.stat} data-tone={tone}>{body}</div>;
}

export function Pagination({ page, pageCount, href, label }: { page: number; pageCount: number; href: (page: number) => string; label: string }) {
  if (pageCount <= 1) return null;
  return <nav className={styles.pagination} aria-label={label}>
    <span>Página {page} de {pageCount}</span>
    <div>
      {page > 1 ? <Link className={styles.buttonQuiet} href={href(page - 1)}>Anterior</Link> : null}
      {page < pageCount ? <Link className={styles.buttonQuiet} href={href(page + 1)}>Próxima</Link> : null}
    </div>
  </nav>;
}

export function LoadingPanel({ label }: { label: string }) {
  return <section className={styles.panel} aria-busy="true">
    <p className={styles.loadingLabel} role="status">{label}</p>
    <div className={styles.skeleton} aria-hidden="true"><span /><span /><span /><span /></div>
  </section>;
}
