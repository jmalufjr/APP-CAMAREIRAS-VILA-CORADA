"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FinancialAccount, FinancialAccountKind } from "@/gestao/lib/finance/financial-accounts";
import { BancoDoBrasilBrand, isBancoDoBrasil } from "./bank-brand";
import { FinanceDialog } from "./finance-dialog";
import styles from "./financial-accounts.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type Movement = { id: string; effectiveDate: string; recordedAt: string; type: "receipt_post" | "receipt_reverse"; amountCents: number; receiptId: string; reason: string };
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const date = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
/** Conta que não é de banco: caixa (dinheiro), cartão ou outros (fora do banco da pousada, como a Conta da Érika). */
const KIND_TEXT = { cash: { label: "Caixa", detail: "Recebimentos em dinheiro" }, other: { label: "Fora do banco", detail: "Recebimentos que não caíram na conta da pousada, como os da conta da Érika, e já entram como conciliados. Não somam no saldo do banco." }, card: { label: "Cartão", detail: "Recebimentos no cartão, pelo valor cheio. Ainda sem taxas e sem os dados da maquininha." } } as const;
const initial = (): FinancialAccount => ({ id: "", name: "", kind: "bank", bankCode: "", bankName: "", agency: "", accountNumber: "", accountDigit: "", accountType: "checking", holderName: "", holderDocument: "", pixKey: "", openingDate: new Date().toISOString().slice(0, 10), openingBalanceCents: 0, balanceCents: 0, active: true, revision: 0 });

