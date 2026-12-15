"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { batchHref } from "@/gestao/lib/finance/ota-batches";
import { FinanceDialog } from "./finance-dialog";
import { distributionBalance, type DistributionState, type StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import styles from "./receipt-distribution.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
type Line = { charge: StayCharge; amount: string; originalCents: number };
type ReservationOption = { reference: string; guestName: string; checkInDate: string | null; checkOutDate: string | null; pendingCents: number; otaLodgingPending: boolean; batchId?: string; channelUnknown: boolean };
const RESULTS_PAGE_SIZE = 24;
const cents = (value: string) => Math.round(Number(value.replace(",", ".")) * 100);
const date = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
async function bodyOrError(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Não foi possível carregar os dados. Tente novamente.");
  return body;
}
export function ReceiptDistributionEditor({ receiptId, onClose, onSaved, initialReference = "" }: { receiptId: string; onClose: () => void; onSaved: (linkedToInitialReference: boolean) => void; initialReference?: string }) {
  const [store, setStore] = useState<DistributionState | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [options, setOptions] = useState<ReservationOption[]>([]);
  const [optionsError, setOptionsError] = useState(false);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [reference, setReference] = useState(initialReference);
  const [query, setQuery] = useState("");
  const [selectedOption, setSelectedOption] = useState<ReservationOption | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(RESULTS_PAGE_SIZE);
  const [choices, setChoices] = useState<StayCharge[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingChoices, setLoadingChoices] = useState(Boolean(initialReference));
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const retry = useRef<{ signature: string; requestId: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(gestaoPath(`/api/financeiro/recebimentos/${receiptId}/distribuicoes`), { signal: controller.signal, cache: "no-store" })
      .then(bodyOrError).then((state: DistributionState) => {
        setStore(state); setLines(state.items.map(item => ({ charge: item.charge, amount: (item.amountCents / 100).toFixed(2), originalCents: item.amountCents })));
      }).catch(caught => { if (!controller.signal.aborted) setError(caught.message); });
    return () => controller.abort();
  }, [receiptId]);
  useEffect(() => {
    const term = query.trim();
    if (!searchOpen || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(gestaoPath(`/api/reservations/options?q=${encodeURIComponent(term)}`), { signal: controller.signal, cache: "no-store" })
        .then(bodyOrError)
        .then(body => { if (!controller.signal.aborted) { setOptions(body.options ?? []); setOptionsError(false); } })
        .catch(() => { if (!controller.signal.aborted) setOptionsError(true); })
        .finally(() => { if (!controller.signal.aborted) setOptionsLoading(false); });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, searchOpen]);
  useEffect(() => {
    if (!reference) return;
    const controller = new AbortController();
    fetch(gestaoPath("/api/financeiro/recebimentos/cobrancas"), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference }), signal: controller.signal }).then(bodyOrError)
      .then(body => { setChoices(body.charges); setLines(current => current.map(line => ({ ...line,
        charge: (body.charges as StayCharge[]).find(charge => charge.id === line.charge.id) ?? line.charge }))); })
      .catch(caught => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Não foi possível localizar as cobranças."); })
      .finally(() => { if (!controller.signal.aborted) setLoadingChoices(false); });
    return () => controller.abort();
  }, [reference]);
  const balance = distributionBalance(store?.amountCents ?? 0, lines.map(line => ({ amountCents: cents(line.amount) || 0 })));
  const searchTerm = query.trim();
  const matches = options;
  const visibleMatches = matches.slice(0, visibleCount);
  const chooseReservation = (next: string, option: ReservationOption | null = null) => {
    setReference(next); setSelectedOption(option); setQuery(""); setSearchOpen(false); setVisibleCount(RESULTS_PAGE_SIZE);
    setChoices([]); setError(null); setLoadingChoices(Boolean(next));
  };
  const invalid = balance.remainingCents < 0 || lines.some(line => !Number.isSafeInteger(cents(line.amount)) || cents(line.amount) <= 0
    || cents(line.amount) > (line.charge.kind === "lodging" && line.charge.collectionMode === "ota" ? line.originalCents : line.charge.amountCents - line.charge.distributedCents + line.originalCents));
  const close = () => { if (!busy && (!dirty || window.confirm("Descartar as alterações desta distribuição?"))) onClose(); };
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!store || invalid || busy || loadingChoices) return;
    const payload = { expectedVersion: store.version, items: lines.map(line => ({ chargeId: line.charge.id, amountCents: cents(line.amount) })) };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    setBusy(true); setError(null);
    try {
      await fetch(gestaoPath(`/api/financeiro/recebimentos/${receiptId}/distribuicoes`), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, requestId: retry.current.requestId }) }).then(bodyOrError);
      onSaved(lines.some(line => line.charge.reservationReference === initialReference && cents(line.amount) > 0));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }
  const chosenBatchId = choices.find(charge => charge.kind === "lodging" && charge.collectionMode === "ota")?.settlement?.batchId;
  return <FinanceDialog title="Distribuir recebimento" busy={busy} onClose={close}><form onSubmit={save} className={styles.editor}>
    {store ? <>
      <div className={styles.summary}><div><span>{store.receiptCode} · recebido</span><strong>{money(store.amountCents)}</strong></div><div><span>Distribuído</span><strong>{money(balance.distributedCents)}</strong></div><div className={styles.remaining}><span>{balance.remainingCents < 0 ? "Excedente" : "Sem destino"}</span><strong>{money(Math.abs(balance.remainingCents))}</strong></div></div>
      <p className={styles.hint}>Busque a reserva; veja se o saldo é direto, de lote ou precisa de conferência.</p>
      <fieldset disabled={busy || store.cancelled} className={styles.fields}>
        <div className={styles.find}><div className={styles.reservationSearch}><label htmlFor="distribution-reservation">Buscar reserva por hóspede ou código<input id="distribution-reservation" type="search" role="combobox" aria-autocomplete="list" autoComplete="off" placeholder="Digite nome ou código" value={query} aria-controls="distribution-reservation-results" aria-expanded={searchOpen && searchTerm.length >= 2} onFocus={() => setSearchOpen(true)} onKeyDown={event => { if (event.key === "Escape") setSearchOpen(false); if (event.key === "Enter" && !optionsLoading && matches.length === 1 && matches[0].pendingCents > 0) { event.preventDefault(); chooseReservation(matches[0].reference, matches[0]); } }} onChange={event => { setQuery(event.target.value); setReference(""); setSelectedOption(null); setOptions([]); setOptionsError(false); setOptionsLoading(event.target.value.trim().length >= 2); setVisibleCount(RESULTS_PAGE_SIZE); setChoices([]); setLoadingChoices(false); setSearchOpen(true); setError(null); }}/></label>
          {reference ? <p className={styles.selectedReservation}>Selecionada: <strong>{selectedOption ? `${selectedOption.guestName} · ${selectedOption.reference}` : `${reference} · reserva já vinculada`}</strong><button type="button" onClick={() => chooseReservation("")}>Trocar</button></p> : null}
          <div id="distribution-reservation-results" className={styles.searchResults} aria-live="polite">
            {searchOpen && searchTerm.length >= 2 ? optionsLoading ? <p role="status">Buscando reservas pendentes…</p>
              : optionsError ? <p role="alert">Não foi possível consultar as reservas. Revise a busca ou tente novamente.</p>
              : matches.length ? <>
                <p>{matches.length} {matches.length === 1 ? "reserva pendente encontrada" : "reservas pendentes encontradas"}</p>
                <ul>{visibleMatches.map(option => <li key={option.reference} className={styles.resultCard}>
                  <div className={styles.resultIdentity}><strong>{option.guestName}</strong><code>{option.reference}</code></div>
                  <span className={styles.resultDates}>{option.checkInDate && option.checkOutDate ? `${date(option.checkInDate)} a ${date(option.checkOutDate)}` : "Datas a conferir na reserva"}</span>
                  <div className={styles.resultFooter}>
                    <div className={styles.resultBalances}>
                      {option.pendingCents > 0 ? <span className={styles.directBalance}>{money(option.pendingCents)} · direto pendente</span> : null}
                      {option.otaLodgingPending ? <span className={styles.batchBalance}>Hospedagem · lote OTA</span> : null}
                      {option.channelUnknown ? <span className={styles.reviewBalance}>Hospedagem · origem a conferir</span> : null}
                    </div>
                    <div className={styles.resultActions}>
                      {option.pendingCents > 0 ? <button type="button" onClick={() => chooseReservation(option.reference, option)}>Distribuir</button> : null}
                      {option.otaLodgingPending ? <Link href={gestaoPath(option.batchId ? batchHref(option.batchId) : `/lotes?reservation=${encodeURIComponent(option.reference)}`)}>{option.batchId ? "Abrir lote" : "Incluir em lote"}</Link> : null}
                      {option.channelUnknown ? <Link href={gestaoPath(`/reservas/${encodeURIComponent(option.reference)}`)}>Conferir reserva</Link> : null}
                    </div>
                  </div>
                </li>)}</ul>
                {visibleMatches.length < matches.length ? <button className={styles.moreResults} type="button" onClick={() => setVisibleCount(count => count + RESULTS_PAGE_SIZE)}>Mostrar mais {Math.min(RESULTS_PAGE_SIZE, matches.length - visibleMatches.length)} reservas</button> : null}
              </> : <div className={styles.noMatch}><p>Nenhuma reserva com saldo pendente corresponde à busca.</p><Link href={gestaoPath(`/reservas?q=${encodeURIComponent(searchTerm)}`)}>Conferir no cadastro de reservas</Link></div>
              : !reference ? <p>Digite pelo menos dois caracteres. A consulta começa após você digitar.</p> : null}
          </div></div></div>
        {loadingChoices ? <p className={styles.hint} role="status">Carregando cobranças da reserva…</p> : null}
        {choices.length > 0 ? <div className={styles.choices} aria-label="Cobranças da reserva"><h4>Cobranças disponíveis</h4>{choices.map(charge => {
          const originalCents = store.items.find(item => item.charge.id === charge.id)?.amountCents ?? 0;
          const available = charge.amountCents - charge.distributedCents + originalCents;
          const otaLodging = charge.kind === "lodging" && charge.collectionMode === "ota";
          const unknownLodging = charge.kind === "lodging" && (charge.collectionMode === "unknown" || selectedOption?.channelUnknown);
          return <button key={charge.id} type="button" disabled={otaLodging || unknownLodging || available <= 0 || lines.some(line => line.charge.id === charge.id)} onClick={() => {
            const amount = Math.max(0, Math.min(available, balance.remainingCents));
            setLines([...lines, { charge, originalCents, amount: amount > 0 ? (amount / 100).toFixed(2) : "" }]); setDirty(true);
          }}><span><b>{charge.kind === "lodging" ? "Hospedagem" : charge.kind === "extra" ? "Extras da reserva · direto" : charge.description}</b><small>{charge.reservationReference} · {charge.listingName}</small></span><span>{money(available)}<small>{otaLodging ? "Gerenciar no lote OTA" : unknownLodging ? "Conferir origem da reserva" : "Adicionar destino"}</small></span></button>;
        })}</div> : null}
        <div className={styles.lines}><h4>Distribuição desta entrada <small>{lines.length} {lines.length === 1 ? "destino" : "destinos"}</small></h4>{lines.length === 0 ? <p className={styles.empty}>Nenhum destino adicionado a esta entrada.</p> : lines.map((line, index) => <div className={styles.line} key={line.charge.id}><div><b>{line.charge.reservationReference} · {line.charge.listingName}</b><span>{line.charge.kind === "lodging" ? "Hospedagem" : line.charge.kind === "extra" ? "Extras da reserva · direto" : line.charge.description}</span><small>{line.charge.kind === "lodging" && line.charge.collectionMode === "ota" ? "Vínculo antigo · somente reduzir ou retirar" : `Disponível: ${money(line.charge.amountCents - line.charge.distributedCents + line.originalCents)}`}</small></div><label>Valor (R$)<input aria-label={`Valor para ${line.charge.reservationReference} · ${line.charge.description}`} required type="number" min="0.01" max={(line.charge.kind === "lodging" && line.charge.collectionMode === "ota" ? line.originalCents : line.charge.amountCents - line.charge.distributedCents + line.originalCents) / 100} step="0.01" inputMode="decimal" value={line.amount} onChange={event => { setLines(lines.map((item, position) => position === index ? { ...item, amount: event.target.value } : item)); setDirty(true); }}/></label><button type="button" aria-label={`Retirar ${line.charge.description} de ${line.charge.reservationReference}`} onClick={() => { setLines(lines.filter((_, position) => position !== index)); setDirty(true); }}>Retirar</button></div>)}</div>
        {choices.some(charge => charge.kind === "lodging" && charge.collectionMode === "ota") ? <p className={styles.notice}>Somente a hospedagem vai para o <Link href={gestaoPath(chosenBatchId ? batchHref(chosenBatchId) : `/lotes?reservation=${encodeURIComponent(reference.trim())}`)}>lote de repasse</Link>. Extras e consumo são distribuídos como recebimentos diretos da pousada.</p> : null}
        {choices.some(charge => charge.kind === "lodging" && (charge.collectionMode === "unknown" || selectedOption?.channelUnknown)) ? <p className={styles.notice}>A Stays não informou a origem da hospedagem desta reserva. Confira o canal antes de receber como pagamento direto ou repasse de OTA; extras e consumo diretos continuam disponíveis.</p> : null}
        {lines.some(line => line.charge.kind === "lodging" && line.charge.collectionMode === "ota") ? <p className={styles.notice}>Distribuição antiga de hospedagem OTA: é possível reduzir ou retirar este vínculo. Não é possível aumentar; revise o lote antes de novos recebimentos.</p> : null}
      </fieldset>
      {store.cancelled ? <p className={styles.notice}>Esta entrada está cancelada.</p> : null}
    </> : <p role="status">{error ? "Dados indisponíveis." : "Carregando o recebimento…"}</p>}
    <footer className={styles.footer}><div aria-live="polite">{error ? <p role="alert">{error}</p> : invalid ? <p>Revise os valores: a distribuição deve respeitar o recebimento e o saldo de cada cobrança.</p> : <small>A conciliação bancária é feita separadamente.</small>}</div><div><button type="button" disabled={busy} onClick={close}>Voltar</button><button className={styles.primary} type="submit" disabled={!store || store.cancelled || busy || loadingChoices || invalid || !dirty}>{busy ? "Aguarde…" : "Salvar distribuição"}</button></div></footer>
  </form></FinanceDialog>;
}
