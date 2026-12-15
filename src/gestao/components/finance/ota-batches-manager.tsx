"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FinanceDialog } from "./finance-dialog";
import { OtaBrand } from "./ota-brand";
import { batchAmounts, batchTotals, otaChannels, type BatchInput, type OtaBatch, type OtaChannel } from "@/gestao/lib/finance/ota-batches";
import { batchDisplayTitle, batchDueState } from "@/gestao/lib/finance/ota-batch-policy";
import type { FinancialAccountChoice } from "@/gestao/lib/finance/financial-accounts";
import styles from "./ota-batches.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
import { BATCH_SORTS, BATCH_TABS, DEFAULT_FILTERS, DUE_FILTERS, batchMatches, batchNetKnown, commissionPending as hasPendingCommission, sortBatches, summarizeBatches, tabCounts, type BatchFilters } from "@/gestao/lib/finance/ota-batch-filters";

type Option = { reference: string; label: string; amountCents: number; commissionCents: number | null; channel: OtaChannel; batchId: string | null };
type Draft = { title: string; channel: OtaChannel; expectedDate: string; items: { reference: string; label: string; source: number; commission: string; iss: string }[] };
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const date = (v: string | null) => v ? new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(v + "T12:00:00Z")) : "Sem previsão";
const todayInFortaleza = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
};
const cents = (v: string) => v.trim() ? Math.round(Number(v.replace(",", ".")) * 100) : NaN;
// ISS (só Expedia): campo vazio vale zero.
const issCents = (v: string) => v.trim() ? cents(v) : 0;
const issText = (value: number | undefined) => ((value ?? 0) / 100).toFixed(2);
async function read(response: Response) { const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "Não foi possível carregar os dados."); return body; }
const blank = (): Draft => ({ title: "", channel: "booking", expectedDate: "", items: [] });
const actionNames = { save: "Composição salva", receive: "Baixa registrada", reverse: "Baixa desfeita", cancel: "Lote excluído" };
type PaymentsReport = { text: string; items: { referencia: string; motivo: string }[]; gravacaoLigada: boolean | null };

