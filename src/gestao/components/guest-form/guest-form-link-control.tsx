"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  GUEST_FORM_DAYS, GUEST_FORM_DEFAULT_DAYS, GUEST_FORM_PENDING_MESSAGE, GUEST_FORM_STATUS_LABELS, GUEST_FORM_UNAVAILABLE_MESSAGE,
  type GuestFormDays, type GuestFormLinkStatus,
} from "@/gestao/lib/guest-form/guest-form";
import styles from "./guest-form.module.css";

export type GuestFormLinkState = {
  status: GuestFormLinkStatus; expiresAt: string; revision: number; submissions: number;
  lastOpenedAt: string | null; lastSubmittedAt: string | null; url: string | null;
};
type Action = "issue" | "reactivate" | "deactivate";

const when = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : null;
function isLinkState(value: unknown): value is GuestFormLinkState {
  if (!value || typeof value !== "object") return false;
  const link = value as Record<string, unknown>;
  return typeof link.status === "string" && link.status in GUEST_FORM_STATUS_LABELS && typeof link.expiresAt === "string" && typeof link.revision === "number"
    && (link.url === null || (typeof link.url === "string" && /^https?:\/\/[^\s"<>]+\/ficha\/[A-Za-z0-9_-]{43}$/.test(link.url)));
}

/**
 * Link da ficha do hóspede, no cabeçalho da reserva: gerar, copiar, desativar e reativar. O link vence sozinho
 * (validade escolhida aqui) e fecha quando o hóspede envia; reativar reabre o mesmo endereço por mais dias, e
 * "Gerar novo link" troca o endereço (o anterior para de valer).
 */
export function GuestFormLinkControl({ reference, initial, readOnly }: {
  reference: string; initial: GuestFormLinkState | null | "missing" | "unavailable"; readOnly: boolean;
}) {
  const router = useRouter();
  const [link, setLink] = useState<GuestFormLinkState | null>(typeof initial === "object" ? initial : null);
  const [days, setDays] = useState<GuestFormDays>(GUEST_FORM_DEFAULT_DAYS);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  if (initial === "missing" || initial === "unavailable") return <div className={styles.root}><div className={styles.link}>
    <div className={styles.head}><strong>Ficha do hóspede</strong></div>
    <p className={styles.meta}>{initial === "missing" ? GUEST_FORM_PENDING_MESSAGE : GUEST_FORM_UNAVAILABLE_MESSAGE}</p>
  </div></div>;

  async function run(action: Action) {
    if (busy) return;
    if (action === "issue" && link && link.status === "active" && !window.confirm("Gerar um novo link? O endereço atual para de funcionar.")) return;
    if (action === "deactivate" && !window.confirm("Desativar o link? O hóspede não consegue mais enviar a ficha por ele.")) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(gestaoPath("/api/reservas/ficha"), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reference, days, revision: link?.revision ?? null }) });
      const body = await response.json().catch(() => null) as { ok?: boolean; link?: unknown; message?: string; code?: string } | null;
      if (body?.ok && isLinkState(body.link)) {
        setLink(body.link);
        setMessage({ tone: "ok", text: action === "deactivate" ? "Link desativado." : action === "reactivate" ? "Link reativado." : "Link gerado. Copie e envie ao hóspede." });
        return;
      }
      if (body?.code === "GUEST_FORM_LINK_CHANGED") router.refresh();
      setMessage({ tone: "error", text: body?.message ?? "Não foi possível alterar o link agora." });
    } catch {
      setMessage({ tone: "error", text: "Sem conexão. Tente de novo." });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link?.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setMessage({ tone: "ok", text: "Link copiado." });
    } catch {
      setMessage({ tone: "error", text: "Não deu para copiar: selecione o endereço e copie." });
    }
  }

  const status = link?.status ?? null;
  const daysSelect = <select value={days} onChange={event => setDays(Number(event.target.value) as GuestFormDays)} disabled={busy} aria-label="Validade do link">
    {GUEST_FORM_DAYS.map(value => <option key={value} value={value}>{value === 1 ? "1 dia" : `${value} dias`}</option>)}
  </select>;

  return <div className={styles.root}><div className={styles.link}>
    <div className={styles.head}>
      <strong>Ficha do hóspede</strong>
      {status ? <span className={styles.badge} data-status={status}>{GUEST_FORM_STATUS_LABELS[status]}</span> : <span className={styles.badge}>Sem link</span>}
    </div>
    {link ? <p className={styles.meta}>
      {status === "active" ? `Vale até ${when(link.expiresAt)}` : status === "expired" ? `Venceu em ${when(link.expiresAt)}` : null}
      {status === "active" || status === "expired" ? " · " : null}
      {link.lastOpenedAt ? `aberto pelo hóspede em ${when(link.lastOpenedAt)}` : "ainda não aberto pelo hóspede"}
      {link.lastSubmittedAt ? ` · ficha enviada em ${when(link.lastSubmittedAt)}` : ""}
    </p> : <p className={styles.meta}>Gere um link para o hóspede preencher os dados dele e em nome de quem saem as notas.</p>}
    {link?.url ? <div className={styles.url}>
      <input readOnly value={link.url} aria-label="Endereço da ficha" onFocus={event => event.currentTarget.select()}/>
      <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void copy()}>Copiar</button>
    </div> : null}
    {readOnly ? null : <div className={styles.actions}>
      {!link ? <>{daysSelect}<button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy} onClick={() => void run("issue")}>Gerar link</button></> : null}
      {link && status === "active" ? <button type="button" className={styles.button} disabled={busy} onClick={() => void run("deactivate")}>Desativar</button> : null}
      {link && status !== "active" ? <>{daysSelect}<button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy} onClick={() => void run("reactivate")}>Reativar</button></> : null}
      {link ? <button type="button" className={styles.button} disabled={busy} onClick={() => void run("issue")}>Gerar novo link</button> : null}
    </div>}
    {message ? <p className={message.tone === "ok" ? styles.ok : styles.error} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p> : null}
  </div></div>;
}
