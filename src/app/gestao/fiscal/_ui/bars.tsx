import type { ReactNode } from "react";
import Link from "next/link";
import { Button, ButtonLink } from "./actions";
import styles from "./fiscal-kit.module.css";

export type ToolbarProps = {
  /** Lado esquerdo: contagem, resumo do filtro, texto curto. */
  children?: ReactNode;
  /** Lado direito: botões. */
  actions?: ReactNode;
  /** true quando a barra é a primeira faixa de um cartão sem espaço interno (ganha espaço e linha embaixo). */
  inset?: boolean;
};

/** Barra de ferramentas de um bloco: texto à esquerda, ações à direita. */
export function Toolbar({ children, actions, inset = false }: ToolbarProps) {
  return <div className={styles.toolbar} data-inset={inset ? "true" : undefined}>
    {children ? <div className={styles.toolbarStart}>{children}</div> : null}
    {actions ? <div className={styles.toolbarEnd}>{actions}</div> : null}
  </div>;
}

export type FilterBarProps = {
  /** Endereço da própria página: o filtro vai na URL (GET), sem JavaScript. */
  action: string;
  /** Nome da barra para leitor de tela (ex.: "Filtrar notas emitidas"). */
  label: string;
  /** Campos: use <Field>. */
  children: ReactNode;
  /** Valores que precisam continuar na URL ao filtrar (ex.: { aba: "nfe" }). Vazios são ignorados. */
  keep?: Readonly<Record<string, string | undefined>>;
  submitLabel?: string;
  /** Com endereço, mostra "Limpar", que volta para a lista sem filtro. */
  clearHref?: string;
  /** true quando a barra fica fora de um cartão (ganha borda própria). */
  standalone?: boolean;
};

/** Barra única de filtros de uma lista: todos os campos numa linha, com "Filtrar" e "Limpar" no fim. */
export function FilterBar({ action, label, children, keep, submitLabel = "Filtrar", clearHref, standalone = false }: FilterBarProps) {
  return <form className={styles.filterBar} method="get" action={action} role="search" aria-label={label} data-standalone={standalone ? "true" : undefined}>
    {keep ? Object.entries(keep).map(([name, value]) => value ? <input key={name} type="hidden" name={name} value={value} /> : null) : null}
    {children}
    <div className={styles.filterActions}>
      <Button type="submit" variant="secondary">{submitLabel}</Button>
      {clearHref ? <ButtonLink href={clearHref}>Limpar</ButtonLink> : null}
    </div>
  </form>;
}

export type FieldProps = {
  label: string;
  /** Dica curta ao lado do rótulo (ex.: "opcional"). */
  hint?: string;
  /** true para o campo ocupar o espaço que sobrar (busca por nome, por exemplo). */
  grow?: boolean;
  /** Um <input>, <select> ou <textarea>. */
  children: ReactNode;
};

/** Rótulo + campo. Serve na FilterBar e em formulário de janela. */
export function Field({ label, hint, grow = false, children }: FieldProps) {
  return <label className={styles.field} data-grow={grow ? "true" : undefined}>
    <span>{label}{hint ? <span className={styles.fieldHint}> · {hint}</span> : null}</span>
    {children}
  </label>;
}

export type TabItem = {
  key: string;
  label: string;
  href: string;
  /** Contador opcional ao lado do nome. */
  count?: number;
};

export type TabsProps = {
  /** O que as abas separam, para leitor de tela (ex.: "Tipo de nota recebida"). */
  label: string;
  items: readonly TabItem[];
  /** key da aba atual. */
  active: string;
  /** "line" (padrão): linha sob a aba atual. "pill": pílulas, para um segundo nível de escolha. */
  variant?: "line" | "pill";
};

/**
 * Abas feitas de links: cada aba é um endereço, então funciona com o botão voltar e sem JavaScript.
 * A atual leva aria-current="page" e é a única com a linha (ou o fundo) bordô.
 */
export function Tabs({ label, items, active, variant = "line" }: TabsProps) {
  return <nav className={styles.tabs} data-variant={variant} aria-label={label}>
    {items.map(item => <Link key={item.key} href={item.href} aria-current={item.key === active ? "page" : undefined}>
      {item.label}
      {item.count === undefined ? null : <span className={styles.tabCount}>{item.count.toLocaleString("pt-BR")}</span>}
    </Link>)}
  </nav>;
}