export function FinancialAccountsManager({ accounts, available, selectedId, movements, movementsAvailable }: {
  accounts: FinancialAccount[]; available: boolean; selectedId: string | null; movements: Movement[]; movementsAvailable: boolean;
}) {
  const router = useRouter();
  const selected = accounts.find(account => account.id === selectedId) ?? null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<FinancialAccount>(initial);
  const [openingBalance, setOpeningBalance] = useState("0,00");
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function open(account?: FinancialAccount) {
    const value = account ?? initial();
    setDraft(value); setOpeningBalance((value.openingBalanceCents / 100).toFixed(2).replace(".", ","));
    setRequestId(crypto.randomUUID()); setError(null); setEditing(true);
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      const normalized = openingBalance.trim().replace(",", ".");
      if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) throw new Error("Informe um saldo inicial válido, com até duas casas decimais.");
      const cents = Math.round(Number(normalized) * 100);
      if (!Number.isSafeInteger(cents)) throw new Error("Saldo inicial fora do limite permitido.");
      const bank = draft.kind === "bank";
      const response = await fetch(gestaoPath("/api/financeiro/contas"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        ...draft, id: draft.id || null, expectedRevision: draft.revision, requestId,
        openingBalanceCents: cents,
        bankCode: bank ? draft.bankCode : null, bankName: bank ? draft.bankName : null,
        agency: bank ? draft.agency : null, accountNumber: bank ? draft.accountNumber : null,
        accountDigit: bank ? draft.accountDigit : null, accountType: bank ? draft.accountType : null,
        holderName: bank ? draft.holderName : null, holderDocument: bank ? (draft.holderDocument ?? "").replace(/\D/g, "") : null,
        pixKey: bank ? draft.pixKey : null,
      }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar a conta.");
      setEditing(false); router.push(gestaoPath(`/financeiro/contas?account=${body.id}`)); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }
  return <section className={styles.workspace}>
    <header className={styles.heading}><div><p>FINANCEIRO / CONTAS</p><h1>Onde o dinheiro entra</h1><span>Cadastre as contas e acompanhe o saldo calculado pelos lançamentos financeiros.</span></div><button type="button" onClick={() => open()} disabled={!available}>Nova conta</button></header>
    <div className={styles.notice}>Este é o saldo <strong>interno</strong>: saldo inicial + entradas registradas − estornos. Ele só corresponde ao extrato bancário depois da conciliação. Não há conexão automática com o banco.</div>
    {!available ? <p role="alert" className={styles.empty}>As contas estão indisponíveis. Nenhum saldo será estimado.</p> : accounts.length === 0 ? <div className={styles.empty}><h2>Comece cadastrando uma conta</h2><p>Informe o saldo e a data de abertura reais. Só depois será possível registrar novas entradas em Transações.</p><button type="button" onClick={() => open()}>Cadastrar conta</button></div> : <div className={styles.layout}>
      <nav className={styles.accountList} aria-label="Contas financeiras">{accounts.map(account => <Link key={account.id} className={`${account.id === selectedId ? styles.selected : ""} ${isBancoDoBrasil(account) ? styles.bbAccount : ""}`} href={gestaoPath(`/financeiro/contas?account=${account.id}`)}><span className={styles.accountIdentity}>{isBancoDoBrasil(account) ? <span className={styles.bbSymbol}><BancoDoBrasilBrand /></span> : null}<span className={styles.accountText}><b>{account.name}</b><small>{account.kind === "bank" ? account.bankName : KIND_TEXT[account.kind].label}{!account.active ? " · Inativa" : ""}</small></span></span><strong>{money(account.balanceCents)}</strong></Link>)}</nav>
      {selected ? <section className={styles.detail} aria-label={`Detalhes de ${selected.name}`}>
        <header className={styles.detailHeading}><div>{isBancoDoBrasil(selected) ? <div className={styles.bbLogo}><BancoDoBrasilBrand variant="logo" /></div> : null}<p>{selected.kind === "bank" ? "CONTA BANCÁRIA" : KIND_TEXT[selected.kind].label.toUpperCase()} · {selected.active ? "ATIVA" : "INATIVA"}</p><h2>{selected.name}</h2>{selected.kind === "bank" ? <span>{selected.bankName} · Agência {selected.agency} · Conta {selected.accountNumber}{selected.accountDigit ? `-${selected.accountDigit}` : ""}</span> : <span>{KIND_TEXT[selected.kind].detail}</span>}</div><button type="button" onClick={() => open(selected)}>Editar conta</button></header>
        <div className={styles.balance}><span>Saldo interno atual</span><strong>{money(selected.balanceCents)}</strong><small>Início em {date(selected.openingDate)} · saldo inicial {money(selected.openingBalanceCents)}</small></div>
        <div className={styles.movementHeading}><div><h3>Movimentações recentes</h3><p>Créditos e estornos gerados pelas entradas financeiras. Até 50 registros.</p></div><Link href={gestaoPath("/financeiro/transacoes")}>Ver transações</Link></div>
        {!movementsAvailable ? <p role="alert">As movimentações estão indisponíveis.</p> : movements.length === 0 ? <p className={styles.noMovements}>Nenhuma movimentação registrada nesta conta.</p> : <div className={styles.movements}>{movements.map(movement => <article key={movement.id}><div><span className={movement.amountCents > 0 ? styles.credit : styles.reverse}>{movement.amountCents > 0 ? "Entrada" : "Estorno"}</span><Link href={gestaoPath(`/financeiro/transacoes?receiptId=${movement.receiptId}`)}>Ver transação</Link><small>{date(movement.effectiveDate)} · {movement.reason}</small></div><strong>{movement.amountCents > 0 ? "+" : "−"}{money(Math.abs(movement.amountCents))}</strong></article>)}</div>}
      </section> : null}
    </div>}
    {editing ? <FinanceDialog title={draft.id ? "Editar conta" : "Cadastrar conta"} busy={busy} onClose={() => { if (!busy) setEditing(false); }}><form onSubmit={save} className={styles.form}><p>Use os dados reais da conta. Correções de saldo inicial ficam registradas no histórico.</p>{error ? <p role="alert" className={styles.formError}>{error}</p> : null}<div className={styles.formGrid}>
      <label>Nome de exibição<input autoFocus required minLength={2} maxLength={80} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Ex.: Conta principal"/></label>
      <label>Tipo<select value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as FinancialAccountKind })}><option value="bank">Conta bancária</option><option value="cash">Caixa · dinheiro</option><option value="card">Cartão</option><option value="other">Outros · fora do banco</option></select></label>
      {draft.kind === "bank" ? <div className={styles.bankChoice}>{isBancoDoBrasil(draft) ? <div className={styles.bankSelected}><BancoDoBrasilBrand variant="logo" /><span>Banco 001 selecionado. Confira os dados da sua conta abaixo.</span></div> : <button type="button" className={styles.bankSuggestion} onClick={() => setDraft({ ...draft, bankCode: "001", bankName: "Banco do Brasil" })}><span className={styles.bbSymbol}><BancoDoBrasilBrand /></span><span>Usar Banco do Brasil <small>Preencher banco 001</small></span></button>}</div> : null}
      {draft.kind === "bank" ? <><label>Código do banco<input required inputMode="numeric" pattern="[0-9]{3}" maxLength={3} value={draft.bankCode ?? ""} onChange={event => setDraft({ ...draft, bankCode: event.target.value })} placeholder="3 dígitos"/></label><label>Banco<input required maxLength={120} value={draft.bankName ?? ""} onChange={event => setDraft({ ...draft, bankName: event.target.value })}/></label><label>Agência<input required maxLength={20} value={draft.agency ?? ""} onChange={event => setDraft({ ...draft, agency: event.target.value })}/></label><label>Número da conta<input required maxLength={30} value={draft.accountNumber ?? ""} onChange={event => setDraft({ ...draft, accountNumber: event.target.value })}/></label><label>Dígito<input maxLength={4} value={draft.accountDigit ?? ""} onChange={event => setDraft({ ...draft, accountDigit: event.target.value })}/></label><label>Modalidade<select value={draft.accountType ?? "checking"} onChange={event => setDraft({ ...draft, accountType: event.target.value as FinancialAccount["accountType"] })}><option value="checking">Corrente</option><option value="savings">Poupança</option><option value="payment">Pagamento</option></select></label><label>Nome do titular<input required maxLength={160} value={draft.holderName ?? ""} onChange={event => setDraft({ ...draft, holderName: event.target.value })}/></label><label>CPF/CNPJ do titular<input required inputMode="numeric" minLength={11} maxLength={18} value={draft.holderDocument ?? ""} onChange={event => setDraft({ ...draft, holderDocument: event.target.value })}/></label><label className={styles.wide}>Chave Pix · opcional<input maxLength={160} value={draft.pixKey ?? ""} onChange={event => setDraft({ ...draft, pixKey: event.target.value })}/></label></> : null}
      <label>Data do saldo inicial<input required type="date" value={draft.openingDate} onChange={event => setDraft({ ...draft, openingDate: event.target.value })}/></label><label>Saldo inicial (R$)<input required inputMode="decimal" value={openingBalance} onChange={event => setOpeningBalance(event.target.value)}/></label>
      <label className={styles.checkbox}><input type="checkbox" checked={draft.active} onChange={event => setDraft({ ...draft, active: event.target.checked })}/> Conta ativa para novos recebimentos</label>
    </div><footer><div><button type="button" disabled={busy} onClick={() => setEditing(false)}>Voltar</button><button type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar conta"}</button></div></footer></form></FinanceDialog> : null}
  </section>;
}
