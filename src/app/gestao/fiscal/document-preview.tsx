"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import { Button, ButtonLink } from "./_ui";
import styles from "./fiscal.module.css";

type PreviewState = "idle" | "loading" | "ready" | "error";
const MAX_BYTES = 8 * 1024 * 1024;

/** Aviso de quando o PDF não abre. Só fala em XML se a linha de onde veio tiver mesmo esse botão. */
export function previewErrorText(xmlAvailable: boolean): string {
  return xmlAvailable
    ? "O PDF deste documento não está disponível agora. Feche e tente de novo; se continuar, use o botão “Baixar XML” da mesma linha."
    : "O PDF deste documento não está disponível agora. Feche e tente de novo em alguns minutos.";
}

/**
 * Botão "Ver PDF" com janela de leitura. O arquivo é buscado com a sessão da pessoa, conferido (é mesmo um PDF,
 * dentro do tamanho) e só então mostrado; se a rota não tiver PDF para o documento, aparece um aviso simples.
 */
export function DocumentPreview({ path, title, origin, label = "Ver PDF", fileName, xmlAvailable = false }: {
  /** Caminho da rota dentro da área, por exemplo "/api/fiscal/recebidas/<id>/pdf". */
  path: string;
  title: string;
  origin: string;
  label?: string;
  fileName?: string;
  /** true só quando a mesma linha tem o botão "Baixar XML": aí o aviso de erro pode indicá-lo. */
  xmlAvailable?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** O botão que abriu a janela: o foco volta para ele ao fechar. */
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const [state, setState] = useState<PreviewState>("idle");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  function clear() {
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

  async function open(event: MouseEvent<HTMLButtonElement>) {
    triggerRef.current = event.currentTarget;
    if (dialogRef.current?.open) return;
    clear();
    setState("loading");
    dialogRef.current?.showModal();
    const controller = new AbortController();
    controllerRef.current = controller;
    const timer = setTimeout(() => controller.abort("timeout"), 30_000);
    try {
      const response = await fetch(gestaoPath(path), { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) throw new Error("PDF_UNAVAILABLE");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 5 || bytes.byteLength > MAX_BYTES || new TextDecoder("ascii").decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("PDF_INVALID");
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      blobUrlRef.current = url;
      setPdfUrl(url);
      setState("ready");
    } catch {
      if (!controller.signal.aborted || controller.signal.reason === "timeout") setState("error");
    } finally {
      clearTimeout(timer);
    }
  }

  return <>
    {/* O mesmo botão do kit que "Baixar XML" e "Mais" usam ao lado, na mesma linha. */}
    <Button size="sm" icon="file" onClick={open} aria-label={`${label}: ${title}`}>{label}</Button>
    <dialog ref={dialogRef} className={styles.dialog} aria-label={`PDF: ${title}`}
      onClose={() => { clear(); setState("idle"); triggerRef.current?.focus(); }}>
      <div className={styles.dialogHead}>
        <div><span>{origin}</span><strong>{title}</strong></div>
        <div className={styles.actions}>
          {pdfUrl ? <ButtonLink size="sm" icon="download" href={pdfUrl} download={fileName ?? "documento-fiscal.pdf"}>Baixar</ButtonLink> : null}
          {pdfUrl ? <ButtonLink size="sm" href={pdfUrl} external>Abrir em outra aba</ButtonLink> : null}
          <Button size="sm" onClick={() => dialogRef.current?.close()}>Fechar</Button>
        </div>
      </div>
      <div className={styles.dialogFrame}>
        {state === "loading" ? <p role="status">Preparando o PDF…</p> : null}
        {state === "error" ? <p role="alert">{previewErrorText(xmlAvailable)}</p> : null}
        {state === "ready" && pdfUrl ? <iframe title={`PDF: ${title}`} src={pdfUrl} /> : null}
      </div>
    </dialog>
  </>;
}
