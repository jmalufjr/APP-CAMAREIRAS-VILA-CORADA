"use client";

import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "../_ui";
import styles from "./issued.module.css";

/**
 * Menu "Mais" de uma linha de nota: guarda as ações de uso raro (consultar, cancelar, XML do cancelamento), para a
 * linha mostrar só o que se usa todo dia (ver o PDF e baixar o XML).
 * É um popover do próprio navegador: abre e fecha pelo botão, fecha com Esc ou com um clique fora, e fica por cima
 * de tudo (não é cortado pela tabela). Aqui só se calcula onde ele aparece: logo abaixo do botão, ou acima quando
 * não cabe. Os itens são botões e links comuns, alcançados com Tab; escolher um item fecha o menu.
 */
export function MoreMenu({ label, children }: {
  /** De que nota são as ações, para leitor de tela (ex.: "nota de consumo nº 7"). */
  label: string;
  /** Os itens: <MenuItem>, <MenuLink> ou <MenuNote>. */
  children: ReactNode;
}) {
  const id = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const stopWatching = useRef<(() => void) | null>(null);

  useEffect(() => () => stopWatching.current?.(), []);

  function place() {
    const menu = menuRef.current;
    // O botão "Mais" é sempre o elemento logo antes do menu.
    const trigger = menu?.previousElementSibling;
    if (!trigger || !menu) return;
    const box = trigger.getBoundingClientRect();
    const below = window.innerHeight - box.bottom;
    const above = box.top;
    // Na horizontal, alinha pela direita do botão; perto da borda esquerda (cartão do celular), pela esquerda.
    if (box.right < 240) { menu.style.right = "auto"; menu.style.left = `${Math.max(8, box.left)}px`; }
    else { menu.style.left = "auto"; menu.style.right = `${Math.max(8, window.innerWidth - box.right)}px`; }
    if (below < 230 && above > below) { menu.style.top = "auto"; menu.style.bottom = `${window.innerHeight - box.top + 6}px`; }
    else { menu.style.bottom = "auto"; menu.style.top = `${box.bottom + 6}px`; }
  }

  function close() {
    // Navegador antigo, sem popover: não há o que fechar (lá os itens ficam sempre à vista, ver issued.module.css).
    try { if (menuRef.current?.matches(":popover-open")) menuRef.current.hidePopover(); } catch { /* sem popover */ }
  }

  // Aberto, o menu fica preso à tela: se a página rolar ou a janela mudar de tamanho, ele fecha em vez de se soltar do botão.
  function watch(open: boolean) {
    stopWatching.current?.();
    stopWatching.current = null;
    if (!open) return;
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    stopWatching.current = () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }

  return <>
    <Button size="sm" popoverTarget={id} aria-label={`Mais ações: ${label}`}>
      <span className={styles.moreText}>Mais</span>
      <svg className={styles.moreIcon} width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
    </Button>
    <div ref={menuRef} id={id} popover="auto" role="group" className={styles.menu} aria-label={`Mais ações: ${label}`}
      onBeforeToggle={event => { if (event.newState === "open") place(); }}
      onToggle={event => watch(event.newState === "open")}
      onClick={event => { if ((event.target as HTMLElement).closest("button, a")) close(); }}>
      {children}
    </div>
  </>;
}

/** Item do menu "Mais" que faz uma ação. "danger" é o perigo discreto: só a cor do texto. */
export function MenuItem({ danger = false, children, ...rest }: { danger?: boolean; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "type">) {
  return <button type="button" className={styles.menuItem} data-danger={danger ? "true" : undefined} {...rest}>{children}</button>;
}

/** Frase dentro do menu "Mais" (por que uma ação não está disponível, por exemplo). */
export function MenuNote({ children }: { children: ReactNode }) {
  return <p className={styles.menuNote}>{children}</p>;
}

/** Item do menu "Mais" que é um link: página do sistema, ou arquivo para baixar quando vem "download". */
export function MenuLink({ href, download, children }: { href: string; download?: string; children: ReactNode }) {
  return download ? <a className={styles.menuItem} href={href} download={download}>{children}</a>
    : <Link className={styles.menuItem} href={href}>{children}</Link>;
}
