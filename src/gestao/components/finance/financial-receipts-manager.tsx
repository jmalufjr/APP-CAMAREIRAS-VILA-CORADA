"use client";
import { useState } from "react";
import Link from "next/link";
import { batchHref } from "@/gestao/lib/finance/ota-batches";
import { useRouter } from "next/navigation";
import { FinanceDialog } from "./finance-dialog";
import { ReceiptDistributionEditor } from "./receipt-distribution-editor";
import { currentFortalezaDate, financialReceiptMethods, isCardMethod, registeredReceiptHref, type FinancialReceipt, type FinancialReceiptMethod } from "@/gestao/lib/finance/financial-receipts";
import { accountAcceptsMethod, type FinancialAccountChoice } from "@/gestao/lib/finance/financial-accounts";
import { RECEIPT_BANK_LABELS, isCashReceipt, receiptBankState, type ReceiptBankState } from "@/gestao/lib/finance/bank-entry-situation";
import { BancoDoBrasilBrand, isBancoDoBrasil } from "./bank-brand";
import styles from "./financial-transaction-statement.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
import { reconciliationHref } from "./bank-reconciliation-view";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
/** Dinheiro vindo da Stays ou do consumo está guardado como "Outro", com a marca na descrição: na tela é Dinheiro. */
const methodLabel = (receipt: Pick<FinancialReceipt, "method" | "description">) => isCashReceipt(receipt) ? financialReceiptMethods.cash : financialReceiptMethods[receipt.method];
const infoText = (info: ReceiptStatementInfo | undefined) => info ? `${info.kindLabel} ${info.guestName ?? ""} ${info.reservations.map(reservation => reservation.reference).join(" ")} ${BANK_SHORT_LABELS[info.bankState]}` : "";
const date = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const longDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const fresh = () => ({ effectiveDate: currentFortalezaDate(), amount: "", method: "bank_transfer" as FinancialReceiptMethod, account: "", description: "", reason: "" });
type Mode = "edit" | "cancel" | null;
/** O que a tela de Transações sabe a mais sobre cada entrada: situação no extrato, tipo, hóspede e reservas. */
export type ReceiptStatementInfo = {
  bankState: ReceiptBankState; kindLabel: string; guestName: string | null;
  reservations: readonly { reference: string }[]; reservationCount: number;
  /** Conta em que a entrada foi lançada: o link "Conciliar no extrato" abre a Conciliação já nela. */
  accountId?: string | null; accountKind?: string | null;
};
const BANK_SHORT_LABELS: Record<ReceiptBankState, string> = { with: "Conciliada", without: "Pendente", cash: "Não passa no banco" };
/** Fora do banco, a situação mostra "Dinheiro" ou o nome da conta (Conta da Érika, Outros). */
const bankStateLabel = (state: ReceiptBankState, receipt: Pick<FinancialReceipt, "method" | "description" | "financialAccount">) => state === "cash" ? isCashReceipt(receipt) ? methodLabel(receipt) : receipt.financialAccount : BANK_SHORT_LABELS[state];
export function FinancialReceiptsManager({ receipts, accounts = [], available = true, reservationReference, collectionMode, totalReceivableCents = null, directPendingCents = 0, statementView = false, statementInfo, openReceiptId = null }: {
  /** Entrada que já chega com os detalhes abertos (tela de uma entrada só). */
  openReceiptId?: string | null;
  receipts: readonly FinancialReceipt[]; available?: boolean; reservationReference?: string;
  accounts?: readonly FinancialAccountChoice[];
  collectionMode?: "direct" | "ota" | "unknown"; totalReceivableCents?: number | null; directPendingCents?: number; statementView?: boolean;
  /** Só no extrato de transações: por id da entrada. Sem isso a linha fica como sempre foi. */
  statementInfo?: Readonly<Record<string, ReceiptStatementInfo>>;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [selected, setSelected] = useState<FinancialReceipt | null>(null);
  const [draft, setDraft] = useState(fresh);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [distributionReceipt, setDistributionReceipt] = useState<string | null>(null);
  const [registeredInReservation, setRegisteredInReservation] = useState<{ settled: boolean; account: string } | null>(null);
  const [requestId, setRequestId] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<string, { status: FinancialReceipt["status"]; previousUpdatedAt: string }>>({});
  const [toggleErrors, setToggleErrors] = useState<Record<string, string>>({});
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(openReceiptId);
  const [statementSearch, setStatementSearch] = useState("");
  const close = () => { if (!pending) { setMode(null); setSelected(null); setError(null); } };
  function open(mode: Exclude<Mode, null>, receipt: FinancialReceipt | null = null) {
    setRequestId(crypto.randomUUID());
    setSelected(receipt); setError(null); setMode(mode);
    setDraft(receipt ? { effectiveDate: receipt.effectiveDate, amount: (receipt.amountCents / 100).toFixed(2), method: receipt.method, account: receipt.financialAccount, description: receipt.description ?? "", reason: "" } : { ...fresh(), account: accounts.find(account => account.active && account.kind === "bank")?.name ?? "" });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!mode) return;
    setPending(true); setError(null);
    try {
      const transition = mode !== "edit";
      const creatingInReservation = Boolean(reservationReference && !selected && !transition);
      const url = creatingInReservation ? gestaoPath(`/api/reservations/${encodeURIComponent(reservationReference!)}/financial-receipts`)
        : gestaoPath(`/api/financeiro/recebimentos${selected ? `/${selected.id}` : ""}${transition ? "/transition" : ""}`);
      const response = await fetch(url, { method: transition || !selected ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(transition ? { action: mode, reason: draft.reason } : {
        effectiveDate: draft.effectiveDate, amountCents: Math.round(Number(draft.amount.replace(",", ".")) * 100), method: draft.method,
        financialAccount: draft.account, description: draft.description.trim() || null,
        requestId,
      }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar a entrada.");
      if (!selected && !transition) {
        if (typeof body.receiptId !== "string" || !body.receiptId) throw new Error("O servidor não confirmou o identificador da entrada. Confira o extrato antes de tentar novamente.");
        if (reservationReference) {
          if (body.distributed !== true) throw new Error("A entrada foi criada, mas a distribuição não foi confirmada. Confira Transações antes de tentar novamente.");
          setRegisteredInReservation({ settled: draftSettled, account: draft.account });
        }
        if (statementView) {
          setStatementSearch("");
          setExpandedReceiptId(body.receiptId);
          setMode(null); setSelected(null);
          router.replace(registeredReceiptHref(body.receiptId));
          return;
        }
      }
      setMode(null); setSelected(null); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setPending(false); }
  }
  async function toggleReconciliation(receipt: FinancialReceipt, reconciled: boolean) {
    if (togglingId || pending) return;
    setTogglingId(receipt.id); setToggleErrors(current => ({ ...current, [receipt.id]: "" }));
    try {
      const response = await fetch(gestaoPath(`/api/financeiro/recebimentos/${receipt.id}/transition`), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: reconciled ? "reopen" : "reconcile" }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Não foi possível alterar a conciliação.");
      setStatusOverrides(current => ({ ...current, [receipt.id]: { status: reconciled ? "unmatched" : "reconciled", previousUpdatedAt: receipt.updatedAt } }));
      router.refresh();
    } catch (caught) { setToggleErrors(current => ({ ...current, [receipt.id]: caught instanceof Error ? caught.message : "Não foi possível alterar a conciliação." })); }
    finally { setTogglingId(null); }
  }
  const title = mode === "edit" ? selected ? "Editar entrada" : "Nova entrada financeira" : "Excluir entrada";
  const canCreate = available && (!reservationReference || directPendingCents > 0);
  const createUnavailable = !available ? "Atualize a reserva antes de registrar uma entrada." : collectionMode === "ota"
    ? "A hospedagem da OTA é recebida pelo lote. Não há extras ou consumo pendentes para receber diretamente."
    : "Não há cobrança direta pendente nesta reserva.";
  const kindOf = (name: string) => accounts.find(account => account.name === name)?.kind;
  const eligibleAccounts = accounts.filter(account => (account.active || account.name === draft.account) && accountAcceptsMethod(account.kind, draft.method) && draft.effectiveDate >= account.openingDate)
    .sort((a, b) => Number(b.kind === "bank") - Number(a.kind === "bank"));
  /** Conta sugerida ao trocar o método: cartão na conta do cartão, dinheiro no caixa (se houver), o resto no banco. Conta fora do banco já escolhida fica. */
  const accountFor = (method: FinancialReceiptMethod) => {
    if (kindOf(draft.account) === "other") return draft.account;
    const usable = accounts.filter(account => account.active && draft.effectiveDate >= account.openingDate);
    const bank = usable.find(account => account.kind === "bank");
    const own = isCardMethod(method) ? "card" : method === "cash" ? "cash" : null;
    return ((own && usable.find(account => account.kind === own)) || bank)?.name ?? "";
  };
  /** Não espera extrato: dinheiro em mãos, ou conta fora do banco da pousada (Conta da Érika, Outros). */
  const settled = (receipt: { method: string; description?: string | null; financialAccount: string }) => receiptBankState({ ...receipt, matched: false, accountKind: kindOf(receipt.financialAccount) }) === "cash";
  const draftSettled = settled({ method: draft.method, financialAccount: draft.account });
  const selectedAccount = eligibleAccounts.find(account => account.name === draft.account);
  const visibleReceipts = statementView ? receipts.filter(receipt => `${receipt.receiptCode} ${receipt.description ?? ""} ${receipt.batchTitle ?? ""} ${receipt.financialAccount} ${methodLabel(receipt)} ${infoText(statementInfo?.[receipt.id])}`.toLocaleLowerCase("pt-BR").includes(statementSearch.toLocaleLowerCase("pt-BR").trim())) : [];
  const groups = statementView ? Object.groupBy(visibleReceipts, receipt => receipt.effectiveDate) : {};
  return <section className={`financialReceiptLedger ${statementView ? styles.ledger : ""}`}><header><div><p>{statementView ? "REGISTRADAS NO SISTEMA" : "REGISTRO FINANCEIRO"}</p><h2>{statementView ? "Entradas do sistema" : "Entradas na conta"}</h2><span>{reservationReference ? "Dinheiro distribuído para esta reserva. Uma entrada pode atender outras estadias; ao editar, você altera o recebimento inteiro." : statementView ? "O que foi lançado como recebido, por data do recebimento. Abra uma linha para distribuir ou editar. A ligação com o extrato do banco é feita na Conciliação." : "Registre, edite e confira os valores recebidos."}</span></div><button className="financialPrimaryAction" type="button" disabled={!canCreate} onClick={() => open("edit")}>{reservationReference ? "Registrar entrada nesta reserva" : "Nova entrada"}</button></header>
    {reservationReference ? <p className="reservationReceiptAvailability" role="status">
      {available && totalReceivableCents !== null ? <>{collectionMode === "ota" ? "Total previsto em conta" : "Total a receber"}: <strong>{money(totalReceivableCents)}</strong>. </> : null}
      {canCreate ? <>{totalReceivableCents === null || directPendingCents !== totalReceivableCents ? <>Disponível para nova entrada direta: <strong>{money(directPendingCents)}</strong>. </> : null}A entrada será vinculada a esta reserva. Dinheiro e contas fora do banco da pousada já entram como conciliados; o resto aguarda o extrato do banco.</> : createUnavailable}
    </p> : null}
    {reservationReference && collectionMode === "ota" ? <p>Somente a hospedagem entra no lote da OTA. Extras e consumo são recebidos diretamente pela pousada e vinculados às cobranças desta reserva.</p> : null}
    {registeredInReservation ? <p role="status">{registeredInReservation.settled ? "Entrada registrada nesta reserva, já conciliada." : kindOf(registeredInReservation.account) === "card" ? "Entrada no cartão registrada e distribuída nesta reserva. Fica pendente até termos os dados da maquininha." : "Entrada registrada e distribuída nesta reserva. Falta somente a conciliação bancária."}</p> : null}
    {reservationReference ? <p>Para uma entrada já registrada, use <Link href={gestaoPath("/financeiro/transacoes")}>Transações</Link> e distribua o valor, sem criar outra entrada.</p> : null}
    {statementView ? <div className={styles.statement}><div className={styles.toolbar}><strong>{receipts.length} {receipts.length === 1 ? "lançamento" : "lançamentos"}<small> nesta página</small></strong><label><span className={styles.visuallyHidden}>Localizar nesta página</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.4 15.4 5 5"/></svg><input type="search" placeholder="Localizar nesta página" value={statementSearch} onChange={event => setStatementSearch(event.target.value)}/></label></div><div className={styles.columnHead} aria-hidden="true"><span>Tipo</span><span>Data</span><span>Descrição</span><span>Conta / método</span><span>Valor</span><span>Situação</span><span/></div><div className={styles.groups}>{Object.entries(groups).map(([groupDate, items]) => <section className={styles.day} key={groupDate} aria-label={longDate(groupDate)}><h3>{longDate(groupDate)}<span>{items?.length ?? 0} {(items?.length ?? 0) === 1 ? "lançamento" : "lançamentos"}</span></h3><div className={styles.rows}>{items?.map(receipt => { const override = statusOverrides[receipt.id]; const displayedStatus = override?.previousUpdatedAt === receipt.updatedAt ? override.status : receipt.status; const reconciled = displayedStatus === "reconciled"; const cancelled = displayedStatus === "cancelled"; const expanded = expandedReceiptId === receipt.id; const info = statementInfo?.[receipt.id]; return <article className={styles.row} data-cancelled={cancelled} key={receipt.id}>
      <div className={styles.rowMain}><span className={styles.glyph} aria-label="Entrada"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3v14m0 0-5-5m5 5 5-5M4 20h16"/></svg></span><time dateTime={receipt.effectiveDate}>{date(receipt.effectiveDate)}</time><div className={styles.identity}><strong>{receipt.batchTitle ? `Repasse · ${receipt.batchTitle}` : receipt.description || "Entrada financeira"}</strong><span>{receipt.receiptCode}{info ? <>{info.kindLabel ? ` · ${info.kindLabel}` : ""}{info.guestName ? ` · ${info.guestName}` : ""}{info.reservations.slice(0, 2).map(reservation => <span key={reservation.reference}> · <Link href={gestaoPath(`/reservas/${encodeURIComponent(reservation.reference)}`)}>Reserva {reservation.reference}</Link></span>)}{info.reservationCount > 2 ? ` · mais ${info.reservationCount - 2}` : ""}</> : null}</span></div><span className={styles.account}>{receipt.financialAccount}<small>{methodLabel(receipt)}</small></span><strong className={styles.amount}>{cancelled ? "" : "+"}{money(receipt.amountCents)}</strong>{info && !cancelled ? <span className={styles.status} data-bank={info.bankState} title={RECEIPT_BANK_LABELS[info.bankState]}>{bankStateLabel(info.bankState, receipt)}</span> : <span className={styles.status} data-status={displayedStatus}>{cancelled ? "Cancelada" : reconciled ? "Conciliada" : "A conciliar"}</span>}<button className={styles.detailsButton} type="button" aria-expanded={expanded} aria-controls={`transaction-details-${receipt.id}`} aria-label={`${expanded ? "Fechar" : "Abrir"} detalhes da transação ${receipt.receiptCode}`} onClick={() => setExpandedReceiptId(expanded ? null : receipt.id)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>
      {expanded ? <div id={`transaction-details-${receipt.id}`} className={styles.details}><dl><div><dt>Data do recebimento</dt><dd>{date(receipt.effectiveDate)}</dd></div><div><dt>Distribuído</dt><dd>{receipt.distributedCents === undefined ? "Indisponível" : money(receipt.distributedCents)}</dd></div><div><dt>Sem destino</dt><dd>{receipt.distributedCents === undefined ? "Indisponível" : money(receipt.amountCents - receipt.distributedCents)}</dd></div><div><dt>Registrada em</dt><dd>{new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(receipt.createdAt))}</dd></div></dl>{receipt.externalReference ? <p>Referência: {receipt.externalReference}</p> : null}{info && !cancelled ? <p className={styles.bankNote} data-bank={info.bankState}>{info.bankState === "with" ? "Já está ligada a uma entrada do extrato do banco." : info.bankState === "cash" ? !isCashReceipt(receipt) ? `Recebida em ${receipt.financialAccount}, fora do banco da pousada: já está resolvida e não aparece no extrato.` : "Recebida em dinheiro, em mãos: já está resolvida e não aparece no extrato do banco." : info.accountKind === "card" ? "Recebida no cartão: fica pendente até termos os dados da maquininha e as taxas." : "Ainda não foi encontrada no extrato do banco."}</p> : null}<div className={styles.actions}>{!cancelled ? <>{info?.bankState === "without" && info.accountKind !== "card" ? <Link href={gestaoPath(reconciliationHref({ accountId: info.accountId, pane: "system", systemSearch: receipt.receiptCode }))}>Conciliar no extrato</Link> : null}{receipt.batchTitle ? <Link href={gestaoPath(receipt.batchId ? batchHref(receipt.batchId) : "/lotes?status=received")}>Gerenciar lote</Link> : <><button type="button" disabled={!available || receipt.distributionVersion === undefined} onClick={() => setDistributionReceipt(receipt.id)}>Distribuir</button><button type="button" disabled={!available || reconciled} onClick={() => open("edit", receipt)}>Editar</button></>}{info ? info.bankState === "with" ? null
        /* Com a situação no extrato à vista, o interruptor antigo deixa de se chamar "conciliação": ele só marca a entrada como conferida e não cria ligação com o extrato. Entrada já ligada não tem o interruptor (quem desfaz é a Conciliação). */
        : <div className="receiptReconciliation" title="Marca manual: não liga a entrada ao extrato do banco. Para ligar, use Conciliar no extrato."><span>Conferida à mão<small>{reconciled ? "Sim" : "Não"} · não liga ao extrato</small></span><button type="button" className="receiptReconciliationSwitch" role="switch" aria-label={`Marcar a entrada ${receipt.receiptCode} como conferida à mão (não liga ao extrato do banco)`} aria-checked={reconciled} disabled={togglingId !== null || !available} onClick={() => toggleReconciliation(receipt, reconciled)}><span aria-hidden="true"/></button></div>
        : <div className="receiptReconciliation"><span>Conciliação bancária<small>{reconciled ? "Conciliada" : "Pendente"}</small></span><button type="button" className="receiptReconciliationSwitch" role="switch" aria-label={`Conciliação bancária da entrada ${receipt.receiptCode}`} aria-checked={reconciled} disabled={togglingId !== null || !available} onClick={() => toggleReconciliation(receipt, reconciled)}><span aria-hidden="true"/></button></div>}{!receipt.batchTitle ? <button type="button" className={styles.danger} disabled={!available} onClick={() => open("cancel", receipt)}>Excluir</button> : null}</> : <span>Entrada preservada no histórico.</span>}</div>{toggleErrors[receipt.id] ? <p role="alert" className="receiptReconciliationError">{toggleErrors[receipt.id]}</p> : null}</div> : null}
    </article>; })}</div></section>)}{statementSearch && visibleReceipts.length === 0 ? <p className={styles.noResults}>Nenhum lançamento nesta página corresponde à busca.</p> : null}</div></div> : <div className={styles.reservationReceiptList}>{receipts.map(receipt => { const override = statusOverrides[receipt.id]; const displayedStatus = override?.previousUpdatedAt === receipt.updatedAt ? override.status : receipt.status; const reconciled = displayedStatus === "reconciled"; const cancelled = displayedStatus === "cancelled"; const expanded = expandedReceiptId === receipt.id; return <article key={receipt.id} className={styles.reservationReceiptCard}>
      <div className={styles.reservationReceiptMain}>
        <div className={styles.reservationReceiptIdentity}><span className={`financialReceiptStatus ${displayedStatus}`}>{cancelled ? "Cancelada" : reconciled || settled(receipt) ? "Conciliada" : "A conciliar"}</span><b>{receipt.receiptCode}</b><small>{date(receipt.effectiveDate)} · {methodLabel(receipt)} · {receipt.financialAccount}</small></div>
        <div className={styles.reservationReceiptValue}><span>Nesta reserva</span><strong>{money(receipt.reservationDistributedCents ?? 0)}</strong>{receipt.amountCents !== receipt.reservationDistributedCents ? <small>Entrada total {money(receipt.amountCents)}</small> : null}</div>
        <button className={styles.reservationReceiptExpand} type="button" aria-label={`${expanded ? "Fechar" : "Abrir"} detalhes da entrada ${receipt.receiptCode}`} aria-expanded={expanded} aria-controls={`reservation-receipt-${receipt.id}`} onClick={() => setExpandedReceiptId(expanded ? null : receipt.id)}><span>{expanded ? "Fechar" : "Detalhes"}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
      </div>
      {expanded ? <div id={`reservation-receipt-${receipt.id}`} className={styles.reservationReceiptDetails}>
        <dl><div><dt>Recebimento total</dt><dd>{money(receipt.amountCents)}</dd></div><div><dt>Distribuído</dt><dd>{receipt.distributedCents === undefined ? "Indisponível" : money(receipt.distributedCents)}</dd></div><div><dt>Sem destino</dt><dd>{receipt.distributedCents === undefined ? "Indisponível" : money(receipt.amountCents - receipt.distributedCents)}</dd></div>{receipt.description ? <div><dt>Observação</dt><dd>{receipt.description}</dd></div> : null}</dl>
        {cancelled ? <p>Entrada cancelada e preservada no histórico.</p> : <div className={styles.reservationReceiptActions}>
          {receipt.batchTitle ? <Link href={gestaoPath(receipt.batchId ? batchHref(receipt.batchId) : "/lotes?status=received")}>Gerenciar lote</Link> : <><button type="button" disabled={!available || receipt.distributionVersion === undefined} onClick={() => setDistributionReceipt(receipt.id)}>Distribuir</button><button type="button" disabled={!available || reconciled} onClick={() => open("edit", receipt)}>Editar</button></>}
          <div className="receiptReconciliation"><span>Conciliação bancária<small>{reconciled ? "Conciliada" : "Pendente"}</small></span><button type="button" className="receiptReconciliationSwitch" role="switch" aria-label={`Conciliação bancária da entrada ${receipt.receiptCode}`} aria-checked={reconciled} disabled={togglingId !== null || !available} onClick={() => toggleReconciliation(receipt, reconciled)}><span aria-hidden="true"/></button></div>
          {!receipt.batchTitle ? <button className={styles.reservationReceiptDanger} type="button" disabled={!available} onClick={() => open("cancel", receipt)}>Excluir</button> : null}
        </div>}
        {toggleErrors[receipt.id] ? <p role="alert" className="receiptReconciliationError">{toggleErrors[receipt.id]}</p> : null}
      </div> : null}
    </article>; })}</div>}
    {distributionReceipt ? <ReceiptDistributionEditor key={distributionReceipt} receiptId={distributionReceipt} initialReference={reservationReference} onClose={() => setDistributionReceipt(null)} onSaved={() => { setDistributionReceipt(null); router.refresh(); }}/> : null}
    {mode ? <FinanceDialog title={title} busy={pending} onClose={close}>
      <form className="financeReceiptForm" onSubmit={save}>
        <div className="financeOperationBody">
          {mode === "edit" && !selected && reservationReference ? <div className="reservationReceiptDestination">
            <span>Destino da entrada</span><strong>Reserva {reservationReference}</strong>
            <small>Até {money(directPendingCents)} em cobranças diretas pendentes. O valor será distribuído nesta reserva ao salvar{draftSettled ? " e já entra como conciliado, porque não passa pelo banco da pousada" : kindOf(draft.account) === "card" ? " e ficará pendente na conta do cartão" : " e ficará a conciliar no extrato"}.</small>
            {collectionMode === "ota" ? <small>Hospedagem da OTA é recebida exclusivamente pelo lote. Aqui entram somente extras e consumo diretos.</small> : null}
            <small>Registre somente dinheiro efetivamente recebido. Se ele já foi lançado, distribua a entrada existente em Transações.</small>
          </div> : null}
          <div className="canonicalFormGrid financeReceiptEntryGrid">
            {mode === "edit" ? <>
              <label><span>Data do recebimento</span><input autoFocus required type="date" value={draft.effectiveDate} onChange={event => setDraft({ ...draft, effectiveDate: event.target.value })}/></label>
              <label><span>Valor recebido</span><input required type="number" min="0.01" max={reservationReference && !selected ? (directPendingCents / 100).toFixed(2) : undefined} step="0.01" value={draft.amount} onChange={event => setDraft({ ...draft, amount: event.target.value })}/></label>
              <label><span>Método</span><select value={draft.method} onChange={event => {
                const method = event.target.value as FinancialReceiptMethod;
                setDraft({ ...draft, method, account: accountFor(method) });
              }}>{Object.entries(financialReceiptMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <div className="financeAccountField">
                <label><span>Conta financeira</span><select required value={draft.account} onChange={event => setDraft({ ...draft, account: event.target.value })}>
                  <option value="">Selecione uma conta</option>
                  {eligibleAccounts.map(account => <option key={account.id} value={account.name}>{account.kind === "cash" ? `Caixa · ${account.name}` : account.kind === "other" ? `Fora do banco · ${account.name}` : account.kind === "card" ? `Cartão · ${account.name}` : `${account.bankName || "Banco não informado"} · ${account.name}`}</option>)}
                </select></label>
                {selectedAccount ? <div className="financeAccountSelected">
                  {isBancoDoBrasil(selectedAccount) ? <BancoDoBrasilBrand /> : <span className="financeAccountGlyph" aria-hidden="true">{selectedAccount.kind === "cash" ? "Cx" : selectedAccount.kind === "other" ? "O" : selectedAccount.kind === "card" ? "Ct" : "B"}</span>}
                  <span>{selectedAccount.kind === "cash" ? "Caixa" : selectedAccount.kind === "other" ? "Fora do banco" : selectedAccount.kind === "card" ? "Cartão" : selectedAccount.bankName || "Banco não informado"}<small>{selectedAccount.name}</small></span>
                </div> : null}
                {selectedAccount?.kind === "other" ? <small role="status">Fora do Banco do Brasil: a entrada já fica conciliada.</small>
                  : selectedAccount?.kind === "card" ? <small role="status">Valor cheio, sem taxa: a entrada fica pendente até termos os dados da maquininha.</small> : null}
              </div>
              {eligibleAccounts.length === 0 ? <p className="wide">Não há conta compatível com o método e a data. <Link href={gestaoPath("/financeiro/contas")}>Cadastre uma conta</Link> antes de registrar a entrada.</p> : null}
              <label className="wide"><span>Observação (opcional)</span><textarea rows={3} maxLength={200} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })}/></label>
            </> : <p className="wide">Esta entrada será cancelada e mantida no histórico. Nenhum lançamento de hospedagem será alterado.</p>}
            {mode === "cancel" ? <label className="wide"><span>Justificativa</span><input autoFocus required minLength={3} maxLength={300} value={draft.reason} onChange={event => setDraft({ ...draft, reason: event.target.value })}/></label> : null}
          </div>
        </div>
        <footer className="canonicalModalFooter">
          <div aria-live="polite">{error ? <span className="error">{error}</span> : <small>Operação registrada no histórico financeiro.</small>}</div>
          <div><button type="button" disabled={pending} onClick={close}>Voltar</button><button className={mode === "cancel" ? "danger" : "primary"} type="submit" disabled={pending}>{pending ? "Salvando…" : "Confirmar"}</button></div>
        </footer>
      </form>
    </FinanceDialog> : null}
  </section>;
}
