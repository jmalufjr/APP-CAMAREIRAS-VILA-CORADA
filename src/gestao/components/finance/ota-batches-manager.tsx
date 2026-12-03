"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FinanceDialog } from "./finance-dialog";
import { OtaBrand } from "./ota-brand";
import { batchAmounts, batchTotals, otaChannels, type BatchInput, type OtaBatch, type OtaChannel } from "@/gestao/lib/finance/ota-batches";
import { batchDisplayTitle, batchDueState } from "@/gestao/lib/finance/ota-batch-policy";
import type { FinancialAccountChoice } from "@/gestao/lib/finance/financial-accounts";
import styles from "./ota-batches.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type Option = { reference: string; label: string; amountCents: number; commissionCents: number | null; channel: OtaChannel; batchId: string | null };
type Draft = { title: string; channel: OtaChannel; expectedDate: string; items: { reference: string; label: string; source: number; commission: string }[] };
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const date = (v: string | null) => v ? new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(v + "T12:00:00Z")) : "Sem previsão";
const todayInFortaleza = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
};
const cents = (v: string) => v.trim() ? Math.round(Number(v.replace(",", ".")) * 100) : NaN;
async function read(response: Response) { const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "Não foi possível carregar os dados."); return body; }
const blank = (): Draft => ({ title: "", channel: "booking", expectedDate: "", items: [] });
const actionNames = { save: "Composição salva", receive: "Baixa registrada", reverse: "Baixa desfeita", cancel: "Lote excluído" };
type PaymentsReport = { text: string; items: { referencia: string; motivo: string }[]; gravacaoLigada: boolean | null };

