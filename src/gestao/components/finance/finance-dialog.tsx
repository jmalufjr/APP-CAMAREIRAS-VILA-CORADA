"use client";
import { useEffect, useRef, type ReactNode } from "react";

export function FinanceDialog({ title, busy, onClose, children, compact = false }: { title: string; busy: boolean; onClose: () => void; children: ReactNode; compact?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    dialog?.showModal(); document.body.style.overflow = "hidden";
    return () => { dialog?.close(); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return <dialog ref={ref} className={`financeIndependentDialog${compact ? " financeCompactDialog" : ""}`} aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="canonicalFinanceModal financeOperationModal">
      <header><div><h3>{title}</h3></div><button type="button" disabled={busy} onClick={onClose} aria-label="Fechar modal">Fechar</button></header>
      {children}
    </div>
  </dialog>;
}
