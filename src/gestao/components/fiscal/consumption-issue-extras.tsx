"use client";

import { useEffect, useId, useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import { INFORM_PRODUCTS_LABEL } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";
import {
  formatCents, needsManualProducts, normalizeNotePreview,
  type ConsumptionAccountPanel, type FiscalPostResult, type ReservationNotesPanelData,
} from "@/gestao/components/reservations/reservation-notes-model";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import type { ManualProductItem, ManualProductsChoice } from "./note-issue-flow";

/**
 * O que a confirmação da nota de consumo pede A MAIS em dois casos da regra "o consumo nunca entra na hospedagem":
 *  - conta paga sem forma de pagamento registrada (ou consumo lançado à mão): a pessoa escolhe a forma de pagamento.
 *    A forma vai gravada só na nota; a conta do aplicativo não é alterada;
 *  - consumo lançado à mão sem os produtos: a pessoa informa os produtos (da lista real do frigobar e do bar), com
 *    quantidade e preço. A soma tem de fechar com o valor lançado. Os produtos vão só na nota.
 * Peças separadas de propósito: a confirmação (note-issue-dialog.tsx) só as encaixa.
 */

export function PaymentChoiceField({ options, value, busy, onChange }: {
  options: readonly { method: string; label: string }[]; value: string; busy: boolean; onChange: (method: string) => void;
}) {
  const fieldId = useId();
  if (!options.length) return null;
  return <div className={styles.cpfField}>
    <label htmlFor={`${fieldId}-payment`}>Forma de pagamento</label>
    <select id={`${fieldId}-payment`} value={value} disabled={busy} onChange={event => onChange(event.target.value)}
      aria-invalid={!value} aria-describedby={`${fieldId}-payment-help`}>
      <option value="">Escolha a forma de pagamento</option>
      {options.map(option => <option key={option.method} value={option.method}>{option.label}</option>)}
    </select>
    <p id={`${fieldId}-payment-help`} className={styles.hint}>Este consumo não tem a forma de pagamento registrada. Escolha como o hóspede pagou: ela vai só na nota.</p>
  </div>;
}

/** Conta de consumo lançado à mão que precisa dos produtos (ou que já os recebeu nesta confirmação). */
export function manualProductsAccount(data: ReservationNotesPanelData | null, accountId: string | null | undefined, choice: ManualProductsChoice | null): ConsumptionAccountPanel | null {
  if (!data || !accountId || !data.canWrite) return null;
  const entry = data.consumption.accounts.find(item => item.accountId === accountId.toLowerCase());
  if (!entry || entry.source !== "manual") return null;
  return needsManualProducts(entry) || choice?.accountId === entry.accountId ? entry : null;
}

type ProductOption = { key: string; category: "minibar" | "pool_bar"; productId: string; label: string; priceCents: number };
type Row = { id: number; product: string; quantity: string; price: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** "12,50", "12.50" ou "12" em centavos; null quando não é um valor em reais maior que zero. */
export function parseMoneyCents(input: string): number | null {
  const clean = input.trim().replace(/^R\$\s*/i, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
const moneyText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Lista real do frigobar e do bar, como a rota de produtos devolve. Linha ilegível fica de fora. */
export function productOptions(body: unknown): ProductOption[] {
  const list = isRecord(body) && Array.isArray(body.products) ? body.products : [];
  return list.flatMap((raw): ProductOption[] => {
    if (!isRecord(raw) || (raw.category !== "minibar" && raw.category !== "pool_bar") || typeof raw.productId !== "string" || !UUID.test(raw.productId)
      || typeof raw.name !== "string" || !raw.name.trim()) return [];
    const where = raw.category === "minibar" ? "Frigobar" : "Bar da piscina";
    const priceCents = typeof raw.priceCents === "number" && Number.isSafeInteger(raw.priceCents) && raw.priceCents > 0 ? raw.priceCents : 0;
    return [{ key: `${raw.category}:${raw.productId.toLowerCase()}`, category: raw.category, productId: raw.productId.toLowerCase(),
      label: `${raw.name.trim()} (${where})${raw.active === false ? " · fora do cardápio" : ""}`, priceCents }];
  });
}

/** Os produtos digitados viram itens do pedido; null quando alguma linha está incompleta. */
export function manualItemsFromRows(rows: readonly Pick<Row, "product" | "quantity" | "price">[], options: readonly ProductOption[]): ManualProductItem[] | null {
  if (!rows.length) return null;
  const items: ManualProductItem[] = [];
  for (const row of rows) {
    const option = options.find(entry => entry.key === row.product);
    const quantity = /^\d{1,5}$/.test(row.quantity.trim()) ? Number(row.quantity.trim()) : 0;
    const unitPriceCents = parseMoneyCents(row.price);
    if (!option || quantity < 1 || unitPriceCents === null) return null;
    items.push({ category: option.category, productId: option.productId, quantity, unitPriceCents });
  }
  return items;
}

export function ManualProductsStep({ account, busy, choice, post, onChoice, loadProducts = fetchProductOptions }: {
  account: ConsumptionAccountPanel; busy: boolean;
  /** Produtos já conferidos pelo servidor nesta confirmação. */ choice: ManualProductsChoice | null;
  post: (path: string, payload: unknown, fallback: string) => Promise<FiscalPostResult>;
  onChoice: (choice: ManualProductsChoice | null) => void;
  /** Só para teste: troca a leitura da lista de produtos. */ loadProducts?: () => Promise<ProductOption[]>;
}) {
  const fieldId = useId();
  const [options, setOptions] = useState<ProductOption[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [rows, setRows] = useState<Row[]>([{ id: 1, product: "", quantity: "1", price: "" }]);
  const [nextId, setNextId] = useState(2);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadProducts().then(list => { if (active) { setOptions(list); setLoadError(false); } }).catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [loadProducts, attempt]);

  const targetCents = account.preview?.paidCents ?? null;
  const items = options ? manualItemsFromRows(rows, options) : null;
  const totalCents = items ? items.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0) : null;
  const matches = totalCents !== null && targetCents !== null && totalCents === targetCents;
  const locked = busy || checking;

  function change(id: number, patch: Partial<Row>) {
    setRows(current => current.map(row => {
      if (row.id !== id) return row;
      const next = { ...row, ...patch };
      // Ao escolher o produto, o preço do cardápio entra como sugestão (a pessoa pode trocar).
      if (patch.product !== undefined && !row.price.trim()) {
        const option = options?.find(entry => entry.key === patch.product);
        if (option && option.priceCents > 0) next.price = moneyText(option.priceCents);
      }
      return next;
    }));
    setError(null);
    // Mudou um produto: a conferência anterior não vale mais.
    if (choice) onChoice(null);
  }
  function addRow() { setRows(current => [...current, { id: nextId, product: "", quantity: "1", price: "" }]); setNextId(value => value + 1); if (choice) onChoice(null); }
  function removeRow(id: number) { setRows(current => current.length > 1 ? current.filter(row => row.id !== id) : current); setError(null); if (choice) onChoice(null); }

  async function check() {
    if (locked || !items) return;
    setChecking(true); setError(null);
    try {
      const result = await post("/api/fiscal/nfce/preview", { accountId: account.accountId, source: "manual", manualItems: items },
        "Não foi possível conferir os produtos agora. Nada foi enviado.");
      const preview = result.ok ? normalizeNotePreview(result.body.preview) : null;
      if (!result.ok || !preview) { setError(result.ok ? "Não foi possível ler a conferência dos produtos. Nada foi enviado." : result.message); return; }
      onChoice({ accountId: account.accountId, items, preview });
    } finally {
      setChecking(false);
    }
  }

  return <section aria-labelledby={`${fieldId}-title`}>
    <p id={`${fieldId}-title`} className={styles.confirmSentence}>{INFORM_PRODUCTS_LABEL}: {account.label}</p>
    <p className={styles.hint}>Este consumo foi lançado na reserva sem os produtos. Para emitir a nota de consumo, escolha os produtos da lista do frigobar e do bar,
      com a quantidade e o preço de cada um. A soma tem de dar {formatCents(targetCents)}, o valor lançado. Os produtos vão só na nota: a reserva não é alterada.</p>
    {loadError ? <p className={styles.feedback} data-tone="danger" role="alert">Não foi possível carregar a lista de produtos agora.{" "}
      <button type="button" className={styles.ghost} onClick={() => setAttempt(value => value + 1)}>Tentar de novo</button></p> : null}
    {!options && !loadError ? <p className={styles.hint} role="status">Carregando a lista de produtos…</p> : null}
    {options ? <>
      {rows.map((row, index) => <div key={row.id} className={styles.fields}>
        <label htmlFor={`${fieldId}-product-${row.id}`}><span>Produto {index + 1}</span>
          <select id={`${fieldId}-product-${row.id}`} value={row.product} disabled={locked} onChange={event => change(row.id, { product: event.target.value })}>
            <option value="">Escolha o produto</option>
            {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select></label>
        <label htmlFor={`${fieldId}-quantity-${row.id}`}><span>Quantidade</span>
          <input id={`${fieldId}-quantity-${row.id}`} inputMode="numeric" maxLength={5} value={row.quantity} disabled={locked}
            onChange={event => change(row.id, { quantity: event.target.value })}/></label>
        <label htmlFor={`${fieldId}-price-${row.id}`}><span>Preço de cada um (R$)</span>
          <input id={`${fieldId}-price-${row.id}`} inputMode="decimal" maxLength={12} placeholder="0,00" value={row.price} disabled={locked}
            onChange={event => change(row.id, { price: event.target.value })}/>
          {rows.length > 1 ? <button type="button" className={styles.ghost} disabled={locked} onClick={() => removeRow(row.id)}>Tirar este produto</button> : null}</label>
      </div>)}
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={locked || rows.length >= 50} onClick={addRow}>Acrescentar produto</button>
        <button type="button" className={choice ? styles.secondary : styles.button} disabled={locked || !items || !matches} aria-busy={checking} onClick={() => void check()}>
          {checking ? "Conferindo…" : choice ? "Conferir de novo" : "Conferir produtos"}</button>
      </div>
      <p className={matches || totalCents === null ? styles.hint : styles.inlineError} role={matches || totalCents === null ? undefined : "alert"}>
        {totalCents === null ? "Preencha o produto, a quantidade e o preço de cada linha."
          : matches ? `Soma dos produtos: ${formatCents(totalCents)}. Fecha com o valor lançado.`
          : `Soma dos produtos: ${formatCents(totalCents)}. O valor lançado é ${formatCents(targetCents)}: ajuste os produtos, ou corrija o valor do lançamento na reserva.`}</p>
    </> : null}
    {error ? <p className={styles.feedback} data-tone="danger" role="alert">{error}</p> : null}
  </section>;
}

/** Lista real de produtos, pela rota de vínculos da área fiscal (só leitura). */
async function fetchProductOptions(): Promise<ProductOption[]> {
  const response = await fetch(gestaoPath("/api/fiscal/produtos/vinculos"), { cache: "no-store" });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error("PRODUCTS_UNAVAILABLE");
  const list = productOptions(body);
  if (!list.length) throw new Error("PRODUCTS_UNAVAILABLE");
  return list;
}