export function OtaBatchesManager({ initialStatus = "open", initialReference = "", initialTab = "all", initialBatch = null, initialNotice = "", accounts = [] }: {
  /** Lote que já chega aberto (link "Gerenciar lote" de um repasse). */
  initialBatch?: OtaBatch | null; initialNotice?: string; initialStatus?: string; initialReference?: string; initialTab?: BatchFilters["tab"]; accounts?: readonly FinancialAccountChoice[] }) {
  const [status, setStatus] = useState(initialStatus), [refresh, setRefresh] = useState(0);
  const [filters, setFilters] = useState<BatchFilters>({ ...DEFAULT_FILTERS, tab: initialTab });
  const [batches, setBatches] = useState<OtaBatch[]>([]), [count, setCount] = useState(0), [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState(initialNotice);
  const [selected, setSelected] = useState<OtaBatch | null>(initialBatch), [mode, setMode] = useState<BatchInput["action"] | "details" | null>(initialBatch ? "details" : null);
  // Ação começada de dentro do lote: "Voltar" retorna ao lote, e não à lista.
  const [insideBatch, setInsideBatch] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank), [options, setOptions] = useState<Option[]>([]), [optionsLoading, setOptionsLoading] = useState(false);
  const [reference, setReference] = useState(""), [reason, setReason] = useState(""), [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null), [dirty, setDirty] = useState(false);
  const [effectiveDate, setEffectiveDate] = useState(""), [account, setAccount] = useState("");
  const [receiveCommissions, setReceiveCommissions] = useState<Record<string, string>>({});
  const [receiveIss, setReceiveIss] = useState<Record<string, string>>({});
  const [syncing, setSyncing] = useState(false), [syncNotice, setSyncNotice] = useState("");
  const [paymentsBusy, setPaymentsBusy] = useState(false), [paymentsReport, setPaymentsReport] = useState<PaymentsReport | null>(null);
  const [today, setToday] = useState(todayInFortaleza);
  const retry = useRef<{ signature: string; requestId: string } | null>(null);
  const modalSequence = useRef(0);
  const [batchNotice, setBatchNotice] = useState("");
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
      // A conferência também tira do lote aberto a reserva cancelada sem pagamento.
      if (result.removed > 0) reload();
      if (result.added > 0) { setSyncNotice(`${result.added} ${result.added === 1 ? "reserva incluída" : "reservas incluídas"} em lotes automáticos.`); reload(); }
      else setSyncNotice("Lotes atualizados; nenhuma reserva nova para incluir.");
      if (result.removed > 0) setSyncNotice(current => `${current} ${result.removed} ${result.removed === 1 ? "reserva cancelada retirada" : "reservas canceladas retiradas"} de lotes a receber.`);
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
    // A API entrega 50 lotes por página; as abas e os filtros precisam da lista inteira da situação escolhida.
    (async () => {
      const all: OtaBatch[] = [];
      let total = 0;
      for (let page = 1; page <= 40; page++) {
        const body = await fetch(gestaoPath(`/api/lotes?page=${page}&status=${status}`), { signal: controller.signal, cache: "no-store" }).then(read);
        all.push(...body.batches); total = body.count;
        if (!body.batches.length || all.length >= total) break;
      }
      return { batches: all, count: total };
    })()
      .then(body => { setBatches(body.batches); setCount(body.count); setError(null); })
      .catch(caught => { if (!controller.signal.aborted) setError(caught.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [status, refresh]);
  const mayLeave = () => !busy && (!dirty || window.confirm("Descartar as alterações deste lote?"));
  function close() { if (mayLeave()) { modalSequence.current++; setMode(null); setSelected(null); } }
  /** Relê o lote aberto: a cópia da tela pode ser antiga (conferência automática, outra pessoa, voltar do navegador). */
  const refreshBatch = useCallback(async (id: string) => {
    const sequence = modalSequence.current;
    const body = await fetch(gestaoPath(`/api/lotes?id=${encodeURIComponent(id)}`), { cache: "no-store" }).then(read).catch(() => null) as { batch: OtaBatch } | null;
    if (!body || sequence !== modalSequence.current) return;
    setSelected(body.batch); setStatus(body.batch.status);
  }, []);
  const firstBatchId = useRef(initialBatch?.id);
  useEffect(() => { if (firstBatchId.current) void refreshBatch(firstBatchId.current); }, [refreshBatch]);
  function back() { if (!insideBatch || !selected) close(); else if (mayLeave()) void open("details", selected); }
  async function open(next: NonNullable<typeof mode>, batch: OtaBatch | null = null, suggestedReference = "") {
    const sequence = ++modalSequence.current;
    setInsideBatch(mode === "details" && next !== "details");
    setMode(next); setSelected(batch); setModalError(null); setBatchNotice(""); setDirty(false); setReason(""); setReference(""); retry.current = null;
    setDraft(batch ? { title: batchDisplayTitle(batch.title, batch.automation_key), channel: batch.channel, expectedDate: batch.expected_date ?? "", items: batch.items.map(i => ({ reference: i.reference, label: `${i.reference} · ${i.listing}`, source: i.source_cents, commission: i.commission_confirmed === false ? "" : (i.commission_cents / 100).toFixed(2), iss: issText(i.iss_cents) })) } : blank());
    if (next === "details" && batch) void refreshBatch(batch.id);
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
              commission: suggestion.commissionCents === null ? "" : (suggestion.commissionCents / 100).toFixed(2), iss: issText(0) }] : [])],
        }));
      } catch (caught) { if (sequence === modalSequence.current) setModalError(caught instanceof Error ? caught.message : "Reservas indisponíveis."); }
      finally { if (sequence === modalSequence.current) setOptionsLoading(false); }
    }
    if (next === "receive") { setEffectiveDate(""); setAccount(""); setReceiveCommissions(Object.fromEntries((batch?.items ?? []).filter(i => i.commission_confirmed === false).map(i => [i.reference, ""])));
      setReceiveIss(batch?.channel === "expedia" ? Object.fromEntries(batch.items.map(i => [i.reference, issText(i.iss_cents)])) : {}); }
  }
  // Dentro do lote, vale a versão mais nova que a lista trouxe (a conferência automática pode ter incluído uma reserva).
  const shown = selected ? batches.find(batch => batch.id === selected.id && batch.version > selected.version) ?? selected : null;
  const shownTotals = batchTotals(shown?.items ?? []), shownPending = shown ? hasPendingCommission(shown) : false;
  const shownDue = shown ? batchDueState(shown.status, shown.expected_date, today) : null;
  const preview = draft.items.map(i => { try { const iss = draft.channel === "expedia" ? issCents(i.iss) : 0; const a = batchAmounts(i.source, cents(i.commission), draft.channel, iss);
    return { gross_cents: a.grossCents, commission_cents: cents(i.commission), net_cents: a.netCents, iss_cents: iss }; } catch { return null; } });
  const totals = batchTotals(preview.filter(i => i !== null));
  const invalid = preview.some(i => !i) || !Object.values(totals).every(Number.isSafeInteger);
  const eligible = options.filter(o => o.channel === draft.channel && (!o.batchId || o.batchId === selected?.id) && !draft.items.some(i => i.reference === o.reference));
  const choice = eligible.find(o => o.reference === reference);
  function add() {
    if (!choice) return;
    setDraft({ ...draft, items: [...draft.items, { reference: choice.reference, label: choice.label, source: choice.amountCents, commission: choice.commissionCents === null ? "" : (choice.commissionCents / 100).toFixed(2), iss: issText(0) }] }); setReference(""); setDirty(true);
  }
  const pendingReceive = mode === "receive" ? (selected?.items ?? []).filter(i => i.commission_confirmed === false) : [];
  const receiveCommissionsInvalid = pendingReceive.some(i => { const value = cents(receiveCommissions[i.reference] ?? ""); return !Number.isSafeInteger(value) || value < 0; });
  // Expedia: o ISS de cada reserva é conferido na baixa; o repasse (o que cai na conta) = líquido + ISS.
  const receiveExpedia = mode === "receive" && selected?.channel === "expedia";
  const receiveIssValue = (item: OtaBatch["items"][number]) => receiveExpedia ? issCents(receiveIss[item.reference] ?? issText(item.iss_cents)) : item.iss_cents ?? 0;
  const receiveIssInvalid = receiveExpedia && (selected?.items ?? []).some(i => { const value = receiveIssValue(i); return !Number.isSafeInteger(value) || value < 0; });
  const receiveIssChanged = receiveExpedia && (selected?.items ?? []).some(i => receiveIssValue(i) !== (i.iss_cents ?? 0));
  const receiveTotals = batchTotals((selected?.items ?? []).map(i => ({ ...i, iss_cents: receiveIssInvalid ? 0 : receiveIssValue(i) })));
  const visible = useMemo(() => sortBatches(batches.filter(batch => batchMatches(batch, filters, today)), filters.sort), [batches, filters, today]);
  const counts = useMemo(() => tabCounts(batches, filters, today), [batches, filters, today]);
  const summary = useMemo(() => summarizeBatches(visible, today), [visible, today]);
  const filtering = filters.query.trim() !== "" || filters.due !== "all" || filters.from !== "" || filters.to !== "";
  const setFilter = <K extends keyof BatchFilters>(key: K, value: BatchFilters[K]) => setFilters(current => ({ ...current, [key]: value }));
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (busy || !mode || mode === "details") return;
    const payload = { id: selected?.id ?? null, expectedVersion: selected?.version ?? 0, action: mode,
      title: draft.title, channel: draft.channel, expectedDate: draft.expectedDate || null,
      items: draft.items.map(i => ({ reference: i.reference, commissionCents: cents(i.commission.trim() || (mode === "receive" ? receiveCommissions[i.reference] ?? "" : "")), sourceCents: i.source,
        commissionConfirmed: true, issCents: draft.channel === "expedia" ? issCents(mode === "receive" ? receiveIss[i.reference] ?? i.iss : i.iss) : 0 })),
      reason: reason || (mode === "save" ? "Organização manual do lote" : "Recebimento do repasse OTA"),
      receiptId: null, effectiveDate, account };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    setBusy(true); setModalError(null);
    try {
      // Expedia com comissão a conferir ou ISS alterado: o líquido já vem da Stays. Antes da baixa, grava a comissão
      // (só recompõe o bruto) e o ISS informados aqui e só então registra o recebimento, na versão seguinte do lote.
      let expectedVersion = payload.expectedVersion;
      if (mode === "receive" && selected && (pendingReceive.length || receiveIssChanged)) {
        const save = { id: selected.id, expectedVersion, action: "save" as const, title: batchDisplayTitle(selected.title, selected.automation_key), channel: selected.channel,
          expectedDate: selected.expected_date, items: selected.items.map(i => ({ reference: i.reference, sourceCents: i.source_cents, commissionConfirmed: true,
            commissionCents: i.commission_confirmed === false ? cents(receiveCommissions[i.reference] ?? "") : i.commission_cents,
            ...(selected.channel === "expedia" ? { issCents: receiveIssValue(i) } : {}) })),
          reason: pendingReceive.length ? "Comissão confirmada na baixa do lote" : "ISS da Expedia conferido na baixa do lote", receiptId: null, effectiveDate: "", account: "", requestId: crypto.randomUUID() };
        await fetch(gestaoPath("/api/lotes"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(save) }).then(read);
        expectedVersion += 1;
        setSelected({ ...selected, version: expectedVersion, items: selected.items.map((i, index) => {
          const amounts = batchAmounts(i.source_cents, save.items[index].commissionCents, selected.channel, receiveIssValue(i));
          return { ...i, commission_confirmed: true, iss_cents: receiveIssValue(i), commission_cents: save.items[index].commissionCents, gross_cents: amounts.grossCents, net_cents: amounts.netCents };
        }) });
        retry.current = null;
      }
      const requestId = retry.current?.requestId ?? crypto.randomUUID();
      await fetch(gestaoPath("/api/lotes"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, expectedVersion, requestId }) }).then(read);
      setNotice(actionNames[mode]); setStatus(mode === "receive" ? "received" : mode === "cancel" ? "cancelled" : "open"); setDirty(false); reload();
      // Começou de dentro do lote: continua nele, já atualizado. Excluir, ou falha ao reler, volta para a lista.
      const fresh = insideBatch && selected && mode !== "cancel"
        ? await fetch(gestaoPath(`/api/lotes?id=${encodeURIComponent(selected.id)}`), { cache: "no-store" }).then(read).catch(() => null) as { batch: OtaBatch } | null : null;
      modalSequence.current++; setInsideBatch(false);
      if (fresh) { setSelected(fresh.batch); setMode("details"); setBatchNotice(actionNames[mode]); } else { setSelected(null); setMode(null); }
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Não foi possível concluir."); }
    finally { setBusy(false); }
  }
  return <section className={styles.page}>
    <header className={styles.heading}><div><p>Hospedagem · repasses por canal</p><h1>Lotes</h1><span>Cada lote reúne hospedagens de uma OTA. Confira a comissão e registre o repasse líquido quando chegar à conta.</span></div><button className={styles.primary} onClick={() => open("save")}>Novo lote</button></header>
    {initialReference ? <div className={styles.reservationPrompt}><div><b>Reserva {initialReference}</b><span>Somente a hospedagem entra no lote. Extras e consumo são recebidos diretamente pela pousada.</span></div><button type="button" className={styles.primary} onClick={() => open("save", null, initialReference)}>Criar lote com esta reserva</button><small>Se já houver um lote aberto da mesma OTA, use “Editar lote · adicionar reserva” abaixo.</small></div> : null}
    <div className={styles.toolbar}><nav aria-label="Situação dos lotes">{[["open", "A receber"], ["received", "Recebidos"], ["cancelled", "Excluídos"]].map(([key, label]) => <button key={key} aria-pressed={status === key} onClick={() => { if (key === status) reload(); else { setStatus(key); setLoading(true); } }}>{label}</button>)}</nav><div className={styles.actions}><button onClick={() => void sync()} disabled={syncing}>{syncing ? "Conferindo reservas…" : "Conferir novos lotes"}</button><button onClick={() => void checkPayments()} disabled={paymentsBusy}>{paymentsBusy ? "Conferindo pagamentos… (pode levar alguns minutos)" : "Conferir pagamentos da Stays"}</button></div></div>
    <div className={styles.otaTabs} role="tablist" aria-label="Lotes por OTA">{BATCH_TABS.map(tab => <button key={tab.key} type="button" role="tab" aria-selected={filters.tab === tab.key} data-channel={tab.key} onClick={() => setFilter("tab", tab.key)}><span>{tab.label}</span><small>{loading ? "…" : counts[tab.key]}</small></button>)}</div>
    <div className={styles.filters}>
      <label className={styles.search}><span>Buscar</span><input type="search" value={filters.query} onChange={e => setFilter("query", e.target.value)} placeholder="Nome do lote, reserva, suíte ou entrada"/></label>
      <label><span>Situação do prazo</span><select value={filters.due} onChange={e => setFilter("due", e.target.value as BatchFilters["due"])}>{DUE_FILTERS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
      <label><span>Vencimento de</span><input type="date" value={filters.from} max={filters.to || undefined} onChange={e => setFilter("from", e.target.value)}/></label>
      <label><span>até</span><input type="date" value={filters.to} min={filters.from || undefined} onChange={e => setFilter("to", e.target.value)}/></label>
      <label><span>Ordenar por</span><select value={filters.sort} onChange={e => setFilter("sort", e.target.value as BatchFilters["sort"])}>{BATCH_SORTS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
      {filtering ? <button type="button" className={styles.clearFilters} onClick={() => setFilters(current => ({ ...DEFAULT_FILTERS, tab: current.tab, sort: current.sort }))}>Limpar filtros</button> : null}
    </div>
    {!loading && !error ? <dl className={styles.summary}>
      <div><dt>Lotes</dt><dd>{summary.count}</dd></div>
      <div><dt>{status === "received" ? "Repasse recebido" : status === "cancelled" ? "Repasse dos excluídos" : "Repasse a receber"}</dt><dd>{money(summary.netCents)}</dd></div>
      {status === "open" ? <div data-tone={summary.overdue ? "alert" : undefined}><dt>Atrasados</dt><dd>{summary.overdue}{summary.overdue ? <small>{money(summary.overdueCents)}</small> : null}</dd></div> : null}
      {status === "open" ? <div data-tone={summary.commissionPending ? "warn" : undefined}><dt>Comissão a conferir</dt><dd>{summary.commissionPending}</dd></div> : null}
    </dl> : null}
    {syncNotice ? <p role="status" className={styles.syncNotice}>{syncNotice}</p> : null}
    {paymentsReport ? <div role="status" className={styles.notice}>
      <p>{paymentsReport.text}</p>
      {paymentsReport.gravacaoLigada === false ? <p>A gravação automática está desligada: a sincronização diária também só simula, sem dar baixa nem registrar entradas.</p> : null}
      {paymentsReport.gravacaoLigada ? <p>A sincronização diária grava de verdade; esta conferência é só uma simulação.</p> : null}
      {paymentsReport.items.length ? <><p><b>Para conferir: {paymentsReport.items.length}</b></p><ul className={styles.history}>{paymentsReport.items.slice(0, 300).map((item, index) => <li key={index}><b>{item.referencia}</b><span>{item.motivo}</span></li>)}</ul></> : null}
    </div> : null}
    {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
    {loading ? <p role="status" className={styles.empty}>Carregando lotes…</p> : error ? <p role="alert" className={styles.empty}>{error}</p> : !batches.length ? <div className={styles.empty}><h2>{status === "open" ? "Nenhum lote a receber" : "Nenhum lote nesta situação"}</h2><p>{status === "open" ? "As reservas elegíveis serão agrupadas automaticamente. Você também pode criar um lote manual." : "Os lotes aparecerão aqui após a operação."}</p>{status === "open" ? <button type="button" className={styles.primary} onClick={() => open("save")}>Criar primeiro lote</button> : null}</div> : !visible.length ? <div className={styles.empty}><h2>Nenhum lote encontrado</h2><p>Nenhum lote {filters.tab === "all" ? "" : `da ${otaChannels[filters.tab]} `}corresponde aos filtros escolhidos.</p>{filtering ? <button type="button" onClick={() => setFilters(current => ({ ...DEFAULT_FILTERS, tab: current.tab, sort: current.sort }))}>Limpar filtros</button> : null}</div> : <div className={styles.list}>{visible.map(batch => { const sum = batchTotals(batch.items); const commissionPending = hasPendingCommission(batch); const canReceive = batch.items.length > 0 && batchNetKnown(batch); const dueState = batchDueState(batch.status, batch.expected_date, today); return <article className={styles.card} data-channel={batch.channel} data-overdue={dueState === "overdue"} key={batch.id}>
      <header className={styles.cardHeader}><div className={styles.cardIdentity}><div className={styles.cardTopline}><OtaBrand channel={batch.channel}/><span className={styles.batchStatus} data-status={dueState === "overdue" ? "overdue" : batch.status}>{dueState === "overdue" ? "Atrasado" : batch.status === "received" ? "Recebido" : batch.status === "cancelled" ? "Excluído" : "A receber"}</span></div><h2>{batchDisplayTitle(batch.title, batch.automation_key)}</h2><div className={styles.dueLine}><span>{batch.status === "received" ? "Venceu em" : "Vencimento"}</span>{batch.expected_date ? <time dateTime={batch.expected_date}>{date(batch.expected_date)}</time> : <strong>A definir</strong>}{dueState === "today" ? <b>Vence hoje</b> : null}{dueState === "overdue" ? <b>Prazo vencido</b> : null}</div><p className={styles.cardMeta}><span>{batch.items.length} {batch.items.length === 1 ? "reserva" : "reservas"}</span>{batch.status === "received" ? <span>Recebido em {date(batch.receipt?.effective_date ?? null)}</span> : null}{batch.automation_key ? <span>Agrupamento automático</span> : null}{batch.status === "received" && batch.receipt_id && batch.receipt ? <Link href={gestaoPath(`/financeiro/transacoes?receiptId=${batch.receipt_id}`)}>Entrada {batch.receipt.receipt_code}</Link> : null}</p>{commissionPending ? <p className={styles.pendingCommission}>{batch.channel === "expedia" ? "Comissão a conferir · o líquido já vem da Stays, então o recebimento pode ser registrado. A comissão serve só para recompor o bruto." : "Comissão a conferir · edite o lote antes de registrar o recebimento."}</p> : null}</div></header>
      <dl className={styles.cardTotals}><div><dt>Hospedagem bruta</dt><dd>{commissionPending && batch.channel === "expedia" ? "A conferir" : money(sum.gross)}</dd></div><div><dt>Comissão da OTA</dt><dd>{commissionPending ? "A conferir" : `− ${money(sum.commission)}`}</dd></div>{batch.channel === "expedia" ? <><div><dt>Líquido</dt><dd>{money(sum.net)}</dd></div><div><dt>ISS</dt><dd>+ {money(sum.iss)}</dd></div></> : null}<div className={styles.cardNet}><dt>{batch.status === "received" ? "Repasse recebido" : batch.channel === "expedia" ? "Repasse na conta" : "Líquido do repasse"}</dt><dd>{commissionPending && batch.channel !== "expedia" ? "A conferir" : money(sum.transfer)}</dd></div></dl>
      <div className={styles.actions}><button onClick={() => open("details", batch)}>Ver reservas e histórico</button>{batch.status === "open" ? <><button onClick={() => open("save", batch, initialReference || undefined)}>Editar lote{initialReference ? " · adicionar reserva" : ""}</button><button className={styles.primary} disabled={!canReceive} title={!canReceive && commissionPending ? "Confirme todas as comissões antes da baixa" : undefined} onClick={() => open("receive", batch)}>Registrar recebimento</button></> : batch.status === "received" ? <button onClick={() => open("reverse", batch)}>Desfazer baixa</button> : null}</div>
    </article>; })}</div>}
    {!loading && !error && batches.length ? <p className={styles.pagination}>{visible.length === count ? `${count} ${count === 1 ? "lote" : "lotes"}` : `Mostrando ${visible.length} de ${count} lotes`}</p> : null}
    {mode ? <FinanceDialog title={mode === "save" ? selected ? "Editar lote" : "Novo lote" : mode === "receive" ? "Registrar recebimento do lote" : mode === "reverse" ? "Desfazer baixa" : mode === "cancel" ? "Excluir lote" : selected ? batchDisplayTitle(selected.title, selected.automation_key) : "Lote"} busy={busy} onClose={close}>
      <form onSubmit={submit} className={styles.editor}><fieldset disabled={busy}>
        {mode === "save" ? <>
          <div className={styles.modalChannel}><span>Canal do repasse</span><OtaBrand channel={draft.channel}/></div>
          <div className={styles.fields}><label>OTA<select value={draft.channel} onChange={e => { if (!draft.items.length || window.confirm("Trocar a OTA retira as reservas deste rascunho. Continuar?")) { setDraft({ ...draft, channel: e.target.value as OtaChannel, items: [] }); setDirty(true); } }}>{Object.entries(otaChannels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><label>Nome do lote<input autoFocus required minLength={2} maxLength={120} placeholder="Ex.: Hospedagens de outubro de 2026" value={draft.title} onChange={e => { setDraft({ ...draft, title: e.target.value }); setDirty(true); }}/></label><label>Data de vencimento · opcional<input type="date" value={draft.expectedDate} onChange={e => { setDraft({ ...draft, expectedDate: e.target.value }); setDirty(true); }}/></label></div>
          <div className={styles.find}><label>Adicionar reserva · código, hóspede ou suíte<input list="ota-batch-options" value={reference} disabled={optionsLoading} onChange={e => setReference(e.target.value)} placeholder={optionsLoading ? "Carregando reservas…" : "Selecione uma reserva"}/><datalist id="ota-batch-options">{eligible.map(o => <option key={o.reference} value={o.reference}>{o.label}</option>)}</datalist></label><button type="button" disabled={!choice || draft.items.length >= 50} onClick={add}>Adicionar</button></div>
          <p className={styles.hint}>{draft.channel === "expedia" ? "Expedia: a Stays informa o líquido da hospedagem. A comissão informada recompõe o bruto, sem novo desconto, e o ISS soma ao líquido: repasse na conta = líquido + ISS." : "A comissão sugerida pela Stays é editável. Confira se corresponde somente à hospedagem; zero precisa ser informado explicitamente."} Somente a hospedagem de cada reserva entra no lote. Extras, consumo e pagamentos Stays não são somados ao repasse.</p>
          <div className={styles.lines}>{draft.items.length ? draft.items.map((i, index) => <div className={styles.line} key={i.reference}><div><b>{i.label}</b><small>{draft.channel === "expedia" ? "Hospedagem · base líquida Stays" : "Hospedagem · base bruta Stays"}: {money(i.source)}</small></div><label>Comissão (R$)<input required aria-label={`Comissão de ${i.reference}`} type="number" inputMode="decimal" min="0" step="0.01" value={i.commission} onChange={e => { setDraft({ ...draft, items: draft.items.map((row, n) => n === index ? { ...row, commission: e.target.value } : row) }); setDirty(true); }}/></label>{draft.channel === "expedia" ? <label>ISS (R$)<input aria-label={`ISS de ${i.reference}`} type="number" inputMode="decimal" min="0" step="0.01" value={i.iss} onChange={e => { setDraft({ ...draft, items: draft.items.map((row, n) => n === index ? { ...row, iss: e.target.value } : row) }); setDirty(true); }}/></label> : null}<div><small>{draft.channel === "expedia" ? "Líquido · repasse" : "Líquido"}</small><b>{preview[index] ? draft.channel === "expedia" ? `${money(preview[index]!.net_cents)} · ${money(preview[index]!.net_cents + preview[index]!.iss_cents)}` : money(preview[index]!.net_cents) : "Revisar valores"}</b></div><button type="button" onClick={() => { setDraft({ ...draft, items: draft.items.filter((_, n) => n !== index) }); setDirty(true); }}>Retirar</button></div>) : <p className={styles.hint}>Selecione as reservas acima. Até 50 por lote.</p>}</div>
          <div className={styles.equation}><span>Bruto <b>{invalid ? "—" : money(totals.gross)}</b></span><span>Comissão <b>{invalid ? "—" : money(totals.commission)}</b></span><span>Líquido <b>{invalid ? "Revisar valores" : money(totals.net)}</b></span>{draft.channel === "expedia" ? <><span>ISS <b>{invalid ? "—" : money(totals.iss)}</b></span><span>Repasse na conta <b>{invalid ? "—" : money(totals.transfer)}</b></span></> : null}</div>
        </> : mode === "details" && shown ? <>
          {batchNotice ? <p role="status" className={styles.notice}>{batchNotice}.</p> : null}
          <div className={styles.cardTopline}><OtaBrand channel={shown.channel}/><span className={styles.batchStatus} data-status={shownDue === "overdue" ? "overdue" : shown.status}>{shownDue === "overdue" ? "Atrasado" : shown.status === "received" ? "Recebido" : shown.status === "cancelled" ? "Excluído" : "A receber"}</span></div>
          <p className={styles.batchMeta}>{shown.items.length} {shown.items.length === 1 ? "reserva" : "reservas"} · Vencimento: {shown.expected_date ? date(shown.expected_date) : "a definir"}{shown.status === "received" && shown.receipt ? ` · Recebido em ${date(shown.receipt.effective_date)}` : ""}</p>
          <div className={styles.equation}><span>Bruto <b>{shownPending ? "A conferir" : money(shownTotals.gross)}</b></span><span>Comissão <b>{shownPending ? "A conferir" : money(shownTotals.commission)}</b></span>{shown.channel === "expedia" ? <><span>Líquido <b>{money(shownTotals.net)}</b></span><span>ISS <b>{money(shownTotals.iss)}</b></span></> : null}<span>{shown.status === "received" ? "Repasse recebido" : "Repasse"} <b>{shownPending && shown.channel !== "expedia" ? "A conferir" : money(shownTotals.transfer)}</b></span></div>
          <div className={styles.lines}>{shown?.items.map(i => <div className={styles.line} key={i.charge_id}><div><Link href={gestaoPath(`/reservas/${encodeURIComponent(i.reference)}`)}><b>{i.reference} · {i.listing}</b></Link><small>Bruto {i.commission_confirmed === false && shown.channel === "expedia" ? "a conferir" : money(i.gross_cents)}</small></div><span>Comissão<br/><b>{i.commission_confirmed === false ? "A conferir" : money(i.commission_cents)}</b></span><span>Líquido<br/><b>{i.commission_confirmed === false && shown.channel !== "expedia" ? "A conferir" : money(i.net_cents)}</b></span>{shown.channel === "expedia" ? <span>ISS · repasse<br/><b>{money(i.iss_cents ?? 0)} · {money(i.net_cents + (i.iss_cents ?? 0))}</b></span> : null}</div>)}</div>
          {shown?.receipt_id ? <p className={styles.notice}>Baixa registrada em uma única entrada. <Link href={gestaoPath(`/financeiro/transacoes?receiptId=${shown.receipt_id}`)}>Ver entrada financeira</Link>. A conciliação bancária continua independente.</p> : null}
          <h4>Histórico do lote</h4><ol className={styles.history}>{shown?.history.map((h, index) => <li key={index}><b>{actionNames[h.action as keyof typeof actionNames] ?? h.action}</b><small>{new Date(h.created_at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}</small><span>{h.reason}</span></li>)}</ol>
        </> : mode === "receive" ? <>
          <div className={styles.equation}><span>{selected?.items.length} reservas</span><span>Líquido <b>{money(receiveTotals.net)}</b></span>{receiveExpedia ? <span>ISS <b>{receiveIssInvalid ? "Revisar ISS" : money(receiveTotals.iss)}</b></span> : null}<span>Repasse a receber <b>{receiveIssInvalid ? "—" : money(receiveTotals.transfer)}</b></span></div>
          <p className={styles.hint}>Uma entrada em Transações, pelo repasse do lote{receiveExpedia ? " (líquido + ISS)" : ""}. Ao confirmar, o sistema atribui automaticamente cada parcela à hospedagem da reserva correspondente. A comissão já está descontada; extras e consumo ficam fora deste repasse.</p>
          {pendingReceive.length ? <div className={styles.allocationPreview}><h4>Comissão da Expedia a confirmar</h4><p className={styles.hint}>O líquido já veio da Stays e não muda. Informe a comissão de cada reserva (zero, se não souber ou não houver) só para registrar o bruto; ela fica gravada no histórico do lote antes da baixa.</p>{pendingReceive.map(item => <label key={item.charge_id} className={styles.commissionField}><span>{item.reference} · {item.listing}</span><input required type="number" inputMode="decimal" min="0" step="0.01" aria-label={`Comissão de ${item.reference}`} value={receiveCommissions[item.reference] ?? ""} onChange={e => { setReceiveCommissions(current => ({ ...current, [item.reference]: e.target.value })); setDirty(true); }}/></label>)}</div> : null}
          {receiveExpedia ? <div className={styles.allocationPreview}><h4>ISS da Expedia</h4><p className={styles.hint}>A Expedia soma o ISS ao líquido e transfere o total. Informe o ISS de cada reserva (zero, se não houver) para o repasse bater com o extrato. O ISS fica na entrada, sem destino; cada reserva recebe só o líquido.</p>{selected?.items.map(item => <label key={item.charge_id} className={styles.commissionField}><span>{item.reference} · {item.listing}</span><input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`ISS de ${item.reference}`} value={receiveIss[item.reference] ?? issText(item.iss_cents)} onChange={e => { setReceiveIss(current => ({ ...current, [item.reference]: e.target.value })); setDirty(true); }}/></label>)}</div> : null}
          <div className={styles.allocationPreview}><h4>Distribuição automática</h4>{selected?.items.map(item => <div key={item.charge_id}><span>{item.reference} · {item.listing}</span><strong>{money(item.net_cents)}</strong></div>)}</div>
          <p className={styles.notice}>Ao confirmar, será criada uma única entrada financeira por este lote, no valor do repasse calculado acima. Não registre o mesmo depósito separadamente.</p><div className={styles.fields}><label>Data efetiva do recebimento<input required type="date" value={effectiveDate} onChange={e => { setEffectiveDate(e.target.value); setDirty(true); }}/></label><label>Conta financeira<select required value={account} onChange={e => { setAccount(e.target.value); setDirty(true); }}><option value="">Selecione uma conta</option>{accounts.filter(row => row.active && row.kind === "bank" && (!effectiveDate || effectiveDate >= row.openingDate)).map(row => <option key={row.id} value={row.name}>{row.name}</option>)}</select></label></div>{!accounts.some(row => row.active && row.kind === "bank") ? <p className={styles.hint}>Cadastre uma <Link href={gestaoPath("/financeiro/contas")}>conta bancária</Link> antes de baixar o lote.</p> : null}
          <p className={styles.hint}>Valores diferentes não serão ajustados automaticamente. Revise a comissão ou o recebimento antes da baixa.</p>
        </> : <><p className={styles.notice}>{mode === "reverse" ? selected?.receipt_created ? "As distribuições serão estornadas, a entrada criada pelo lote será cancelada e o lote voltará a ficar aberto. Isso corrige o registro; não faz devolução bancária." : "As distribuições serão estornadas e o lote ficará aberto. A entrada que já existia será preservada, sem destinos, em Transações." : "O lote sairá da lista ativa e suas reservas ficarão disponíveis novamente. O histórico será preservado."}</p><label>Motivo<input autoFocus required minLength={3} maxLength={300} value={reason} onChange={e => { setReason(e.target.value); setDirty(true); }}/></label></>}
      </fieldset><footer className={styles.modalFooter}><div aria-live="polite">{modalError ? <p role="alert">{modalError}</p> : invalid && mode === "save" ? <p>Informe uma comissão válida para cada reserva.</p> : <small>{mode === "details" && shown?.status === "received" ? "Para mudar a composição ou a comissão, desfaça a baixa primeiro." : "Totais calculados pelas reservas. Operações com histórico."}</small>}</div><div className={styles.actions}>
        {selected?.status === "open" && ["save", "details"].includes(mode) ? <button type="button" className={styles.danger} disabled={busy} onClick={() => { if (!dirty || window.confirm("Descartar alterações e excluir o lote salvo?")) { if (mode === "details") void open("cancel", shown); else { setMode("cancel"); setDirty(false); setModalError(null); } } }}>Excluir lote</button> : null}
        <button type="button" disabled={busy} onClick={back}>{mode === "details" ? "Fechar" : insideBatch ? "Voltar ao lote" : "Voltar"}</button>
        {mode === "details" && shown?.status === "open" ? <><button type="button" onClick={() => open("save", shown)}>Editar lote</button><button type="button" className={styles.primary} disabled={!shown.items.length || !batchNetKnown(shown)} title={shown.items.length && !batchNetKnown(shown) ? "Confirme todas as comissões antes da baixa" : undefined} onClick={() => open("receive", shown)}>Registrar recebimento</button></> : null}
        {mode === "details" && shown?.status === "received" ? <button type="button" onClick={() => open("reverse", shown)}>Desfazer baixa</button> : null}
        {mode !== "details" ? <button className={styles.primary} type="submit" disabled={busy || (mode === "save" && (invalid || optionsLoading || draft.items.length === 0)) || (mode === "receive" && (!effectiveDate || !account || receiveCommissionsInvalid || receiveIssInvalid))}>{busy ? "Salvando…" : mode === "save" ? "Salvar lote" : mode === "receive" ? "Confirmar recebimento" : mode === "reverse" ? "Desfazer baixa" : "Excluir lote"}</button> : null}
      </div></footer></form>
    </FinanceDialog> : null}
  </section>;
}
