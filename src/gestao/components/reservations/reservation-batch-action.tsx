"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FinanceDialog } from "@/gestao/components/finance/finance-dialog";
import { batchAmounts, batchTotals, otaChannels, type OtaBatch, type OtaChannel } from "@/gestao/lib/finance/ota-batches";
import { batchDisplayTitle } from "@/gestao/lib/finance/ota-batch-policy";
import { CommissionEditIcon } from "./commission-edit-icon";
import styles from "./reservation-batch-action.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type Option = { reference: string; amountCents: number; commissionCents: number | null; channel: OtaChannel; batchId: string | null };
const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100);
const toCents = (value: string) => value.trim() === "" ? NaN : Math.round(Number(value.replace(",", ".")) * 100);
async function read(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Não foi possível consultar os lotes.");
  return body;
}

export function ReservationBatchAction({ reference, channel, batchId }: { reference: string; channel: OtaChannel; batchId: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [option, setOption] = useState<Option | null>(null);
  const [batches, setBatches] = useState<OtaBatch[]>([]);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [chosenId, setChosenId] = useState("");
  const [title, setTitle] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [commission, setCommission] = useState("");
  const retry = useRef<{ signature: string; requestId: string } | null>(null);
  const sequence = useRef(0);

  async function show() {
    const current = ++sequence.current;
    setOpen(true); setLoading(true); setError(""); setOption(null); setBatches([]); retry.current = null;
    try {
      const [optionsResult, firstPage] = await Promise.all([
        fetch(gestaoPath(`/api/lotes/opcoes?reference=${encodeURIComponent(reference)}`), { cache: "no-store" }).then(read),
        fetch(gestaoPath("/api/lotes?status=open&page=1"), { cache: "no-store" }).then(read),
      ]);
      const all: OtaBatch[] = [...firstPage.batches];
      for (let page = 2; all.length < firstPage.count; page++) {
        const next = await fetch(gestaoPath(`/api/lotes?status=open&page=${page}`), { cache: "no-store" }).then(read);
        if (!next.batches.length) break;
        all.push(...next.batches);
      }
      if (current !== sequence.current) return;
      const selected = (optionsResult.options as Option[]).find(item => item.reference === reference && item.channel === channel) ?? null;
      if (!selected) throw new Error("A hospedagem não está disponível para lote. Confira os valores e atualize a reserva.");
      const sameChannel = all.filter(batch => batch.channel === channel);
      setOption(selected); setBatches(sameChannel);
      const currentBatch = sameChannel.find(batch => batch.id === (selected.batchId ?? batchId));
      if (selected.batchId && !currentBatch) throw new Error("O lote atual não está aberto. Confira a situação antes de alterar a comissão.");
      setMode(currentBatch ? "existing" : "new");
      setChosenId(currentBatch?.id ?? "");
      setTitle(`${otaChannels[channel]} · novo repasse`);
      setExpectedDate("");
      const saved = currentBatch?.items.find(item => item.reference === reference);
      const suggestion = saved?.commission_confirmed === false ? null : saved?.commission_cents ?? selected.commissionCents;
      setCommission(suggestion === null || suggestion === undefined ? "" : (suggestion / 100).toFixed(2));
    } catch (caught) {
      if (current === sequence.current) setError(caught instanceof Error ? caught.message : "Lotes indisponíveis.");
    } finally { if (current === sequence.current) setLoading(false); }
  }
  function close() { if (!busy) { sequence.current++; setOpen(false); } }
  const selectedBatch = batches.find(batch => batch.id === chosenId);
  const currentBatch = batches.find(batch => batch.id === option?.batchId);
  const amount = option?.amountCents ?? 0;
  const commissionCents = toCents(commission);
  let previewAmount: ReturnType<typeof batchAmounts> | null = null;
  try { if (option) previewAmount = batchAmounts(amount, commissionCents, channel); } catch { /* Keep invalid values visible for correction. */ }
  const net = previewAmount?.netCents ?? null;
  const selectedTotals = selectedBatch ? batchTotals(selectedBatch.items) : null;
  const projectedTotals = selectedBatch && previewAmount ? batchTotals([
    ...selectedBatch.items.filter(item => item.reference !== reference),
    { gross_cents: previewAmount.grossCents, commission_cents: commissionCents, net_cents: previewAmount.netCents },
  ]) : null;
  const existingChoices = batches.filter(batch => !option?.batchId || batch.id === option.batchId);
  async function send(payload: Record<string, unknown>) {
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      await fetch(gestaoPath("/api/lotes"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, requestId: retry.current.requestId }) }).then(read);
      sequence.current++; setOpen(false); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar o lote."); }
    finally { setBusy(false); }
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !option || net === null || mode === "existing" && !selectedBatch || option.batchId && selectedBatch?.id !== option.batchId) return;
    const target = mode === "existing" ? selectedBatch! : null;
    const items = target ? target.items.filter(item => item.reference !== reference).map(item => ({ reference: item.reference, sourceCents: item.source_cents, commissionCents: item.commission_cents, commissionConfirmed: false })) : [];
    items.push({ reference, sourceCents: amount, commissionCents, commissionConfirmed: true });
    if (items.length > 50) { setError("Este lote já tem 50 reservas. Crie outro lote."); return; }
    const payload = { id: target?.id ?? null, expectedVersion: target?.version ?? 0, action: "save", title: target?.title ?? title.trim(),
      channel, expectedDate: target?.expected_date ?? (expectedDate || null), items, reason: target ? "Hospedagem incluída ou comissão revista pela reserva" : "Lote criado pela reserva",
      receiptId: null, effectiveDate: "", account: "" };
    await send(payload);
  }
  async function remove() {
    if (busy || !currentBatch) return;
    const last = currentBatch.items.length === 1;
    if (!window.confirm(last ? "Esta é a única hospedagem do lote. Excluir o lote aberto e liberar a reserva?" : "Retirar esta hospedagem do lote aberto?")) return;
    await send({ id: currentBatch.id, expectedVersion: currentBatch.version, action: last ? "cancel" : "save", title: currentBatch.title,
      channel, expectedDate: currentBatch.expected_date,
      items: last ? [] : currentBatch.items.filter(item => item.reference !== reference).map(item => ({ reference: item.reference, sourceCents: item.source_cents, commissionCents: item.commission_cents, commissionConfirmed: false })),
      reason: last ? "Lote aberto excluído pela reserva" : "Hospedagem retirada do lote pela reserva", receiptId: null, effectiveDate: "", account: "" });
  }
  return <>
    <button type="button" className={batchId ? styles.iconTrigger : styles.trigger} aria-label={batchId ? "Editar comissão da OTA no lote" : undefined} title={batchId ? "Editar comissão da OTA no lote" : undefined} onClick={show}>{batchId ? <CommissionEditIcon/> : "Colocar hospedagem em lote"}</button>
    {open ? <FinanceDialog compact title={batchId ? "Comissão no lote OTA" : "Hospedagem no lote OTA"} busy={busy} onClose={close}>
      <form className={styles.form} onSubmit={submit}>
        {loading ? <p role="status">Consultando lotes e valores atuais…</p> : <>
          <p className={styles.intro}>Só a hospedagem desta reserva entra no lote de {otaChannels[channel]}. Extras e consumo são recebidos diretamente pela pousada.</p>
          {option ? <>
            <div className={styles.source}><span>{channel === "expedia" ? "Líquido da Stays" : "Hospedagem"} da reserva <b>{reference}</b></span><strong>{money(amount)}</strong></div>
            {!option.batchId ? <fieldset className={styles.choices} disabled={busy}>
              <legend>O que deseja fazer?</legend>
              <label><input type="radio" name="batch-mode" checked={mode === "new"} onChange={() => { setMode("new"); setChosenId(""); retry.current = null; }}/><span><b>Criar lote novo</b><small>Começar um repasse com esta hospedagem.</small></span></label>
              <label><input type="radio" name="batch-mode" checked={mode === "existing"} onChange={() => { setMode("existing"); setChosenId(existingChoices[0]?.id ?? ""); retry.current = null; }}/><span><b>Incluir em lote existente</b><small>Somar ao repasse aberto da mesma OTA.</small></span></label>
            </fieldset> : <p className={styles.hint}>Lote aberto: {currentBatch ? batchDisplayTitle(currentBatch.title, currentBatch.automation_key) : "a conferir"}. Ajuste somente a comissão desta hospedagem; as demais reservas do lote serão preservadas.</p>}
            {option.batchId ? null : mode === "new" ? <div className={styles.fields}>
              <label>Nome do lote<input required minLength={2} maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="Ex.: Repasse de setembro"/></label>
              <label>Previsão de recebimento <small>Opcional</small><input type="date" value={expectedDate} onChange={event => setExpectedDate(event.target.value)}/></label>
            </div> : <div className={styles.fields}>
              <label>Lote aberto de {otaChannels[channel]}<select required value={chosenId} onChange={event => setChosenId(event.target.value)}><option value="">Selecione o lote</option>{existingChoices.map(batch => <option key={batch.id} value={batch.id}>{batchDisplayTitle(batch.title, batch.automation_key)} · {batch.items.length} reservas</option>)}</select></label>
              {!existingChoices.length ? <p className={styles.hint}>Nenhum lote aberto deste canal. Selecione “Criar lote novo”.</p> : null}
            </div>}
            <div className={styles.fields}><label>Comissão desta hospedagem (R$)<input required type="number" inputMode="decimal" min="0" step="0.01" value={commission} onChange={event => setCommission(event.target.value)} placeholder="Informe inclusive quando for zero"/></label></div>
            <p className={styles.hint}>{channel === "expedia" ? "Expedia: a Stays já traz o líquido que cai na conta. Informe só a comissão; a hospedagem e o ISS são calculados." : "Confira se a comissão sugerida corresponde somente à hospedagem. Ela não reduz extras e consumo."}</p>
            <div className={styles.preview}>{channel === "expedia" && previewAmount ? <><span>Hospedagem <strong>{money(previewAmount.grossCents)}</strong></span><span>ISS <strong>{money(previewAmount.issCents)}</strong></span></> : null}<span>Repasse desta hospedagem <strong>{net === null ? "Revise a comissão" : money(net)}</strong></span>{selectedTotals && projectedTotals ? <><span>Lote atual <strong>{money(selectedTotals.net)}</strong></span><span>Lote após salvar <strong>{money(projectedTotals.net)}</strong></span></> : null}</div>
          </> : null}
        </>}
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        <footer>{currentBatch ? <button type="button" className={styles.danger} onClick={remove} disabled={busy || loading}>{currentBatch.items.length === 1 ? "Excluir lote" : "Retirar do lote"}</button> : null}<button type="button" onClick={close} disabled={busy}>Cancelar</button><button type="submit" className={styles.primary} disabled={busy || loading || !option || net === null || mode === "existing" && !selectedBatch}>{busy ? "Salvando…" : mode === "new" ? "Criar lote" : option?.batchId ? "Salvar comissão" : "Incluir no lote"}</button></footer>
      </form>
    </FinanceDialog> : null}
  </>;
}
