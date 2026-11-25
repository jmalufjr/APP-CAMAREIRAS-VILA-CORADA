"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./fiscal-notes.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type PreviewState = "idle" | "loading" | "ready" | "error";

export function AdnPdfPreview({ nsu }: { nsu: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const [state, setState] = useState<PreviewState>("idle");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  function clearPreview() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    blobUrlRef.current = null;
    setPdfUrl(null);
  }

  useEffect(() => () => {
    controllerRef.current?.abort();
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
  }, []);

  async function open() {
    if (dialogRef.current?.open) return;
    clearPreview();
    setState("loading");
    dialogRef.current?.showModal();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const response = await fetch(gestaoPath(`/api/fiscal/adn/${encodeURIComponent(nsu)}/pdf`),
        { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      const size = Number(response.headers.get("content-length") ?? 0);
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf")
        || size > 8 * 1024 * 1024) throw new Error("PDF_UNAVAILABLE");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 5 || bytes.byteLength > 8 * 1024 * 1024
        || new TextDecoder("ascii").decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("PDF_INVALID");
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      blobUrlRef.current = url;
      setPdfUrl(url);
      setState("ready");
    } catch {
      if (!controller.signal.aborted) setState("error");
    }
  }

  return <>
    <button ref={triggerRef} type="button" className={styles.pdfButton} onClick={open}
      aria-label={`Ver PDF da NFS-e do registro ADN ${nsu}`}>Ver PDF</button>
    <dialog ref={dialogRef} className={styles.pdfDialog} aria-label="PDF da NFS-e consultada na ADN"
      onClose={() => { clearPreview(); setState("idle"); triggerRef.current?.focus(); }}>
      <div className={styles.pdfDialogHead}>
        <div><span>Documento fiscal · ADN</span><strong>NFS-e do registro {nsu}</strong></div>
        <div className={styles.pdfDialogActions}>
          {pdfUrl ? <a href={pdfUrl} target="_blank" rel="noopener noreferrer">Abrir em outra aba</a> : null}
          <button type="button" onClick={() => dialogRef.current?.close()}>Fechar</button>
        </div>
      </div>
      <div className={styles.pdfDialogBody}>
        {state === "loading" ? <p role="status">Preparando PDF…</p> : null}
        {state === "error" ? <p role="alert">O PDF desta nota está indisponível agora. Feche e tente novamente.</p> : null}
        {state === "ready" && pdfUrl ? <iframe title={`PDF da NFS-e do registro ${nsu}`} src={pdfUrl} /> : null}
      </div>
    </dialog>
  </>;
}
