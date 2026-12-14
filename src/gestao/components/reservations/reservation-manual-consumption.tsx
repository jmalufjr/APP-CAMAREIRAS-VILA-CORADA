"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FinanceDialog } from "@/gestao/components/finance/finance-dialog";
import type { ConsumptionChargeItem, StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import type { PriceBook, PriceItem } from "@/gestao/lib/finance/reservation-pricing";
import styles from "@/gestao/components/finance/receipt-distribution.module.css";
import ledger from "./reservation-ledger.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
import { MANUAL_WITHOUT_ITEMS_MESSAGE, itemizedConsumptionLines } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import { ConsumptionProductPicker, rowFromProduct, rowTotal, rowsTotal, type MenuProduct, type PickRow } from "./consumption-product-picker";
import { accountChargesPoolFee, sourceUnitCents } from "@/gestao/lib/finance/consumption-products";
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
/**
 * Consumo lançado à mão NUNCA entra na nota de hospedagem. Sem os produtos ele não tem nota de consumo: fica pendente,
 * e o caminho é lançar os produtos pelo aplicativo de consumo (conta da suíte). Frase da regra única, sem o ponto final.
 */
const MANUAL_CONSUMPTION_NOTE = `Pendente. ${MANUAL_WITHOUT_ITEMS_MESSAGE.replace(/[.\s]+$/, "")}. Ele não entra na nota de hospedagem`;
/** Aviso no formulário: consumo só com produtos do cardápio (pedido de 03/12/2026), e por isso pode ter nota de consumo. */
const MANUAL_CONSUMPTION_FORM_HINT = "Consumo: cobrança separada da hospedagem, recebida diretamente pela pousada. "
  + "Escolha os produtos cadastrados no aplicativo de consumo e a quantidade de cada um: o preço vem do cadastro e o consumo pode sair na nota de consumo.";

type Category = "extra" | "consumption" | "";
/**
 * Itens gravados → linhas do seletor. Cada produto mantém o preço com que foi gravado (editar só a data não muda o
 * valor); o servidor aceita esse preço ou o de hoje do cardápio. Item sem preço unitário exato fica de fora.
 */
function rowsFromSaved(items: readonly ConsumptionChargeItem[] | null | undefined, products: readonly MenuProduct[]) {
  const byKey = new Map(products.map(product => [`${product.category}:${product.productId}`, product]));
  const rows: PickRow[] = []; let dropped = 0;
  for (const item of items ?? []) {
    const product = byKey.get(item.id.toLowerCase());
    const unit = item.quantity > 0 && item.totalCents % item.quantity === 0 ? item.totalCents / item.quantity : null;
    if (unit !== null && /^(minibar|pool_bar):/.test(item.id)) rows.push({ id: item.id.toLowerCase(), category: item.category, name: product?.name ?? item.description, quantity: item.quantity, unitCents: unit });
    else if (product) rows.push(rowFromProduct(product, item.quantity)); else dropped += 1;
  }
  return { rows, dropped };
}
/**
 * Itens da conta do aplicativo (ou da correção anterior) → linhas da correção: cada item vale o que valia; mudando a
 * quantidade, vale o preço unitário sem taxa que a conta cobrou (ou o do cardápio), mais os 10% do bar quando a conta
 * cobra a taxa. Item digitado à mão numa correção antiga (id "local:") não tem preço: só pode sair.
 */
function rowsFromImported(items: readonly ConsumptionChargeItem[], sourceItems: readonly ConsumptionChargeItem[], products: readonly MenuProduct[]): PickRow[] {
  const byKey = new Map(products.map(product => [`${product.category}:${product.productId}`, product]));
  const source = new Map(sourceItems.map(item => [item.id.toLowerCase(), item]));
  const poolFee = accountChargesPoolFee(sourceItems);
  return items.map(item => {
    const id = item.id.toLowerCase();
    const original = source.get(id);
    const unit = id.startsWith("local:") ? null : (original ? sourceUnitCents(original) : null) ?? byKey.get(id)?.priceCents ?? null;
    return { id, category: item.category, name: item.description, quantity: item.quantity, unitCents: unit,
      original: { quantity: item.quantity, totalCents: item.totalCents }, ...(poolFee && item.category === "pool_bar" ? { poolFee } : {}) };
  });
}
/**
 * Lançamentos manuais da reserva. only separa os dois lugares da seção "Valores":
 *  - "extra": só o botão "Adicionar extra" (e o seu diálogo), para o grupo "Hospedagem e extras";
 *  - "consumption": a lista de consumo e o botão "Adicionar consumo", para o grupo "Consumo".
 * Sem only, um botão único oferece os dois tipos.
 */
export function ReservationManualConsumption({ reference, charges, book, sourceBook, available, pricingAvailable, embedded = false, only, emptyText }: {
  reference: string; charges: readonly StayCharge[];
  book?: PriceBook; sourceBook?: PriceBook; available: boolean; pricingAvailable?: boolean; embedded?: boolean; only?: "extra" | "consumption";
  /** Texto quando não há cobrança de consumo (ex.: há conta do app ainda não paga listada acima). */
  emptyText?: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"edit" | "cancel" | "imported" | null>(null);
  const [selected, setSelected] = useState<StayCharge | null>(null);
  const [draft, setDraft] = useState({ category: "" as Category, description: "", amount: "", competenceDate: "", reason: "" });
  const [rows, setRows] = useState<PickRow[]>([]);
  const [rowsNote, setRowsNote] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<MenuProduct[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loadedItems, setLoadedItems] = useState<Record<string, ConsumptionChargeItem[]>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retry = useRef<{ signature: string; id: string } | null>(null);
  const newItemId = useRef("");
  /** Cada abertura do diálogo ganha um número: resposta atrasada de uma abertura anterior não mexe na atual. */
  const dialogToken = useRef(0);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState<(() => void) | null>(null);
  function closeDialog() { dialogToken.current += 1; closeDialog(); }
  /** Cardápio do aplicativo de consumo (só ativos), lido a cada abertura do diálogo. null = não carregou ou o diálogo mudou. */
  async function loadCatalog(token: number): Promise<MenuProduct[] | null> {
    setCatalog(null); setCatalogError(null); setCatalogLoading(true);
    try {
      const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/consumption-charges`), { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.products)) throw new Error(body.error ?? "Não foi possível ler o cardápio agora.");
      if (token !== dialogToken.current) return null;
      setCatalog(body.products as MenuProduct[]);
      return body.products as MenuProduct[];
    } catch (caught) {
      if (token === dialogToken.current) setCatalogError(caught instanceof Error ? caught.message : "Não foi possível ler o cardápio agora.");
      return null;
    } finally { if (token === dialogToken.current) setCatalogLoading(false); }
  }
  function startEditCatalog(token: number, charge: StayCharge | null) {
    setCatalogRetry(() => () => startEditCatalog(token, charge));
    void loadCatalog(token).then(products => {
      if (!products || !charge || token !== dialogToken.current) return;
      const saved = rowsFromSaved(charge.localItems, products);
      setRows(saved.rows);
      setRowsNote(!charge.localItems?.length ? "Este consumo foi lançado sem os produtos. Escolha os produtos do cardápio para salvar."
        : saved.dropped ? `${saved.dropped === 1 ? "Um item ficou" : `${saved.dropped} itens ficaram`} de fora por não ter preço do cardápio. Confira antes de salvar.` : null);
    });
  }
  function open(action: "edit" | "cancel", charge: StayCharge | null = null) {
    const token = ++dialogToken.current;
    setSelected(charge); setMode(action); setError(null); retry.current = null; setRows([]); setRowsNote(null); setCatalog(null); setCatalogError(null);
    if (action === "edit" && only !== "extra") startEditCatalog(token, charge);
    newItemId.current = `manual-extra-${crypto.randomUUID()}`;
    setDraft(charge ? { category: "consumption", description: charge.description, amount: (charge.amountCents / 100).toFixed(2), competenceDate: charge.competenceDate, reason: "" }
      : { category: only ?? "", description: "", amount: "", competenceDate: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(new Date()), reason: "" });
  }
  async function loadSourceItems(charge: StayCharge): Promise<ConsumptionChargeItem[] | null> {
    if (charge.sourceItems) return charge.sourceItems;
    if (loadedItems[charge.id]) return loadedItems[charge.id];
    if (loadingId === charge.id) return null;
    setLoadingId(charge.id); setItemErrors(current => ({ ...current, [charge.id]: "" }));
    try {
      const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/imported-consumption?chargeId=${encodeURIComponent(charge.id)}`), { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.items)) throw new Error(body.error ?? "Itens indisponíveis. Tente novamente.");
      const items = body.items as ConsumptionChargeItem[];
      setLoadedItems(current => ({ ...current, [charge.id]: items }));
      return items;
    } catch (caught) {
      setItemErrors(current => ({ ...current, [charge.id]: caught instanceof Error ? caught.message : "Itens indisponíveis. Tente novamente." }));
      return null;
    } finally { setLoadingId(null); }
  }
  async function openImported(charge: StayCharge) {
    const token = ++dialogToken.current;
    const source = charge.sourceItems ?? loadedItems[charge.id] ?? await loadSourceItems(charge);
    const items = charge.localItems ?? source;
    if (!items?.length || !source || token !== dialogToken.current) return;
    setSelected(charge); setMode("imported"); setError(null); retry.current = null; setRowsNote(null); setCatalog(null);
    setDraft({ category: "consumption", description: charge.description, amount: "", competenceDate: charge.competenceDate, reason: "" });
    setRows(rowsFromImported(items, source, []));
    const reload = () => { void loadCatalog(token).then(products => { if (products && token === dialogToken.current) setRows(current =>
      // As linhas já mexidas ficam; só as que ainda não tinham preço recebem o do cardápio.
      { const fresh = new Map(rowsFromImported(items, source, products).map(row => [row.id, row])); return current.map(row => row.unitCents === null ? fresh.get(row.id) ?? row : row); }); }); };
    setCatalogRetry(() => reload);
    reload();
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (busy) return;
    if (mode === "imported" && selected) {
      const items = rows.map(row => ({ id: row.id, category: row.category, description: row.name, quantity: row.quantity, totalCents: rowTotal(row) }));
      const payload = { chargeId: selected.id, expectedRevision: selected.revision, competenceDate: draft.competenceDate,
        reason: draft.reason.trim(), items };
      const signature = JSON.stringify(payload);
      if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
      setBusy(true); setError(null);
      try {
        const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/imported-consumption`), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, requestId: retry.current.id }),
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar a correção local.");
        closeDialog(); router.refresh();
      } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
      finally { setBusy(false); }
      return;
    }
    if (!selected && mode !== "cancel" && !draft.category) { setError("Escolha Extra ou Consumo antes de salvar."); return; }
    const isExtra = !selected && mode !== "cancel" && draft.category === "extra";
    const reclassify = !!selected && mode !== "cancel" && draft.category === "extra";
    if (isExtra && (!pricingAvailable || !book || !sourceBook)) { setError("A composição da reserva está indisponível. Atualize a página antes de lançar o extra."); return; }
    if (reclassify && (!pricingAvailable || !book || !sourceBook || !draft.reason.trim())) { setError("Para mudar para Extra, confira a composição e informe o motivo."); return; }
    const extra: PriceItem = { id: newItemId.current, kind: "extra", source: "manual", description: draft.description.trim(),
      amountCents: Math.round(Number(draft.amount.replace(",", ".")) * 100), competenceDate: draft.competenceDate };
    const consumption = !isExtra && !reclassify && mode !== "cancel";
    if (consumption && !rows.length) { setError("Escolha ao menos um produto do cardápio."); return; }
    const payload = { chargeId: selected?.id ?? null, expectedRevision: selected?.revision ?? null, competenceDate: draft.competenceDate, cancel: mode === "cancel",
      ...(mode === "cancel" ? { description: draft.description, amountCents: Math.round(Number(draft.amount.replace(",", ".")) * 100) }
        : { items: rows.map(row => ({ category: row.category, productId: row.id.split(":")[1], quantity: row.quantity, unitCents: row.unitCents })) }) };
    const pricingPayload = isExtra && book && sourceBook ? { items: [...book.items, extra], expectedRevision: book.revision, sourceKey: sourceBook.sourceKey,
      reason: `Inclusão manual de extra: ${draft.description.trim()}`.slice(0, 300) } : null;
    const reclassifyPayload = reclassify && selected && book && sourceBook ? { source: "consumption", itemId: selected.id,
      expectedBookRevision: book.revision, expectedChargeRevision: selected.revision, sourceKey: sourceBook.sourceKey,
      description: draft.description.trim(), amountCents: extra.amountCents, competenceDate: draft.competenceDate, reason: draft.reason.trim() } : null;
    const signature = JSON.stringify(reclassifyPayload ?? pricingPayload ?? payload);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    setBusy(true); setError(null);
    try {
      const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(reference)}/${reclassify ? "reclassify" : isExtra ? "pricing" : "consumption-charges"}`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(reclassifyPayload ?? pricingPayload ?? payload), requestId: retry.current.id }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar o lançamento.");
      closeDialog(); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }
  const items = charges.filter(charge => charge.kind === "consumption" && charge.status === "active");
  const importedItems = (charge: StayCharge) => charge.localItems ?? charge.sourceItems ?? loadedItems[charge.id] ?? null;
  const sourceItems = (charge: StayCharge) => charge.sourceItems ?? loadedItems[charge.id] ?? null;
  const totalDraftCents = rowsTotal(rows);
  const pickingProducts = mode === "edit" && draft.category === "consumption";
  const changingToExtra = !!selected && mode === "edit" && draft.category === "extra";
  const addLabel = only === "extra" ? "Adicionar extra" : only === "consumption" ? "Adicionar consumo" : "Adicionar extra ou consumo";
  const addDisabled = only === "extra" ? !pricingAvailable : only === "consumption" ? !available : !available && !pricingAvailable;
  const addButton = <button type="button" disabled={addDisabled} onClick={() => open("edit")}>{addLabel}</button>;
  // Lançamento novo a partir de um grupo: o tipo já está escolhido pelo botão. Ao editar, a troca de tipo continua.
  const fixedType = !!only && !selected;
  const dialog = mode ? <FinanceDialog compact title={mode === "cancel" ? "Excluir consumo" : mode === "imported" ? "Corrigir consumo integrado" : selected ? "Editar consumo" : addLabel} busy={busy} onClose={() => { if (!busy) closeDialog(); }}><form className={styles.editor} onSubmit={save}>
    {mode === "imported" ? <><p className={styles.hint}>Correção somente nesta reserva. Os itens originais permanecem no app de consumos; o total da cobrança é a soma dos itens abaixo.</p>
      <ConsumptionProductPicker products={catalog ?? []} rows={rows} disabled={busy} onChange={setRows} loading={catalogLoading}
        poolFee={rows.some(row => row.poolFee)} onRetry={catalogRetry ?? undefined}
        error={catalogError ? `${catalogError} Os itens da conta podem ser retirados; para incluir produtos, tente de novo.` : null}/>
      {rows.some(row => row.id.startsWith("local:")) ? <p className={styles.hint} role="note">Itens digitados à mão numa correção antiga não são produtos do cardápio: retire-os antes de salvar.</p> : null}
      <label>Data de competência<input required type="date" value={draft.competenceDate} onChange={event => setDraft({ ...draft, competenceDate: event.target.value })}/></label>
      <label>Motivo da correção<input required minLength={10} maxLength={300} value={draft.reason} onChange={event => setDraft({ ...draft, reason: event.target.value })}/></label>
      <p className={styles.hint}>O valor corrigido não pode ficar abaixo do já recebido nesta cobrança ({money(selected?.distributedCents ?? 0)}). Nenhuma entrada financeira é criada ou alterada.</p></> : null}
    {mode === "cancel" ? <p>Excluir a cobrança de consumo? O histórico será preservado. Retire primeiro eventuais distribuições em Transações.</p> : mode === "imported" ? null : <><p className={styles.hint}>{fixedType ? "" : "Escolha o tipo antes de lançar. "}Isto cria uma cobrança, não um recebimento. Não repita um item já cobrado na Stays.</p><fieldset className={styles.fields} disabled={busy}><div className={styles.formGrid}>
      {fixedType ? null : <label>Tipo de lançamento<select autoFocus={!selected} required value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value as Category })}><option value="">Selecione</option><option value="extra" disabled={!pricingAvailable}>Extra</option><option value="consumption" disabled={!available}>Consumo</option></select></label>}
      <p className={styles.hint}>{changingToExtra ? "Ao mudar para Extra, o consumo anterior é encerrado e o valor passa à composição da reserva. Se já houver dinheiro atribuído, ajuste a distribuição antes." : draft.category === "extra" ? "Extra: soma na composição da reserva, entra junto com a hospedagem na nota de hospedagem e fica fora do lote OTA." : draft.category === "consumption" ? MANUAL_CONSUMPTION_FORM_HINT : "Extra entra junto com a hospedagem; consumo fica separado."}</p>
      {draft.category === "consumption" ? null : <><label>Descrição<input autoFocus={!!selected || fixedType} required maxLength={200} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })}/></label><label>Valor (R$)<input required type="number" min="0.01" step="0.01" inputMode="decimal" value={draft.amount} onChange={event => setDraft({ ...draft, amount: event.target.value })}/></label></>}<label>Data de competência<input required type="date" value={draft.competenceDate} onChange={event => setDraft({ ...draft, competenceDate: event.target.value })}/></label></div></fieldset>
      {pickingProducts ? <>{rowsNote ? <p className={styles.hint} role="note">{rowsNote}</p> : null}
        <ConsumptionProductPicker products={catalog ?? []} rows={rows} disabled={busy} onChange={setRows} loading={catalogLoading}
          error={catalogError} onRetry={catalogRetry ?? undefined}/></> : null}</>}
    {changingToExtra ? <label className={styles.reason}>Motivo da mudança de tipo<input required minLength={3} maxLength={300} value={draft.reason} onChange={event => setDraft({ ...draft, reason: event.target.value })}/></label> : null}
    <footer className={styles.footer}><div aria-live="polite">{error ? <p role="alert">{error}</p> : null}</div><div><button type="button" disabled={busy} onClick={() => closeDialog()}>Voltar</button><button className={styles.primary} type="submit" disabled={busy || (mode !== "cancel" && !draft.category) || (pickingProducts && (!catalog || !rows.length)) || (mode === "imported" && (!rows.length || rows.some(row => row.id.startsWith("local:")) || (!Number.isSafeInteger(totalDraftCents) || totalDraftCents < 1 || totalDraftCents < (selected?.distributedCents ?? 0))))}>{busy ? "Salvando…" : mode === "cancel" ? "Excluir consumo" : mode === "imported" ? "Salvar correção" : draft.category === "extra" ? "Salvar extra" : "Salvar consumo"}</button></div></footer>
  </form></FinanceDialog> : null;
  // Só o botão de extra: fica no cabeçalho do grupo "Hospedagem e extras"; as linhas dos extras são desenhadas lá.
  if (only === "extra") return <>{addButton}{dialog}</>;
  return <section className={embedded ? `${styles.panel} ${ledger.embedded}` : `reservationCaseSection ${styles.panel}`} id="consumos" aria-label={only === "consumption" ? "Consumo da reserva" : "Extras e consumo locais"}><header>{!embedded ? <div><h3>{only === "consumption" ? "Consumo" : "Extras e consumo"}</h3><p>Lançamentos manuais.</p></div> : null}{addButton}</header>
    {!available ? <p role="status">Consumos indisponíveis. Atualize a página para lançar ou consultar cobranças.</p> : !items.length ? <p className={styles.empty}>{emptyText ?? (only === "consumption" ? "Nenhum consumo lançado." : "Nenhum consumo lançado. Extras aparecem nas linhas acima.")}</p> : items.map(charge => <article className={`${styles.consumption} ${charge.source === "consumption_api" ? ledger.importedConsumption : ""}`} key={charge.id}>
      <div className={ledger.consumptionMain}><b>{charge.description}</b><small>Consumo · Competência: {charge.competenceDate.split("-").reverse().join("/")} · {charge.source === "manual" ? "Manual" : "App de consumos"}</small>{charge.source === "manual" && !itemizedConsumptionLines(charge.localItems, charge.amountCents) ? <small>{MANUAL_CONSUMPTION_NOTE}.</small> : null}
        {charge.source === "manual" && charge.localItems?.length ? <details className={ledger.consumptionDetails}><summary>Ver produtos</summary>
          <ul>{charge.localItems.map(item => <li key={item.id}><span>{item.description}<small>{item.category === "pool_bar" ? "Bar da piscina" : "Frigobar"} · {item.quantity} un.</small></span><strong>{money(item.totalCents)}</strong></li>)}</ul></details> : null}<small>Recebido: {money(charge.distributedCents)} · Saldo: {money(charge.amountCents - charge.distributedCents)}</small>
        {charge.source === "consumption_api" ? <details className={ledger.consumptionDetails} onToggle={event => { if (event.currentTarget.open && !sourceItems(charge)) void loadSourceItems(charge); }}><summary>Ver itens da conta</summary>
          {importedItems(charge)?.length ? <><ul>{importedItems(charge)!.map(item => <li key={item.id}><span>{item.description}<small>{item.category === "pool_bar" ? "Bar da piscina" : "Frigobar"} · {item.quantity} un.</small></span><strong>{money(item.totalCents)}</strong></li>)}</ul>
            {charge.localItems ? <><p>Itens corrigidos localmente. Total original no app: {money(charge.sourceAmountCents ?? sourceItems(charge)?.reduce((sum, item) => sum + item.totalCents, 0) ?? charge.amountCents)}.</p>
              {sourceItems(charge)?.length ? <details className={ledger.originalItems}><summary>Conferir itens originais</summary><ul>{sourceItems(charge)!.map(item => <li key={item.id}><span>{item.description}<small>{item.quantity} un. · {item.category === "pool_bar" ? "Bar da piscina" : "Frigobar"}</small></span><strong>{money(item.totalCents)}</strong></li>)}</ul></details> : <p>Itens originais temporariamente indisponíveis.</p>}</> : <p>Itens informados pelo app. Nenhum ajuste local.</p>}</>
            : <p role="status">{loadingId === charge.id ? "Carregando itens da conta…" : itemErrors[charge.id] || "Abra para carregar os itens da conta."}</p>}
        </details> : null}</div>
      <div><strong>{money(charge.amountCents)}</strong><div className={styles.actions}>{charge.source === "manual" ? <><button type="button" onClick={() => open("edit", charge)}>Editar</button><button type="button" onClick={() => open("cancel", charge)}>Excluir</button></> : <button type="button" disabled={loadingId === charge.id} onClick={() => void openImported(charge)}>{loadingId === charge.id ? "Carregando…" : "Corrigir itens"}</button>}</div></div>
    </article>)}
    {dialog}
  </section>;
}
