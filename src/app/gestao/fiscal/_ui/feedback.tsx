import type { ReactNode } from "react";
import styles from "./fiscal-kit.module.css";
import { Icon, type IconName } from "./icon";
import { kitTone, type AnyTone, type KitTone } from "./tone";

export type EmptyStateProps = {
  /** O que aconteceu, em poucas palavras (ex.: "Nenhuma nota neste mês"). */
  title: string;
  /** O que a pessoa pode fazer agora, numa frase. */
  children?: ReactNode;
  /** Botão ou link que resolve (ex.: <ButtonLink>). */
  action?: ReactNode;
  /** "neutral" (lista vazia) ou "bad" (não deu para carregar). */
  tone?: "neutral" | "bad";
  icon?: IconName;
  /** "start" alinha à esquerda (dentro de coluna estreita). */
  align?: "center" | "start";
};

/** Estado vazio ou de erro de uma lista: ícone, título, uma frase e, se houver, a saída. */
export function EmptyState({ title, children, action, tone = "neutral", icon, align = "center" }: EmptyStateProps) {
  return <div className={styles.empty} data-tone={tone} data-align={align} role={tone === "bad" ? "alert" : "status"}>
    <span className={styles.emptyIcon}><Icon name={icon ?? (tone === "bad" ? "alert" : "inbox")} size={20} /></span>
    <p className={styles.emptyTitle}>{title}</p>
    {children ? <p className={styles.emptyText}>{children}</p> : null}
    {action ? <div className={styles.emptyAction}>{action}</div> : null}
  </div>;
}

const NOTICE_ICONS: Record<KitTone, IconName> = { neutral: "info", info: "info", ok: "check", warn: "alert", bad: "alert" };

export type InlineNoticeProps = {
  /** info (padrão), warn (atenção), ok (sucesso) ou bad (erro). */
  tone?: AnyTone;
  title?: string;
  children?: ReactNode;
  /** Botão ou link à direita do aviso. */
  action?: ReactNode;
  /** "alert" interrompe o leitor de tela: só para erro que precisa de ação. Padrão: alert em "bad", status no resto. */
  role?: "status" | "alert" | "note";
};

/** Aviso dentro da página: uma faixa com ícone, título e uma frase. */
export function InlineNotice({ tone = "info", title, children, action, role }: InlineNoticeProps) {
  const shown = kitTone(tone);
  return <div className={styles.notice} data-tone={shown} role={role ?? (shown === "bad" ? "alert" : "status")}>
    <span className={styles.noticeIcon}><Icon name={NOTICE_ICONS[shown]} size={18} /></span>
    <div className={styles.noticeBody}>
      {title ? <strong>{title}</strong> : null}
      {children ? <p>{children}</p> : null}
    </div>
    {action ? <div className={styles.noticeAction}>{action}</div> : null}
  </div>;
}

export type SkeletonProps = {
  /** Frase lida por leitor de tela enquanto carrega. */
  label?: string;
  /** "rows" (linhas de lista, padrão), "cards" (cartões de número) ou "text" (linhas de texto). */
  variant?: "rows" | "cards" | "text";
  /** Quantas peças desenhar. */
  count?: number;
};

/** Esqueleto de carregamento. As barras são decorativas; o leitor de tela ouve só a frase. */
export function Skeleton({ label = "Carregando…", variant = "rows", count = 4 }: SkeletonProps) {
  return <div role="status" aria-busy="true">
    <span className={styles.srOnly}>{label}</span>
    <div className={styles.skeleton} data-variant={variant} aria-hidden="true">
      {Array.from({ length: Math.max(1, count) }, (_, index) => <span key={index} />)}
    </div>
  </div>;
}
