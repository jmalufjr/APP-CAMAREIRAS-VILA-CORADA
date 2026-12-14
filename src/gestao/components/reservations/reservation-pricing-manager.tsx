"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FinanceDialog } from "@/gestao/components/finance/finance-dialog";
import { ReservationManualConsumption } from "./reservation-manual-consumption";
import { pricingTotal, type PriceBook, type PriceItem } from "@/gestao/lib/finance/reservation-pricing";
import type { StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import type { UnpaidConsumptionRead } from "@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server";
import styles from "./reservation-ledger.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
const money = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
export function ReservationPricingManager({ reference, book, sourceBook, charges, available, consumptionAvailable, pendingConsumption = { state: "ready", bills: [] } }: {
  reference: string; book: PriceBook; sourceBook: PriceBook; charges: readonly StayCharge[]; available: boolean; consumptionAvailable: boolean;
  /** Contas do app das camareiras ainda não pagas e sem cobrança: aparecem como linhas informativas, sem ações. */
  pendingConsumption?: UnpaidConsumptionRead;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<PriceItem | null>(null);
  const [mode, setMode] = useState<"edit" | "delete" | "review" | null>(null);
  const [draft, setDraft] = useState({ category: "lodging" as "lodging" | "extra" | "consumption", description: "", amount: "", competenceDate: "", reason: "", targetImportedChargeId: "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const retry = useRef<{ signature: string; id: string } | null>(null);
  const newItemId = useRef("");
  const lodgingBatch = charges.find(c => c.kind === "lodging" && c.settlement)?.settlement;
  const expediaOpenBatch = lodgingBatch?.channel === "expedia" && lodgingBatch.status === "open";
  const locked = Boolean(lodgingBatch && !expediaOpenBatch);
  const stale = book.revision > 0 && book.sourceKey !== sourceBook.sourceKey;
  const consumption = charges.filter(c => c.kind === "consumption" && c.status === "active");
  const consumptionCents = consumption.reduce((sum, c) => sum + c.amountCents, 0);
  const pendingCents = pendingConsumption.state === "ready" ? pendingConsumption.bills.reduce((sum, bill) => sum + bill.totalCents, 0) : 0;
  // Hospedagem e extras andam juntos (é o que sai na nota de hospedagem); o consumo tem grupo e subtotal próprios.
  const lodgingAndExtrasCents = pricingTotal(book.items.filter(i => i.kind === "lodging" || i.kind === "extra"));
  function open(action: "edit" | "delete" | "review", item: PriceItem | null = null) {
    setMode(action); setSelected(item); setError(""); retry.current = null;
    newItemId.current = crypto.randomUUID();
    setDraft({ category: item?.kind ?? "lodging", description: item?.description ?? "Hospedagem adicional", amount: item ? (item.amountCents / 100).toFixed(2) : "", competenceDate: item?.competenceDate ?? sourceBook.items[0]?.competenceDate ?? "", reason: "", targetImportedChargeId: "" });
  }
  const importedMatches = selected?.kind === "extra" && draft.category === "consumption"
    ? consumption.filter(c => c.source === "consumption_api" && c.amountCents === selected.amountCents && (c.sourceItems?.length ?? 0) > 0) : [];
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (busy) return;
    const reclassify = mode === "edit" && selected?.kind === "extra" && draft.category === "consumption";
    if (reclassify && importedMatches.length && !draft.targetImportedChargeId) {
      setError("Selecione a conta importada correspondente antes de salvar. Isso evita duplicar a cobrança."); return;
    }
    const importedTarget = importedMatches.find(c => c.id === draft.targetImportedChargeId);
    const items = mode === "delete" ? book.items.filter(i => i.id !== selected?.id) : mode === "review" ? book.items : (() => {
      const item: PriceItem = { id: selected?.id ?? newItemId.current, kind: selected?.kind ?? "lodging", source: selected?.source ?? "manual", description: draft.description, amountCents: Math.round(Number(draft.amount.replace(",", ".")) * 100), competenceDate: draft.competenceDate };
      return selected ? book.items.map(i => i.id === selected.id ? item : i) : [...book.items, item];
    })();
    const payload = { items, expectedRevision: book.revision, sourceKey: sourceBook.sourceKey, reason: draft.reason };
    const reclassifyPayload = reclassify && selected ? { source: "extra", itemId: selected.id, expectedBookRevision: book.revision,
      expectedChargeRevision: null, sourceKey: sourceBook.sourceKey, description: draft.description.trim(),
      amountCents: Math.round(Number(draft.amount.replace(",", ".")) * 100), competenceDate: draft.competenceDate, reason: draft.reason.trim(),
      targetImportedChargeId: importedTarget?.id ?? null, expectedImportedChargeRevision: importedTarget?.revision ?? null } : null;
    const signature = JSON.stringify(reclassifyPayload ?? payload);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/${reclassify ? "reclassify" : "pricing"}`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(reclassifyPayload ?? payload), requestId: retry.current.id }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar.");
      setMode(null); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível salvar."); } finally { setBusy(false); }
  }
  const rows = (kind: PriceItem["kind"]) => book.items.filter(i => i.kind === kind).map(item => <div className={styles.row} key={item.id}>
    <div><b>{item.description}</b><small>{kind === "extra" ? "Extra · " : ""}{item.source === "stays" ? book.revision ? "Origem Stays · composição local" : "Stays" : "Manual"} · Competência {item.competenceDate.split("-").reverse().join("/")}</small></div>
    <strong>{money(item.amountCents)}</strong><div className={styles.actions}><button type="button" disabled={!available || (locked && kind === "lodging")} onClick={() => open("edit", item)}>Editar</button><button type="button" disabled={!available || (locked && kind === "lodging")} onClick={() => open("delete", item)}>Excluir</button></div>
  </div>);
  return <section className={styles.section} id="valores" aria-labelledby="reservation-values-title">
    <header className={styles.heading}><div><span>Valores da estadia</span><h2 id="reservation-values-title">O que está sendo cobrado</h2></div><p>Edite os itens aqui. Pagamentos e entradas financeiras ficam abaixo.</p></header>
    {!available ? <p role="status" className={styles.notice}>A composição local está indisponível. Valores originais da Stays abaixo; edição temporariamente desativada.</p> : null}
    {expediaOpenBatch ? <p className={styles.notice}>Expedia: a hospedagem aqui é o valor líquido do repasse. Você pode corrigi-la mesmo no lote aberto; a cobrança e o lote serão atualizados juntos. A comissão é editada em “Da venda ao dinheiro em conta”.</p> : locked ? <p className={styles.notice}>Somente a hospedagem está no lote. Para alterar a hospedagem, retire-a do lote primeiro. Os extras e o consumo continuam diretos.</p> : null}
    {stale ? <div className={styles.notice} role="status">A Stays mudou após seu ajuste. Total atual na origem: {money(sourceBook.totalCents)}. Seus valores locais foram preservados. <button type="button" disabled={!available} onClick={() => open("review")}>Conferir alteração</button></div> : null}
    <article className={styles.group} aria-labelledby="reservation-values-lodging"><header><div><h3 id="reservation-values-lodging">Hospedagem e extras</h3><span>{money(lodgingAndExtrasCents)}</span></div><div className={styles.actions}><button type="button" disabled={!available || locked} onClick={() => open("edit")}>Adicionar hospedagem</button>
        <ReservationManualConsumption reference={reference} charges={charges} book={book} sourceBook={sourceBook} available={consumptionAvailable} pricingAvailable={available} only="extra"/></div></header>
      <p className={styles.empty}>Os extras entram junto com a hospedagem: os dois saem na mesma nota, a nota de hospedagem (NFS-e).</p>
      {rows("lodging")}{!book.items.some(i => i.kind === "lodging") ? <p className={styles.empty}>Nenhuma hospedagem cobrada nesta composição.</p> : null}
      {rows("extra")}{!book.items.some(i => i.kind === "extra") ? <p className={styles.empty}>Nenhum extra lançado.</p> : null}
    </article>
    <article className={styles.group} aria-labelledby="reservation-values-consumption"><header><div><h3 id="reservation-values-consumption">Consumo</h3><span>{money(consumptionCents)}</span></div><span className={styles.subtle}>Bar e frigobar · separado da hospedagem{pendingCents > 0 ? ` · mais ${money(pendingCents)} em conta do app ainda não paga` : ""}</span></header>
      {pendingConsumption.state === "unavailable" ? <p role="status" className={styles.notice}>Não foi possível conferir as contas de consumo do app das camareiras agora. Pode haver consumo ainda não lançado nesta reserva; atualize a página para tentar novamente.</p>
        : pendingConsumption.bills.map(bill => <div className={`${styles.row} ${styles.pendingAccount}`} key={bill.accountId} data-pending-account={bill.accountId}>
          <div><b>Suíte {bill.roomNumber} · conta do app {bill.status === "open" ? "aberta" : "fechada"}</b>
            <small>{bill.items.length ? bill.items.map(item => `${item.quantity}× ${item.description}`).join(" · ") : "Itens da conta"}</small>
            <em>{bill.status === "open" ? "Conta aberta na suíte — aguardando fechamento e pagamento" : "Conta fechada — aguardando pagamento"}</em></div>
          <strong>{money(bill.totalCents)}</strong>
        </div>)}
      <ReservationManualConsumption reference={reference} charges={charges} book={book} sourceBook={sourceBook} available={consumptionAvailable} pricingAvailable={available} embedded only="consumption"
        emptyText={pendingCents > 0 ? "Nenhuma cobrança de consumo lançada ainda. A conta acima entra aqui quando for fechada e associada." : undefined}/>
    </article>
    <div className={styles.total}><div><b>Total da estadia</b><small>Hospedagem e extras + consumo · sem duplicar os extras importados</small></div><strong>{available && consumptionAvailable ? money(book.totalCents + consumptionCents) : "A confirmar"}</strong></div>
    {book.revision > 0 ? <p className={styles.subtle}>Composição local · revisão {book.revision}. Total original consultado na Stays: {money(sourceBook.totalCents)}. Ajustes não são enviados à Stays.</p> : null}
    {mode ? <FinanceDialog compact title={mode === "delete" ? "Excluir cobrança" : mode === "review" ? "Conferir mudança na Stays" : selected ? "Editar cobrança" : "Adicionar hospedagem"} busy={busy} onClose={() => { if (!busy) setMode(null); }}><form className={styles.form} onSubmit={save}>
      {mode === "delete" ? <p>Excluir “{selected?.description}” da composição local? O histórico permanece. Nenhum pagamento ou recebimento será apagado.</p> : mode === "review" ? <><p>Stays: {money(sourceBook.totalCents)} · Composição local: {money(book.totalCents)}.</p><p>Ao confirmar, você mantém os itens locais abaixo como os valores válidos da reserva. Para mudar valores, volte e edite cada item.</p><ul>{book.items.map(i => <li key={i.id}>{i.description}: {money(i.amountCents)}</li>)}</ul></> : <div className={styles.fields}>{selected?.kind === "extra" ? <><label>Tipo de lançamento<select value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value as "extra" | "consumption", targetImportedChargeId: "" })}><option value="extra">Extra</option><option value="consumption" disabled={!consumptionAvailable}>Consumo</option></select></label><p className={styles.subtle}>{draft.category === "consumption" ? "A cobrança passa para Consumo e sai dos Extras. Se já houver uma conta importada com itens, vincule-a para não duplicar o valor." : "Extra integra a composição da reserva, entra junto com a hospedagem na nota de hospedagem e fica fora do lote OTA."}</p></> : null}{importedMatches.length > 0 ? <label>Conta de consumo importada<select required value={draft.targetImportedChargeId} onChange={e => setDraft({ ...draft, targetImportedChargeId: e.target.value })}><option value="">Selecione a conta correspondente</option>{importedMatches.map(c => <option key={c.id} value={c.id}>{c.description} · {c.sourceItems?.length ?? 0} itens · {money(c.amountCents)}</option>)}</select><small>Os itens originais continuam na conta importada. Nenhuma cobrança manual adicional será criada.</small></label> : null}<label>Descrição<input autoFocus required maxLength={200} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })}/></label><label>Valor (R$)<input required type="number" step="0.01" min={draft.category === "consumption" ? "0.01" : selected?.kind === "extra" ? undefined : "0"} value={draft.amount} onChange={e => setDraft({ ...draft, amount: e.target.value })}/>{selected?.kind === "extra" && draft.category === "extra" ? <small>Descontos usam valor negativo.</small> : null}</label><label>Data de competência<input required type="date" value={draft.competenceDate} onChange={e => setDraft({ ...draft, competenceDate: e.target.value })}/></label></div>}
      <label>Motivo da alteração<input required minLength={3} maxLength={300} value={draft.reason} onChange={e => setDraft({ ...draft, reason: e.target.value })}/></label>
      <p className={styles.subtle}>Alteração local, com histórico. A Stays permanece intacta.</p>
      {error ? <p role="alert" className={styles.notice}>{error}</p> : null}<footer className={styles.actions}><button type="button" disabled={busy} onClick={() => setMode(null)}>Voltar</button><button className={styles.primary} type="submit" disabled={busy}>{busy ? "Salvando…" : mode === "delete" ? "Excluir cobrança" : "Salvar valores"}</button></footer>
    </form></FinanceDialog> : null}
  </section>;
}
