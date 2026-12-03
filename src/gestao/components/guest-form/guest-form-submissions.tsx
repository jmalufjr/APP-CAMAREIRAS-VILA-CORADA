"use client";

import Link from "next/link";
import { useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { GuestFormSummary } from "@/gestao/lib/guest-form/guest-form";
import styles from "./guest-form.module.css";

export type GuestFormSubmissionItem = {
  id: string; reference: string; createdAt: string; clientId: string | null;
  /** null = não deu para ler (conteúdo alterado ou chave trocada). */
  summary: GuestFormSummary | null;
  document: { mime: string; size: number } | null;
  reviewedBy: string | null; reviewedAt: string | null;
};

const when = (value: string) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const size = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const kind = (mime: string) => mime === "application/pdf" ? "PDF" : mime === "image/png" ? "PNG" : "JPG";

/** Fichas enviadas pelo hóspede (reserva ou cliente): o que ele informou, o documento anexado e a conferência da equipe. */
export function GuestFormSubmissions({ items, readOnly, showReservation = false, emptyText }: {
  items: GuestFormSubmissionItem[]; readOnly: boolean; showReservation?: boolean; emptyText: string;
}) {
  const [list, setList] = useState(items);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function review(id: string, reviewed: boolean) {
    setBusy(id);
    setError(null);
    try {
      const response = await fetch(gestaoPath("/api/reservas/ficha"), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "review", submissionId: id, reviewed }) });
      const body = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
      if (!body?.ok) { setError(body?.message ?? "Não foi possível marcar agora."); return; }
      setList(current => current.map(item => item.id === id ? { ...item, reviewedBy: reviewed ? "você" : null, reviewedAt: reviewed ? new Date().toISOString() : null } : item));
    } catch {
      setError("Sem conexão. Tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  if (!list.length) return <div className={styles.root}><p className={styles.empty}>{emptyText}</p></div>;
  return <div className={styles.root}>
    <ol className={styles.list}>
      {list.map(item => <li key={item.id} className={styles.item}>
        <div className={styles.itemHead}>
          <strong>{item.summary?.name ?? "Ficha ilegível"}</strong>
          <span>Enviada em {when(item.createdAt)}{showReservation ? <> · reserva <Link href={gestaoPath(`/reservas/${encodeURIComponent(item.reference)}`)}>{item.reference}</Link></> : null}</span>
        </div>
        {item.summary ? <dl className={styles.facts}>
          <dt>Documento</dt><dd>{item.summary.document}</dd>
          <dt>E-mail</dt><dd>{item.summary.email}</dd>
          <dt>Telefone</dt><dd>{item.summary.phone}</dd>
          <dt>Endereço</dt><dd>{item.summary.address}</dd>
          <dt>Notas fiscais em nome de</dt><dd>{item.summary.invoice.name} · {item.summary.invoice.document}{item.summary.invoice.kind === "other" ? " (outra pessoa ou empresa)" : " (o próprio hóspede)"}</dd>
        </dl> : <p className={styles.meta}>O conteúdo desta ficha não pôde ser lido. Peça ao hóspede para enviar de novo.</p>}
        <div className={styles.actions}>
          {item.document ? <a className={styles.button} href={gestaoPath(`/api/reservas/ficha/documento/${item.id}`)} download>
            Baixar documento ({kind(item.document.mime)}, {size(item.document.size)})</a> : <span className={styles.meta}>Sem documento anexado</span>}
          {item.clientId && !showReservation ? <Link className={styles.button} href={gestaoPath(`/clientes/${item.clientId}`)}>Abrir cliente</Link> : null}
          {item.reviewedAt ? <span className={styles.reviewed}>Conferida{item.reviewedBy ? ` por ${item.reviewedBy}` : ""} em {when(item.reviewedAt)}</span> : null}
          {readOnly ? null : <button type="button" className={styles.button} disabled={busy === item.id} onClick={() => void review(item.id, !item.reviewedAt)}>
            {item.reviewedAt ? "Desmarcar conferência" : "Marcar como conferida"}</button>}
        </div>
      </li>)}
    </ol>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
  </div>;
}
