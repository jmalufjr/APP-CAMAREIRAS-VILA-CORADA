"use client";
import { useId, useState } from "react";
import type { ConsumptionChargeItem } from "@/gestao/lib/finance/receipt-distributions";
import { CATEGORY_LABEL, MAX_PICK_QUANTITY, correctedItemTotal, productItemId } from "@/gestao/lib/finance/consumption-products";
import picker from "./consumption-product-picker.module.css";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

/** Produto do cardápio como a tela recebe (só os ativos, com preço). */
export type MenuProduct = { category: ConsumptionChargeItem["category"]; productId: string; name: string; priceCents: number; group: string | null };
/**
 * Uma linha do consumo. unitCents null = item sem preço unitário conhecido (a quantidade não muda; só sai).
 * original = o valor que o item já tinha: com a mesma quantidade, vale exatamente isso.
 * poolFee = correção de conta do aplicativo que cobra os 10% do bar: item do bar mudado ou novo leva a taxa.
 */
export type PickRow = { id: string; category: ConsumptionChargeItem["category"]; name: string; quantity: number; unitCents: number | null;
  original?: { quantity: number; totalCents: number }; poolFee?: boolean };

export const rowTotal = (row: PickRow): number =>
  row.original && row.quantity === row.original.quantity ? row.original.totalCents
    : correctedItemTotal(row.category, row.unitCents ?? 0, row.quantity, !!row.poolFee);
export const rowsTotal = (rows: readonly PickRow[]) => rows.reduce((sum, row) => sum + rowTotal(row), 0);
export const rowFromProduct = (product: MenuProduct, quantity = 1, poolFee = false): PickRow =>
  ({ id: productItemId(product.category, product.productId), category: product.category, name: product.name, quantity, unitCents: product.priceCents,
    ...(poolFee ? { poolFee } : {}) });
const clamp = (value: number) => Math.max(1, Math.min(MAX_PICK_QUANTITY, Math.trunc(value)));

/** Quantidade: aceita apagar e digitar de novo; só confere (1 a 999) ao sair do campo. */
function QuantityInput({ row, disabled, onChange }: { row: PickRow; disabled?: boolean; onChange: (quantity: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return <input aria-label={`Quantidade de ${row.name}`} type="number" inputMode="numeric" min={1} max={MAX_PICK_QUANTITY} step={1}
    value={text ?? String(row.quantity)} disabled={disabled}
    onChange={event => { setText(event.target.value); const value = Number(event.target.value); if (event.target.value !== "" && Number.isFinite(value) && value >= 1) onChange(clamp(value)); }}
    onBlur={() => { setText(null); }}/>;
}

/**
 * Escolha de produtos do cardápio (frigobar e bar da piscina) com a quantidade de cada um. O preço é o do cadastro e
 * não se digita; o total é a soma. Produto já escolhido não se repete: escolher de novo soma 1 na quantidade.
 */
export function ConsumptionProductPicker({ products, rows, onChange, disabled, loading, poolFee = false, onRetry, error }: {
  products: readonly MenuProduct[]; rows: readonly PickRow[]; onChange: (rows: PickRow[]) => void; disabled?: boolean;
  /** Cardápio ainda carregando. */ loading?: boolean; /** Correção de conta que cobra os 10% do bar. */ poolFee?: boolean;
  /** Cardápio não carregou: mensagem e como tentar de novo. */ error?: string | null; onRetry?: () => void;
}) {
  const id = useId();
  const [choice, setChoice] = useState("");
  const byKey = new Map(products.map(product => [productItemId(product.category, product.productId), product]));
  function add() {
    const product = byKey.get(choice);
    if (!product) return;
    const key = productItemId(product.category, product.productId);
    const existing = rows.find(row => row.id === key);
    onChange(existing ? rows.map(row => row.id === key && row.unitCents !== null ? { ...row, quantity: clamp(row.quantity + 1) } : row)
      : [...rows, rowFromProduct(product, 1, poolFee && product.category === "pool_bar")]);
    setChoice("");
  }
  const setQuantity = (key: string, quantity: number) => onChange(rows.map(row => row.id === key ? { ...row, quantity: clamp(quantity) } : row));
  const groups = (["minibar", "pool_bar"] as const).map(category => ({ category,
    items: products.filter(product => product.category === category).sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "", "pt-BR") || a.name.localeCompare(b.name, "pt-BR")) }))
    .filter(group => group.items.length);
  const placeholder = loading ? "Carregando o cardápio…" : error ? "Cardápio indisponível" : products.length ? "Escolha um produto" : "Nenhum produto ativo no cardápio";
  return <div className={picker.picker}>
    <div className={picker.add}>
      <label htmlFor={`${id}-product`}>Produto do cardápio</label>
      <div>
        <select id={`${id}-product`} value={choice} disabled={disabled || loading || !products.length} onChange={event => setChoice(event.target.value)}>
          <option value="">{placeholder}</option>
          {groups.map(group => <optgroup key={group.category} label={CATEGORY_LABEL[group.category]}>
            {group.items.map(product => <option key={product.productId} value={productItemId(product.category, product.productId)}>
              {product.group && group.category === "pool_bar" ? `${product.group} · ` : ""}{product.name} — {money(product.priceCents)}</option>)}
          </optgroup>)}
        </select>
        <button type="button" disabled={disabled || !choice} onClick={add}>Adicionar</button>
      </div>
      {error ? <p role="alert" className={picker.error}>{error} {onRetry ? <button type="button" onClick={onRetry} disabled={disabled}>Tentar de novo</button> : null}</p> : null}
      {poolFee ? <p className={picker.hint}>Esta conta cobra a taxa de serviço de 10% no bar da piscina: item do bar mudado ou incluído leva a taxa.</p> : null}
    </div>
    {rows.length ? <ul className={picker.rows} aria-label="Produtos do consumo">{rows.map(row => <li key={row.id}>
      <span className={picker.name}>{row.name}<small>{CATEGORY_LABEL[row.category]}{row.unitCents !== null ? ` · ${money(row.unitCents)} cada` : ""}{row.poolFee ? " + 10%" : ""}</small></span>
      <span className={picker.quantity}>
        <button type="button" aria-label={`Diminuir ${row.name}`} disabled={disabled || row.unitCents === null || row.quantity <= 1} onClick={() => setQuantity(row.id, row.quantity - 1)}>−</button>
        <QuantityInput row={row} disabled={disabled || row.unitCents === null} onChange={quantity => setQuantity(row.id, quantity)}/>
        <button type="button" aria-label={`Aumentar ${row.name}`} disabled={disabled || row.unitCents === null || row.quantity >= MAX_PICK_QUANTITY} onClick={() => setQuantity(row.id, row.quantity + 1)}>+</button>
      </span>
      <strong>{money(rowTotal(row))}</strong>
      <button type="button" className={picker.remove} aria-label={`Retirar ${row.name}`} disabled={disabled} onClick={() => onChange(rows.filter(item => item.id !== row.id))}>Retirar</button>
    </li>)}</ul> : <p className={picker.empty}>Nenhum produto escolhido.</p>}
    <p className={picker.total} aria-live="polite">Total <strong>{money(rowsTotal(rows))}</strong></p>
  </div>;
}
