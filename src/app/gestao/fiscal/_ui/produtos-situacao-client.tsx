"use client";

import { useEffect, useId, useRef, type MouseEvent, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { Button } from "./actions";
import type { TabsProps } from "./bars";
import kit from "./fiscal-kit.module.css";
import own from "./produtos-situacao.module.css";

/**
 * Peças das seções Produtos e Situação que precisam do navegador. Mesmo desenho do kit; só o comportamento muda.
 */

/**
 * As mesmas abas do kit (links, a atual com aria-current="page"), para quando a lista já está inteira na tela:
 * o toque troca só o endereço (window.history.pushState, que o Next acompanha em useSearchParams), sem ir ao
 * servidor. Continua valendo o botão voltar, abrir em outra aba e chegar por um link com o filtro pronto.
 */
export function InstantTabs({ label, items, active, variant = "line" }: TabsProps) {
  const navRef = useRef<HTMLElement>(null);

  // No celular a linha de abas rola: a aba atual não pode ficar escondida fora da tela (ex.: chegando por um link).
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current) return;
    const start = current.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    if (start < 0 || start + current.offsetWidth > nav.clientWidth) nav.scrollLeft += start - (nav.clientWidth - current.offsetWidth) / 2;
  }, [active]);

  function select(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
  }
  return <nav ref={navRef} className={kit.tabs} data-variant={variant} aria-label={label}>
    {items.map(item => <Link key={item.key} href={item.href} prefetch={false} aria-current={item.key === active ? "page" : undefined}
      onClick={event => select(event, item.href)}>
      {item.label}
      {item.count === undefined ? null : <span className={kit.tabCount}>{item.count.toLocaleString("pt-BR")}</span>}
    </Link>)}
  </nav>;
}

export type ConfirmDialogProps = {
  /** A janela é aberta por quem usa: dialogRef.current?.showModal(). */
  dialogRef: RefObject<HTMLDialogElement | null>;
  /** De onde vem a pergunta, em letras pequenas (ex.: "Produtos"). */
  context: string;
  title: string;
  /** O que vai acontecer, em uma ou duas frases. */
  children?: ReactNode;
  confirmLabel: string;
  /** Ação que desfaz ou bloqueia algo: o botão de confirmar vem com contorno de perigo. */
  danger?: boolean;
  onConfirm: () => void;
  /** Chamado quando a janela fecha (por "Voltar", por Esc ou depois de confirmar). */
  onClose?: () => void;
};

/** Janela de confirmação: diz o que vai acontecer e pede um sim. "Voltar" e Esc fecham sem fazer nada. */
export function ConfirmDialog({ dialogRef, context, title, children, confirmLabel, danger = false, onConfirm, onClose }: ConfirmDialogProps) {
  const titleId = useId();
  return <dialog ref={dialogRef} className={own.dialog} aria-labelledby={titleId} onClose={onClose}>
    <div className={own.dialogHead}><span>{context}</span><h2 id={titleId}>{title}</h2></div>
    <div className={own.dialogBody}>{children}</div>
    <div className={own.dialogFoot}>
      <Button onClick={() => dialogRef.current?.close()}>Voltar</Button>
      <Button variant={danger ? "danger" : "primary"} onClick={onConfirm}>{confirmLabel}</Button>
    </div>
  </dialog>;
}