export function OtaBatchesManager({ initialStatus = "open", initialReference = "", accounts = [] }: { initialStatus?: string; initialReference?: string; accounts?: readonly FinancialAccountChoice[] }) {
  const [status, setStatus] = useState(initialStatus), [page, setPage] = useState(1), [refresh, setRefresh] = useState(0);
  const [batches, setBatches] = useState<OtaBatch[]>([]), [count, setCount] = useState(0), [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<OtaBatch | null>(null), [mode, setMode] = useState<BatchInput["action"] | "details" | null>(null);
  const [draft, setDraft] = useState<Draft>(blank), [options, setOptions] = useState<Option[]>([]), [optionsLoading, setOptionsLoading] = useState(false);
  const [reference, setReference] = useState(""), [reason, setReason] = useState(""), [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null), [dirty, setDirty] = useState(false);
  const [effectiveDate, setEffectiveDate] = useState(""), [account, setAccount] = useState("");
  const [syncing, setSyncing] = useState(false), [syncNotice, setSyncNotice] = useState("");
  const [paymentsBusy, setPaymentsBusy] = useState(false), [paymentsReport, setPaymentsReport] = useState<PaymentsReport | null>(null);
  const [today, setToday] = useState(todayInFortaleza);
  const retry = useRef<{ signature: string; requestId: string } | null>(null);
  const modalSequence = useRef(0);
  const autoSyncStarted = useRef(false);
  useEffect(() => { const timer = window.setInterval(() => setToday(todayInFortaleza()), 60_000); return () => window.clearInterval(timer); }, []);
  const reload = useCallback(() => { setLoading(true); setRefresh(v => v + 1); }, []);
  const sync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true); setSyncNotice("");
    try {
      const response = await fetch(gestaoPath("/api/lotes/sincronizar"), { method: "POST", cache: "no-store" });
      const result = await response.json();
      if (!response.ok || result.state !== "ready") throw new Error("Falha na conferência automática.");
      if (result.added > 0) { setSyncNotice(`${result.added} ${result.added === 1 ? "reserva incluída" : "reservas incluídas"} em lotes automáticos.`); reload(); }
      else setSyncNotice("Lotes atualizados; nenhuma reserva nova para incluir.");
      if (result.reviewCount > 0) setSyncNotice(current => `${current} ${result.reviewCount} ${result.reviewCount === 1 ? "reserva exige" : "reservas exigem"} revisão de dados.`);
    } catch { setSyncNotice("Não foi possível conferir novas reservas agora. Os lotes existentes continuam disponíveis; tente novamente."); }
    finally { setSyncing(false); }
  }, [reload, syncing]);
  useEffect(() => { if (!autoSyncStarted.current) { autoSyncStarted.current = true; void sync(); } }, [sync]);
  // Simulação dos pagamentos da Stays (nunca grava): mostra o que o cron diário faria e a lista para conferir.
  async function checkPayments() {
    if (paymentsBusy) return;
    setPaymentsBusy(true); setPaymentsReport(null);
    try {
      const response = await fetch(gestaoPath("/api/lotes/sincronizar?simulacao=1"), { method: "POST", cache: "no-store" });
      const payments = (await response.json())?.pagamentos;
      if (!payments || typeof payments.state !== "string") throw new Error("Resposta inválida.");
      const gravacaoLigada = typeof payments.gravacaoLigada === "boolean" ? payments.gravacaoLigada : null;
      setPaymentsReport(payments.state === "ready"
        ? { text: String(payments.resumo ?? ""), items: Array.isArray(payments.conferencia) ? payments.conferencia : [], gravacaoLigada }
        : { text: String(payments.motivo ?? "Não foi possível conferir os pagamentos da Stays agora."), items: [], gravacaoLigada });
    } catch { setPaymentsReport({ text: "Não foi possível conferir os pagamentos da Stays agora. Tente novamente.", items: [], gravacaoLigada: null }); }
    finally { setPaymentsBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    fetch(gestaoPath(`/api/lotes?page=${page}&status=${status}`), { signal: controller.signal, cache: "no-store" }).then(read)
      .then(body => { setBatches(body.batches); setCount(body.count); setError(null); })
      .catch(caught => { if (!controller.signal.aborted) setError(caught.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, status, refresh]);
  function close() { if (!busy && (!dirty || window.confirm("Descartar as alterações deste lote?"))) { modalSequence.current++; setMode(null); setSelected(null); } }
  async function open(next: NonNullable<typeof mode>, batch: OtaBatch | null = null, suggestedReference = "") {
    const sequence = ++modalSequence.current;
    setMode(next); setSelected(batch); setModalError(null); setDirty(false); setReason(""); setReference(""); retry.current = null;
    setDraft(batch ? { title: batchDisplayTitle(batch.title, batch.automation_key), channel: batch.channel, expectedDate: batch.expected_date ?? "", items: batch.items.map(i => ({ reference: i.reference, label: `${i.reference} · ${i.listing}`, source: i.source_cents, commission: i.commission_confirmed === false ? "" : (i.commission_cents / 100).toFixed(2) })) } : blank());
    if (next === "save") {
      setOptionsLoading(true); setOptions([]);
      try {
        const body = await fetch(gestaoPath("/api/lotes/opcoes"), { cache: "no-store" }).then(read);
        if (sequence !== modalSequence.current) return;
        setOptions(body.options);
        const suggestion = suggestedReference ? (body.options as Option[]).find(o => o.reference === suggestedReference) : null;
        if (suggestedReference && !suggestion) setModalError("Esta reserva não está disponível para lote. Confira o canal, o estado e a composição da reserva.");
        else if (suggestion && suggestion.batchId && suggestion.batchId !== batch?.id) setModalError("Esta reserva já pertence a outro lote. Abra o lote existente para gerir a comissão e o repasse.");
        else if (suggestion && batch && suggestion.channel !== batch.channel) setModalError("Esta reserva pertence a outra OTA e não pode entrar neste lote.");
        else setDraft(current => ({ ...current,
          channel: suggestion && !batch ? suggestion.channel : current.channel,
          title: suggestion && !batch ? `${otaChannels[suggestion.channel]} · novo repasse` : current.title,
          items: [...current.items.map(i => { const fresh = (body.options as Option[]).find(o => o.reference === i.reference); return fresh ? { ...i, source: fresh.amountCents, label: fresh.label } : i; }),
            ...(suggestion && !current.items.some(i => i.reference === suggestion.reference) ? [{ reference: suggestion.reference, label: suggestion.label, source: suggestion.amountCents,
              commission: suggestion.commissionCents === null ? "" : (suggestion.commissionCents / 100).toFixed(2) }] : [])],
        }));
      } catch (caught) { if (sequence === modalSequence.current) setModalError(caught instanceof Error ? caught.message : "Reservas indisponíveis."); }
      finally { if (sequence === modalSequence.current) setOptionsLoading(false); }
    }
    if (next === "receive") { setEffectiveDate(""); setAccount(""); }
  }
  const preview = draft.items.map(i => { try { const a = batchAmounts(i.source, cents(i.commission), draft.channel); return { gross_cents: a.grossCents, commission_cents: cents(i.commission), net_cents: a.netCents }; } catch { return null; } });
  const totals = batchTotals(preview.filter(i => i !== null));
  const invalid = preview.some(i => !i) || !Object.values(totals).every(Number.isSafeInteger);
  const savedTotals = batchTotals(selected?.items ?? []);
  const eligible = options.filter(o => o.channel === draft.channel && (!o.batchId || o.batchId === selected?.id) && !draft.items.some(i => i.reference === o.reference));
  const choice = eligible.find(o => o.reference === reference);
  function add() {
    if (!choice) return;
    setDraft({ ...draft, items: [...draft.items, { reference: choice.reference, label: choice.label, source: choice.amountCents, commission: choice.commissionCents === null ? "" : (choice.commissionCents / 100).toFixed(2) }] }); setReference(""); setDirty(true);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (busy || !mode || mode === "details") return;
    const payload = { id: selected?.id ?? null, expectedVersion: selected?.version ?? 0, action: mode,
      title: draft.title, channel: draft.channel, expectedDate: draft.expectedDate || null,
      items: draft.items.map(i => ({ reference: i.reference, commissionCents: cents(i.commission), sourceCents: i.source,
        commissionConfirmed: true })),
      reason: reason || (mode === "save" ? "Organização manual do lote" : "Recebimento do repasse OTA"),
      receiptId: null, effectiveDate, account };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    setBusy(true); setModalError(null);
    try {
      await fetch(gestaoPath("/api/lotes"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, requestId: retry.current.requestId }) }).then(read);
      setNotice(actionNames[mode]); setStatus(mode === "receive" ? "received" : mode === "cancel" ? "cancelled" : "open"); setPage(1); setMode(null); setDirty(false); reload();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Não foi possível concluir."); }
    finally { setBusy(false); }
  }
  return <section className={styles.page}>
    <header className={styles.heading}><div><p>Hospedagem · repasses por canal</p><h1>Lotes</h1><span>Cada lote reúne hospedagens de uma OTA. Confira a comissão e registre o repasse líquido quando chegar à conta.</span></div><button className={styles.primary} onClick={() => open("save")}>Novo lote</button></header>
    {initialReference ? <div className={styles.reservationPrompt}><div><b>Reserva {initialReference}</b><span>Somente a hospedagem entra no lote. Extras e consumo são recebidos diretamente pela pousada.</span></div><button type="button" className={styles.primary} onClick={() => open("save", null, initialReference)}>Criar lote com esta reserva</button><small>Se já houver um lote aberto da mesma OTA, use “Editar lote · adicionar reserva” abaixo.</small></div> : null}
    <div className={styles.toolbar}><nav aria-label="Situação dos lotes">{[["open", "A receber"], ["received", "Recebidos"], ["cancelled", "Excluídos"]].map(([key, label]) => <button key={key} aria-pressed={status === key} onClick={() => { if (key === status && page === 1) reload(); else { setStatus(key); setPage(1); setLoading(true); } }}>{label}</button>)}</nav><div className={styles.actions}><button onClick={() => void sync()} disabled={syncing}>{syncing ? "Conferindo reservas…" : "Conferir novos lotes"}</button><button onClick={() => void checkPayments()} disabled={paymentsBusy}>{paymentsBusy ? "Conferindo pagamentos… (pode levar alguns minutos)" : "Conferir pagamentos da Stays"}</button></div></div>
    {syncNotice ? <p role="status" className={styles.syncNotice}>{syncNotice}</p> : null}
    {paymentsReport ? <div role="status" className={styles.notice}>
      <p>{paymentsReport.text}</p>
      {paymentsReport.gravacaoLigada === false ? <p>A gravação automática está desligada: a sincronização diária também só simula, sem dar baixa nem registrar entradas.</p> : null}
      {paymentsReport.gravacaoLigada ? <p>A sincronização diária grava de verdade; esta conferência é só uma simulação.</p> : null}
      {paymentsReport.items.length ? <><p><b>Para conferir: {paymentsReport.items.length}</b></p><ul className={styles.history}>{paymentsReport.items.slice(0, 300).map((item, index) => <li key={index}><b>{item.referencia}</b><span>{item.motivo}</span></li>)}</ul></> : null}
    </div> : null}
    {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
    {loading ? <p role="status" className={styles.empty}>Carregando lotes…</p> : error ? <p role="alert" className={styles.empty}>{error}</p> : !batches.length ? <div className={styles.empty}><h2>{status === "open" ? "Nenhum lote a receber" : "Nenhum lote nesta situação"}</h2><p>{status === "open" ? "As reservas elegíveis serão agrupadas automaticamente. Você também pode criar um lote manual." : "Os lotes aparecerão aqui após a operação."}</p>{status === "open" ? <button type="button" className={styles.primary} onClick={() => open("save")}>Criar primeiro lote</button> : null}</div> : <div className={styles.list}>{batches.map(batch => { const sum = batchTotals(batch.items); const commissionPending = batch.items.some(i => i.commission_confirmed === false); const dueState = batchDueState(batch.status, batch.expected_date, today); return <article className={styles.card} data-channel={batch.channel} data-overdue={dueState === "overdue"} key={batch.id}>
      <header className={styles.cardHeader}><div className={styles.cardIdentity}><div className={styles.cardTopline}><OtaBrand channel={batch.channel}/><span className={styles.batchStatus} data-status={dueState === "overdue" ? "overdue" : batch.status}>{dueState === "overdue" ? "Atrasado" : batch.status === "received" ? "Recebido" : batch.status === "cancelled" ? "Excluído" : "A receber"}</span></div><h2>{batchDisplayTitle(batch.title, batch.automation_key)}</h2><div className={styles.dueLine}><span>{batch.status === "received" ? "Venceu em" : "Vencimento"}</span>{batch.expected_date ? <time dateTime={batch.expected_date}>{date(batch.expected_date)}</time> : <strong>A definir</strong>}{dueState === "today" ? <b>Vence hoje</b> : null}{dueState === "overdue" ? <b>Prazo vencido</b> : null}</div><p className={styles.cardMeta}><span>{batch.items.length} {batch.items.length === 1 ? "reserva" : "reservas"}</span>{batch.status === "received" ? <span>Recebido em {date(batch.receipt?.effective_date ?? null)}</span> : null}{batch.automation_key ? <span>Agrupamento automático</span> : null}{batch.status === "received" && batch.receipt_id && batch.receipt ? <Link href={gestaoPath(`/financeiro/transacoes?receiptId=${batch.receipt_id}`)}>Entrada {batch.receipt.receipt_code}</Link> : null}</p>{commissionPending ? <p className={styles.pendingCommission}>Comissão a conferir · edite o lote antes de registrar o recebimento.</p> : null}</div></header>
      <dl className={styles.cardTotals}><div><dt>Hospedagem bruta</dt><dd>{commissionPending && batch.channel === "expedia" ? "A conferir" : money(sum.gross)}</dd></div><div><dt>Comissão da OTA</dt><dd>{commissionPending ? "A conferir" : `− ${money(sum.commission)}`}</dd></div><div className={styles.cardNet}><dt>{batch.status === "received" ? "Líquido recebido" : "Líquido do repasse"}</dt><dd>{commissionPending && batch.channel !== "expedia" ? "A conferir" : money(sum.net)}</dd></div></dl>
      <div className={styles.actions}><button onClick={() => open("details", batch)}>Ver reservas e histórico</button>{batch.status === "open" ? <><button onClick={() => open("save", batch, initialReference || undefined)}>Editar lote{initialReference ? " · adicionar reserva" : ""}</button><button className={styles.primary} disabled={!batch.items.length || commissionPending} title={commissionPending ? "Confirme todas as comissões antes da baixa" : undefined} onClick={() => open("receive", batch)}>Registrar recebimento</button></> : batch.status === "received" ? <button onClick={() => open("reverse", batch)}>Desfazer baixa</button> : null}</div>
    </article>; })}</div>}
    <div className={styles.pagination}><span>{count} lotes · página {page} de {Math.max(1, Math.ceil(count / 50))}</span><button disabled={page <= 1 || loading} onClick={() => { setPage(p => p - 1); setLoading(true); }}>Anterior</button><button disabled={page * 50 >= count || loading} onClick={() => { setPage(p => p + 1); setLoading(true); }}>Próxima</button></div>
    {mode ? <FinanceDialog title={mode === "save" ? selected ? "Editar lote" : "Novo lote" : mode === "receive" ? "Registrar recebimento do lote" : mode === "reverse" ? "Desfazer baixa" : mode === "cancel" ? "Excluir lote" : selected ? batchDisplayTitle(selected.title, selected.automation_key) : "Lote"} busy={busy} onClose={close}>
      <form onSubmit={submit} className={styles.editor}><fieldset disabled={busy}>
        {mode === "save" ? <>
          <div className={styles.modalChannel}><span>Canal do repasse</span><OtaBrand channel={draft.channel}/></div>
          <div className={styles.fields}><label>OTA<select value={draft.channel} onChange={e => { if (!draft.items.length || window.confirm("Trocar a OTA retira as reservas deste rascunho. Continuar?")) { setDraft({ ...draft, channel: e.target.value as OtaChannel, items: [] }); setDirty(true); } }}>{Object.entries(otaChannels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><label>Nome do lote<input autoFocus required minLength={2} maxLength={120} placeholder="Ex.: Hospedagens de outubro de 2026" value={draft.title} onChange={e => { setDraft({ ...draft, title: e.target.value }); setDirty(true); }}/></label><label>Data de vencimento · opcional<input type="date" value={draft.expectedDate} onChange={e => { setDraft({ ...draft, expectedDate: e.target.value }); setDirty(true); }}/></label></div>
          <div className={styles.find}><label>Adicionar reserva · código, hóspede ou suíte<input list="ota-batch-options" value={reference} disabled={optionsLoading} onChange={e => setReference(e.target.value)} placeholder={optionsLoading ? "Carregando reservas…" : "Selecione uma reserva"}/><datalist id="ota-batch-options">{eligible.map(o => <option key={o.reference} value={o.reference}>{o.label}</option>)}</datalist></label><button type="button" disabled={!choice || draft.items.length >= 50} onClick={add}>Adicionar</button></div>
          <p className={styles.hint}>{draft.channel === "expedia" ? "Expedia: a Stays informa o líquido da hospedagem. A comissão informada recompõe o bruto, sem novo desconto." : "A comissão sugerida pela Stays é editável. Confira se corresponde somente à hospedagem; zero precisa ser informado explicitamente."} Somente a hospedagem de cada reserva entra no lote. Extras, consumo e pagamentos Stays não são somados ao repasse.</p>
          <div className={styles.lines}>{draft.items.length ? draft.items.map((i, index) => <div className={styles.line} key={i.reference}><div><b>{i.label}</b><small>{draft.channel === "expedia" ? "Hospedagem · base líquida Stays" : "Hospedagem · base bruta Stays"}: {money(i.source)}</small></div><label>Comissão (R$)<input required aria-label={`Comissão de ${i.reference}`} type="number" inputMode="decimal" min="0" step="0.01" value={i.commission} onChange={e => { setDraft({ ...draft, items: draft.items.map((row, n) => n === index ? { ...row, commission: e.target.value } : row) }); setDirty(true); }}/></label><div><small>Líquido</small><b>{preview[index] ? money(preview[index]!.net_cents) : "Revisar comissão"}</b></div><button type="button" onClick={() => { setDraft({ ...draft, items: draft.items.filter((_, n) => n !== index) }); setDirty(true); }}>Retirar</button></div>) : <p className={styles.hint}>Selecione as reservas acima. Até 50 por lote.</p>}</div>
          <div className={styles.equation}><span>Bruto <b>{invalid ? "—" : money(totals.gross)}</b></span><span>Comissão <b>{invalid ? "—" : money(totals.commission)}</b></span><span>Líquido <b>{invalid ? "Revisar valores" : money(totals.net)}</b></span></div>
        </> : mode === "details" ? <>
          <div className={styles.lines}>{selected?.items.map(i => <div className={styles.line} key={i.charge_id}><div><Link href={gestaoPath(`/reservas/${encodeURIComponent(i.reference)}`)}><b>{i.reference} · {i.listing}</b></Link><small>Bruto {i.commission_confirmed === false && selected.channel === "expedia" ? "a conferir" : money(i.gross_cents)}</small></div><span>Comissão<br/><b>{i.commission_confirmed === false ? "A conferir" : money(i.commission_cents)}</b></span><span>Líquido<br/><b>{i.commission_confirmed === false && selected.channel !== "expedia" ? "A conferir" : money(i.net_cents)}</b></span></div>)}</div>
          {selected?.receipt_id ? <p className={styles.notice}>Baixa registrada em uma única entrada. <Link href={gestaoPath(`/financeiro/transacoes?receiptId=${selected.receipt_id}`)}>Ver entrada financeira</Link>. A conciliação bancária continua independente.</p> : null}
          <h4>Histórico do lote</h4><ol className={styles.history}>{selected?.history.map((h, index) => <li key={index}><b>{actionNames[h.action as keyof typeof actionNames] ?? h.action}</b><small>{new Date(h.created_at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}</small><span>{h.reason}</span></li>)}</ol>
        </> : mode === "receive" ? <>
          <div className={styles.equation}><span>{selected?.items.length} reservas</span><span>Líquido a receber <b>{money(savedTotals.net)}</b></span></div>
          <p className={styles.hint}>Uma entrada em Transações, pelo líquido do lote. Ao confirmar, o sistema atribui automaticamente cada parcela à hospedagem da reserva correspondente. A comissão já está descontada; extras e consumo ficam fora deste repasse.</p>
          <div className={styles.allocationPreview}><h4>Distribuição automática</h4>{selected?.items.map(item => <div key={item.charge_id}><span>{item.reference} · {item.listing}</span><strong>{money(item.net_cents)}</strong></div>)}</div>
          <p className={styles.notice}>Ao confirmar, será criada uma única entrada financeira por este lote, no valor líquido calculado acima. Não registre o mesmo depósito separadamente.</p><div className={styles.fields}><label>Data efetiva do recebimento<input required type="date" value={effectiveDate} onChange={e => { setEffectiveDate(e.target.value); setDirty(true); }}/></label><label>Conta financeira<select required value={account} onChange={e => { setAccount(e.target.value); setDirty(true); }}><option value="">Selecione uma conta</option>{accounts.filter(row => row.active && row.kind === "bank" && (!effectiveDate || effectiveDate >= row.openingDate)).map(row => <option key={row.id} value={row.name}>{row.name}</option>)}</select></label></div>{!accounts.some(row => row.active && row.kind === "bank") ? <p className={styles.hint}>Cadastre uma <Link href={gestaoPath("/financeiro/contas")}>conta bancária</Link> antes de baixar o lote.</p> : null}
          <p className={styles.hint}>Valores diferentes não serão ajustados automaticamente. Revise a comissão ou o recebimento antes da baixa.</p>
        </> : <><p className={styles.notice}>{mode === "reverse" ? selected?.receipt_created ? "As distribuições serão estornadas, a entrada criada pelo lote será cancelada e o lote voltará a ficar aberto. Isso corrige o registro; não faz devolução bancária." : "As distribuições serão estornadas e o lote ficará aberto. A entrada que já existia será preservada, sem destinos, em Transações." : "O lote sairá da lista ativa e suas reservas ficarão disponíveis novamente. O histórico será preservado."}</p><label>Motivo<input autoFocus required minLength={3} maxLength={300} value={reason} onChange={e => { setReason(e.target.value); setDirty(true); }}/></label></>}
      </fieldset><footer className={styles.modalFooter}><div aria-live="polite">{modalError ? <p role="alert">{modalError}</p> : invalid && mode === "save" ? <p>Informe uma comissão válida para cada reserva.</p> : <small>Totais calculados pelas reservas. Operações com histórico.</small>}</div><div className={styles.actions}>
        {selected?.status === "open" && ["save", "details"].includes(mode) ? <button type="button" className={styles.danger} disabled={busy} onClick={() => { if (!dirty || window.confirm("Descartar alterações e excluir o lote salvo?")) { setMode("cancel"); setDirty(false); setModalError(null); } }}>Excluir lote</button> : null}
        <button type="button" disabled={busy} onClick={close}>{mode === "details" ? "Fechar" : "Voltar"}</button>
        {mode !== "details" ? <button className={styles.primary} type="submit" disabled={busy || (mode === "save" && (invalid || optionsLoading || draft.items.length === 0)) || (mode === "receive" && (!effectiveDate || !account))}>{busy ? "Salvando…" : mode === "save" ? "Salvar lote" : mode === "receive" ? "Confirmar recebimento" : mode === "reverse" ? "Desfazer baixa" : "Excluir lote"}</button> : null}
      </div></footer></form>
    </FinanceDialog> : null}
  </section>;
}
