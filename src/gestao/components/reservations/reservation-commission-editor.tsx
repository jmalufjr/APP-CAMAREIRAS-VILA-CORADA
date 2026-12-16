"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FinanceDialog } from "@/gestao/components/finance/finance-dialog";
import { batchAmounts, otaChannels, type OtaChannel } from "@/gestao/lib/finance/ota-batches";
import type { ReservationCommission } from "@/gestao/lib/finance/reservation-commission";
import { CommissionEditIcon } from "./commission-edit-icon";
import styles from "./reservation-batch-action.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
function cents(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function ReservationCommissionEditor({ reference, channel, lodgingCents, suggestedCents, manual }: {
  reference: string; channel: OtaChannel; lodgingCents: number; suggestedCents: number | null;
  manual: ReservationCommission | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const retry = useRef<{ signature: string; id: string } | null>(null);
  const commissionCents = cents(amount);
  let preview: ReturnType<typeof batchAmounts> | null = null;
  try { if (commissionCents !== null) preview = batchAmounts(lodgingCents, commissionCents, channel); }
  catch { /* A mensagem de validação fica visível no formulário. */ }
  function show() {
    const value = manual?.commissionCents ?? suggestedCents;
    setAmount(value === null ? "" : (value / 100).toFixed(2));
    setError(""); retry.current = null; setOpen(true);
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !preview || commissionCents === null) return;
    const payload = { commissionCents, expectedRevision: manual?.revision ?? 0 };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/commission`), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, requestId: retry.current.id }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar a comissão.");
      setOpen(false); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={styles.iconTrigger} aria-label="Editar comissão da OTA" title="Editar comissão da OTA" onClick={show}><CommissionEditIcon/></button>
    {open ? <FinanceDialog compact title="Comissão da hospedagem" busy={busy} onClose={() => { if (!busy) setOpen(false); }}>
      <form className={styles.form} onSubmit={save}>
        <p className={styles.intro}>Valor manual desta reserva de {otaChannels[channel]}. Ele será sugerido ao incluir a hospedagem no lote; não altera a Stays nem cria recebimento.</p>
        <div className={styles.source}><span>{channel === "expedia" ? "Líquido da Stays, que cai na conta" : "Hospedagem da reserva"}</span><strong>{money(lodgingCents)}</strong></div>
        <div className={styles.fields}><label>Comissão da OTA (R$)<input autoFocus required type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={event => setAmount(event.target.value)}/></label></div>
        {commissionCents !== null && !preview ? <p role="alert" className={styles.error}>A comissão deve deixar um repasse positivo para a hospedagem.</p> : null}
        {preview ? <div className={styles.preview}>{channel === "expedia" ? <><span>Hospedagem <strong>{money(preview.grossCents)}</strong></span><span>ISS <strong>{money(preview.issCents)}</strong></span></> : null}<span>Repasse previsto da hospedagem <strong>{money(preview.netCents)}</strong></span></div> : null}
        {manual && manual.lodgingCents !== lodgingCents ? <p className={styles.hint}>A hospedagem mudou desde a última edição. Confirme o novo valor de comissão antes de criar o lote.</p> : null}
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        <footer><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button><button className={styles.primary} type="submit" disabled={busy || !preview}>{busy ? "Salvando…" : "Salvar comissão"}</button></footer>
      </form>
    </FinanceDialog> : null}
  </>;
}
