import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import styles from "./fiscal-kit.module.css";
import { Icon, type IconName } from "./icon";
import { cx } from "./tone";

/**
 * Botões do kit. Três pesos: "primary" (uma ação principal por página ou por janela), "secondary"/"quiet"
 * (as demais) e "danger" (perigo discreto: contorno e texto, nunca um bloco vermelho chamando atenção).
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "md" | "sm";

type Look = { variant?: ButtonVariant; size?: ButtonSize; icon?: IconName };
const iconSize = (size: ButtonSize) => (size === "sm" ? 15 : 16);

export type ButtonProps = Look & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & { className?: string };

/** Botão de ação. Sempre type="button", a não ser que a página peça "submit". */
export function Button({ variant = "quiet", size = "md", icon, type = "button", className, children, ...rest }: ButtonProps) {
  return <button type={type} className={cx(styles.button, className)} data-variant={variant} data-size={size} {...rest}>
    {icon ? <Icon name={icon} size={iconSize(size)} /> : null}{children}
  </button>;
}

export type ButtonLinkProps = Look & {
  href: string;
  children: ReactNode;
  /** Baixar arquivo (XML, PDF): usa um link comum, sem a navegação do sistema. Texto = nome sugerido do arquivo. */
  download?: boolean | string;
  /** Abre em outra aba (endereço fora do sistema ou arquivo que abre no navegador). */
  external?: boolean;
  className?: string;
} & Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "aria-label" | "title" | "aria-current">;

/** Link com cara de botão. Para página do sistema usa a navegação do Next; para arquivo, um link comum. */
export function ButtonLink({ variant = "quiet", size = "md", icon, href, download, external, className, children, ...rest }: ButtonLinkProps) {
  const content = <>{icon ? <Icon name={icon} size={iconSize(size)} /> : null}{children}</>;
  const common = { className: cx(styles.button, className), "data-variant": variant, "data-size": size, ...rest };
  if (download !== undefined && download !== false) return <a href={href} download={download} {...common}>{content}</a>;
  if (external) return <a href={href} target="_blank" rel="noopener noreferrer" {...common}>{content}</a>;
  return <Link href={href} {...common}>{content}</Link>;
}

export type IconButtonProps = Omit<Look, "icon"> & {
  icon: IconName;
  /** Nome da ação, lido por leitor de tela e mostrado ao passar o mouse. Obrigatório: o botão não tem texto. */
  label: string;
  /** Com endereço, vira link (com "download", link de arquivo). */
  href?: string;
  download?: boolean | string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "aria-label">;

/** Botão só com ícone, para ação de linha de tabela. */
export function IconButton({ icon, label, variant = "quiet", size = "md", href, download, type = "button", ...rest }: IconButtonProps) {
  const common = { className: styles.iconButton, "data-variant": variant, "data-size": size, "aria-label": label, title: label };
  const content = <Icon name={icon} size={size === "sm" ? 16 : 18} />;
  if (href && download !== undefined && download !== false) return <a href={href} download={download} {...common}>{content}</a>;
  if (href) return <Link href={href} {...common}>{content}</Link>;
  return <button type={type} {...common} {...rest}>{content}</button>;
}

/** Fila de ações (linha de tabela, rodapé de janela, cabeçalho). "end" alinha à direita. */
export function ActionBar({ align = "start", label, children }: { align?: "start" | "end" | "between"; label?: string; children: ReactNode }) {
  return <div className={styles.actionBar} data-align={align} role={label ? "group" : undefined} aria-label={label}>{children}</div>;
}

/** Link de texto dentro de frase ou de célula. */
export function TextLink({ href, children, external }: { href: string; children: ReactNode; external?: boolean }) {
  return external ? <a className={styles.textLink} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <Link className={styles.textLink} href={href}>{children}</Link>;
}
