"use client";

import { useRef, useState } from "react";
import styles from "./sieg.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export function PdfPreview({ id, supplier }: { id: string; supplier: string | null }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const url = gestaoPath(`/api/fiscal/sieg/${id}/pdf`);

  function open() {
    setLoaded(false);
    setActive(true);
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  return <>
    <button ref={triggerRef} type="button" onClick={open}
      aria-label={`Ver PDF da nota de ${supplier || "fornecedor não identificado"}`}>
      Ver PDF
    </button>
    <dialog ref={dialogRef} className={styles.pdfDialog} aria-label="Visualização da nota fiscal"
      onClose={() => { setActive(false); setLoaded(false); triggerRef.current?.focus(); }}>
      <div className={styles.pdfDialogHead}>
        <div><span>Documento fiscal · SIEG</span><strong>{supplier || "Fornecedor não identificado"}</strong></div>
        <div className={styles.pdfDialogActions}>
          <a href={url} target="_blank" rel="noopener noreferrer">Abrir em outra aba</a>
          <button type="button" onClick={close} aria-label="Fechar visualização do PDF">Fechar <span aria-hidden="true">×</span></button>
        </div>
      </div>
      <div className={styles.pdfDialogBody}>
        {active ? <>
          {!loaded ? <span className={styles.pdfLoading} role="status">Carregando PDF…</span> : null}
          <iframe title={`PDF da nota de ${supplier || "fornecedor não identificado"}`}
            src={url} onLoad={() => setLoaded(true)} />
        </> : null}
      </div>
    </dialog>
  </>;
}
