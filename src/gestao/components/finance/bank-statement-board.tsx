"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { BankAccountChoice, BankCategory, BankEntry, BankSearchCounts, BankSummary, ReceiptCandidate, ReceiptTotals, RefundCandidate } from "@/gestao/lib/finance/bank-statements.server";
import {
  BANK_DIRECTIONS, BANK_DIRECTION_LABELS, RECEIPT_SCOPES, RECEIPT_SCOPE_LABELS, isPendingCategory, referenceFor, situationFilterLabel, situationFiltersFor,
  type BankDirection, type BankSituationFilter, type ReceiptScope,
} from "@/gestao/lib/finance/bank-entry-situation";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  amountSearch, candidatesQuery, categoryFilterApplies, categoryFits, classifyBody, classifyInterruption, classifyNotice, creditProgress, debitProgress, differenceExplanation, entriesQuery, entryPickState,
  findPair, isPicked, money, monthName, plural, progressHeadline, receiptPickState, receiptProgress, selectionPlan, sideRule, signedMoney, similarIds, toggled,
  type ClassifyDraft, type PairLink, type ReconciliationInitial, type ReconciliationPane,
} from "./bank-reconciliation-view";
import { ClassifyDialog, ConfirmDialog, RefundDialog, SelectionBar } from "./bank-statement-actions";
import { BankStatementImport } from "./bank-statement-import";
import { Overview, PairCable, entryOption, receiptOption } from "./bank-pair-link";
import { BankEntryRow, ListStatus, ReceiptRow, ScrollList, type RowFlow } from "./bank-statement-lists";
import { Meter, StatusTabs, type StatusTab } from "./bank-statement-progress";
import { mergeRows } from "./remote-pages";
import { useDebounced, useRemoteJson, useRemotePages } from "./use-remote-json";
import { FlowArrow } from "./flow-arrow";
import styles from "./bank-statement-board.module.css";

type Listing = { entries: BankEntry[]; count: number; page: number; counts: BankSearchCounts | null };
type CandidateListing = { candidates: ReceiptCandidate[]; count: number; page: number; totals: ReceiptTotals; overall: ReceiptTotals; months: string[] };
type Dialog = { kind: "classify"; entries: BankEntry[] } | { kind: "difference" } | { kind: "refund" } | { kind: "undo"; entry: BankEntry } | null;
type Posted = { ok: boolean; data: { error?: string; code?: string; [key: string]: unknown } | null };

const NONE: never[] = [];
const EXTRATOS = "/api/financeiro/extratos";
/**
 * Erros em que o que está na tela ficou velho: a lista é refeita e a seleção, limpa.
 * BANK_MATCH_AMOUNT_MISMATCH entra aqui porque a tela só oferece "Conciliar" quando as somas que ela conhece fecham (ou
 * ficam dentro do limite): se o servidor discorda, algum valor mudou depois que a lista foi carregada.
 */
const STALE_CODES = new Set(["BANK_ENTRY_UNAVAILABLE", "BANK_RECEIPT_UNAVAILABLE", "BANK_REFUND_UNAVAILABLE", "BANK_RECEIPT_CHANGED", "BANK_MATCH_AMOUNT_MISMATCH"]);
const AMOUNTS_CHANGED = "Algum valor mudou depois que a lista foi carregada, e as somas não fecham mais. A lista foi atualizada com os valores de agora: confira e marque de novo.";

/** Linhas do par no topo da lista: ele pode estar longe, em outra página ou fora do filtro. */
const onTop = <Row extends { id: string }>(first: readonly Row[], rows: Row[]) => first.length ? [...first, ...rows.filter(row => !isPicked(first, row.id))] : rows;
const SITUATION_TONES: Record<BankSituationFilter, StatusTab<string>["tone"]> = { open: "todo", matched: "ok", classified: "info", all: "info" };
const linkedText = (count: number) => count === 1 ? "a entrada do sistema ligada a ela" : `as ${count} entradas do sistema ligadas`;

async function post(path: string, body: unknown): Promise<Posted> {
  try {
    const response = await fetch(gestaoPath(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: response.ok, data: await response.json().catch(() => null) };
  } catch { return { ok: false, data: { error: "Sem conexão. Nada foi gravado; tente de novo." } }; }
}

const receiptNames = (receipt: ReceiptCandidate) => [receipt.guestName, ...receipt.reservations.map(reservation => reservation.guestName)];

/** `initial` = destino pedido na URL (links de item pendente de Transações e Reservas). Só vale na abertura da tela. */
export function BankStatementBoard({ accounts, readOnly = false, initial, heading }: {
  accounts: BankAccountChoice[]; readOnly?: boolean; initial?: ReconciliationInitial;
  /** Título da página e abas da área, mostrados ao lado do resumo. */
  heading?: ReactNode;
}) {
  const [accountId, setAccountId] = useState((initial?.accountId && accounts.some(account => account.id === initial.accountId) ? initial.accountId : null)
    ?? accounts.find(account => account.active && account.kind === "bank")?.id ?? accounts.find(account => account.active)?.id ?? accounts[0]?.id ?? "");
  const [month, setMonth] = useState(initial?.month ?? "");
  const [direction, setDirection] = useState<BankDirection>(initial?.direction ?? "credit");
  const [situation, setSituation] = useState<BankSituationFilter>(initial?.situation ?? "open");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState(initial?.search ?? "");
  const [receiptSearch, setReceiptSearch] = useState(initial?.systemSearch ?? "");
  const [receiptScope, setReceiptScope] = useState<ReceiptScope>(() => accounts.find(account => account.id === accountId)?.kind === "bank" ? "open" : "all");
  const [receiptMonth, setReceiptMonth] = useState("");
  const [systemTotals, setSystemTotals] = useState<Pick<CandidateListing, "totals" | "overall" | "months"> | null>(null);
  const [entries, setEntries] = useState<BankEntry[]>([]);
  const [receipts, setReceipts] = useState<ReceiptCandidate[]>([]);
  const [refunds, setRefunds] = useState<RefundCandidate[]>([]);
  const [link, setLink] = useState<PairLink | null>(null);
  const [pairOptions, setPairOptions] = useState<{ entries: BankEntry[]; receipts: ReceiptCandidate[] }>({ entries: [], receipts: [] });
  const [pairQuery, setPairQuery] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [pane, setPane] = useState<ReconciliationPane>(initial?.pane ?? "bank");
  const systemPane = useRef<HTMLElement>(null);
  const bankPane = useRef<HTMLElement>(null);
  const importPanel = useRef<HTMLDivElement>(null);

  const debouncedSearch = useDebounced(search);
  const debouncedReceiptSearch = useDebounced(receiptSearch);
  const debouncedPairQuery = useDebounced(pairQuery).trim();
  const activeAccount = accounts.find(account => account.id === accountId);
  // Conta sem extrato (cartão, caixa, Conta da Érika, outros): só existe o lado do sistema, e não há o que ligar.
  const statement = activeAccount?.kind === "bank";
  const credit = !statement || direction === "credit";
  // Quando a marcação começou no sistema, a lista dele fica parada: reordenar tiraria do lugar o que acabou de ser marcado.
  const fromSystem = link?.side === "system";
  const reference = useMemo(() => credit && !fromSystem ? referenceFor(entries) : null, [credit, fromSystem, entries]);
  const referenceAmount = reference?.amountCents ?? null, referenceDate = reference?.postedOn ?? null;

  const summary = useRemoteJson<BankSummary>(accountId && statement
    ? gestaoPath(`${EXTRATOS}?${new URLSearchParams({ view: "summary", accountId, ...(month ? { month } : {}) })}`) : null, revision);
  const listingUrl = accountId && statement ? gestaoPath(`${EXTRATOS}?${entriesQuery({ accountId, page: 1, month, direction, situation, category, search: debouncedSearch })}`) : null;
  const listing = useRemotePages<Listing>(listingUrl, revision);
  const candidatesUrl = accountId && credit
    ? gestaoPath(`${EXTRATOS}?${candidatesQuery({ accountId, page: 1, search: debouncedReceiptSearch, scope: receiptScope, month: receiptMonth,
      reference: referenceAmount !== null && referenceDate !== null ? { amountCents: referenceAmount, postedOn: referenceDate } : null })}`) : null;
  const candidates = useRemotePages<CandidateListing>(candidatesUrl, revision);
  // Par automático: procura entre todas as pendentes do outro lado, sem os filtros que estão na tela.
  const seeking = credit && link?.outcome === null;
  const seekReference = !seeking ? null : fromSystem ? referenceFor(receipts.map(receipt => ({ amountCents: receipt.amountCents, postedOn: receipt.date }))) : reference;
  const seekUrl = !seekReference ? null : gestaoPath(`${EXTRATOS}?${fromSystem
    ? entriesQuery({ accountId, page: 1, month: "", direction: "credit", situation: "open", category: "", search: amountSearch(seekReference.amountCents) })
    : candidatesQuery({ accountId, page: 1, search: "", reference: seekReference })}`);
  // Sem filtro no lado do sistema, a lista da tela já é esta mesma consulta: não pergunta duas vezes.
  const sameAsList = seekUrl !== null && seekUrl === candidatesUrl;
  const seekResult = useRemoteJson<Partial<Pick<Listing, "entries">> & Partial<Pick<CandidateListing, "candidates">> & { count: number }>(sameAsList ? null : seekUrl, revision);
  const seekFailed = sameAsList ? candidates.failed : seekResult.failed;
  const seekData = sameAsList ? candidates.loading ? null : candidates.pages[0] : seekResult.loading ? null : seekResult.data;
  if (seekReference && link && (seekFailed || seekData)) {
    const foundEntries = seekData && "entries" in seekData ? seekData.entries ?? [] : [];
    const foundReceipts = seekData && "candidates" in seekData ? seekData.candidates ?? [] : [];
    const found = seekFailed ? { pairId: null, optionIds: [] } : fromSystem
      ? findPair(foundEntries.map(entry => ({ id: entry.id, amountCents: entry.amountCents, date: entry.postedOn, names: [entry.payerName] })),
        { ...seekReference, names: receipts.flatMap(receiptNames) }, foundEntries.length === seekData!.count)
      : findPair(foundReceipts.map(receipt => ({ id: receipt.id, amountCents: receipt.amountCents, date: receipt.date, names: receiptNames(receipt) })),
        { ...seekReference, names: entries.map(entry => entry.payerName) });
    const optionIds = found.optionIds.length ? found.optionIds : fromSystem ? [] : similarIds(foundReceipts.map(receipt => ({ id: receipt.id, amountCents: receipt.amountCents, date: receipt.date })), seekReference);
    setLink({ side: link.side, optionIds, outcome: seekFailed ? "failed" : found.pairId ? "paired" : found.optionIds.length ? "choices" : "none" });
    setPairOptions({ entries: foundEntries.filter(entry => optionIds.includes(entry.id)), receipts: foundReceipts.filter(receipt => optionIds.includes(receipt.id)) });
    if (found.pairId && fromSystem) setEntries(foundEntries.filter(entry => entry.id === found.pairId));
    if (found.pairId && !fromSystem) setReceipts(foundReceipts.filter(receipt => receipt.id === found.pairId));
  }
  // Um lado só marcado e a procura automática já terminou: a busca do par fica na própria barra.
  const missing: ReconciliationPane | null = !credit || seeking || readOnly || (entries.length > 0) === (receipts.length > 0) ? null : entries.length ? "system" : "bank";
  const findUrl = !missing || !debouncedPairQuery || !pairQuery.trim() ? null : gestaoPath(`${EXTRATOS}?${missing === "bank"
    ? entriesQuery({ accountId, page: 1, month: "", direction: "credit", situation: "open", category: "", search: debouncedPairQuery })
    : candidatesQuery({ accountId, page: 1, search: debouncedPairQuery, reference: referenceFor(entries) })}`);
  const findResult = useRemoteJson<Partial<Pick<Listing, "entries">> & Partial<Pick<CandidateListing, "candidates">>>(findUrl, revision);
  const offered = pairQuery.trim() ? { entries: findResult.data?.entries ?? [], receipts: findResult.data?.candidates ?? [] }
    : { entries: pairOptions.entries, receipts: link?.optionIds.flatMap(id => pairOptions.receipts.filter(receipt => receipt.id === id)) ?? [] };
  // Total, números por situação e meses são da consulta inteira: valem os da primeira página.
  const listingInfo = listing.pages[0], candidatesInfo = candidates.pages[0];
  // Os números do lado do sistema ficam na tela enquanto a lista é refeita (cada marcação no banco muda a ordem dela).
  if (candidatesInfo && candidatesInfo.totals !== systemTotals?.totals) setSystemTotals({ totals: candidatesInfo.totals, overall: candidatesInfo.overall, months: candidatesInfo.months });
  const categoryList = useRemoteJson<{ categories: BankCategory[] }>(gestaoPath(`${EXTRATOS}?view=categories`), 0);
  const categories = useMemo(() => (categoryList.data?.categories ?? []).filter(item => item.direction === direction), [categoryList.data, direction]);

  const plan = useMemo(() => selectionPlan(direction, entries, receipts, refunds), [direction, entries, receipts, refunds]);
  // As devoluções possíveis dependem só do que está marcado no banco; busca quando a janela abre.
  const refundOptions = useRemoteJson<{ refunds: RefundCandidate[] }>(dialog?.kind === "refund" && entries.length
    ? gestaoPath(`${EXTRATOS}?${new URLSearchParams({ view: "refunds", accountId, entryIds: entries.map(entry => entry.id).join(",") })}`) : null, revision);
  const hasSelection = entries.length > 0 || receipts.length > 0;
  // O par que veio sozinho não trava ninguém: marcar outra linha do lado dele troca o par; do lado de quem marcou, procura de novo.
  const pulledEntries = link?.outcome === "paired" && fromSystem, pulledReceipts = link?.outcome === "paired" && !fromSystem;
  const heldEntries = pulledEntries ? NONE : entries, heldReceipts = pulledReceipts ? NONE : receipts;
  const rows = useMemo(() => onTop(pulledEntries ? entries : NONE, mergeRows(listing.pages, page => page.entries)), [listing.pages, pulledEntries, entries]);
  const candidateRows = useMemo(() => onTop(pulledReceipts ? receipts : NONE, mergeRows(candidates.pages, page => page.candidates)), [candidates.pages, pulledReceipts, receipts]);
  const pickEntry = (entry: BankEntry) => isPicked(entries, entry.id) ? entryPickState(direction, entry, entries, 0) : entryPickState(direction, entry, heldEntries, heldReceipts.length);
  const pickReceipt = (receipt: ReceiptCandidate) => isPicked(receipts, receipt.id) ? receiptPickState(receipt, 0, receipts) : receiptPickState(receipt, heldEntries.length, heldReceipts);
  const bankRule = credit ? sideRule("entry", heldEntries.length, heldReceipts.length) : null;
  const systemRule = sideRule("receipt", heldEntries.length, heldReceipts.length);
  const flowOf = (side: ReconciliationPane): RowFlow | undefined => !link ? undefined : seeking ? link.side === side ? "seeking" : undefined
    : link.outcome === "paired" && link.side !== side ? "pulled" : plan.kind === "exact" ? "linked" : undefined;
  const months = summary.data?.months ?? [];
  const statementEmpty = !!summary.data && summary.data.credits.total.count + summary.data.debits.total.count === 0;

  function clearSelection() { setEntries([]); setReceipts([]); setRefunds([]); setLink(null); setPairQuery(""); }
  function chooseAccount(id: string) {
    setAccountId(id); setMonth(""); setCategory(""); setSearch(""); setReceiptSearch("");
    const bank = accounts.find(account => account.id === id)?.kind === "bank";
    if (!bank) pickView("credit", "open");
    // Sem extrato, o que interessa é ver o que foi lançado na conta, e não só o que falta.
    setReceiptScope(bank ? "open" : "all"); setReceiptMonth(""); setSystemTotals(null);
    clearSelection(); setNotice(""); setError(""); setPane("bank");
  }
  function pickView(nextDirection: BankDirection, nextSituation: BankSituationFilter) {
    if (nextDirection !== direction) { clearSelection(); setSearch(""); setPane("bank"); }
    setDirection(nextDirection);
    setSituation(situationFiltersFor(nextDirection).includes(nextSituation) ? nextSituation : "open");
    if (nextDirection !== direction || !categoryFits(category, nextDirection, nextSituation)) setCategory("");
  }
  function showSystem() {
    if (!credit) pickView("credit", "open");
    setPane("system");
    window.requestAnimationFrame(() => { systemPane.current?.scrollIntoView({ block: "start" }); systemPane.current?.focus({ preventScroll: true }); });
  }
  function showPane(next: ReconciliationPane) {
    if (next === "system") return showSystem();
    setPane("bank");
    window.requestAnimationFrame(() => { bankPane.current?.scrollIntoView({ block: "start" }); bankPane.current?.focus({ preventScroll: true }); });
  }
  function openImport() {
    setImportOpen(true);
    window.requestAnimationFrame(() => importPanel.current?.scrollIntoView({ block: "center" }));
  }
  /**
   * Regras dos dois lados, iguais: enquanto o outro lado está vazio (ou veio sozinho), marcar ou desmarcar aqui procura
   * o par de novo, pela soma. Se este é o lado que veio sozinho, marcar outra linha troca o par, e desmarcar solta.
   */
  function toggleSide<T extends { id: string }>(side: ReconciliationPane, item: T, current: readonly T[], otherCount: number): { own: T[]; clearOther: boolean } {
    setPairQuery("");
    if (link?.outcome === "paired" && link.side !== side) {
      setLink({ ...link, outcome: "manual" });
      return { own: isPicked(current, item.id) ? [] : [item], clearOther: false };
    }
    const own = toggled(current, item);
    if (!otherCount || (link?.outcome === "paired" && link.side === side)) {
      setLink(own.length ? { side, outcome: null, optionIds: [] } : null);
      return { own, clearOther: true };
    }
    setLink(own.length && link ? { ...link, outcome: "manual" } : null);
    return { own, clearOther: false };
  }
  function toggleEntry(entry: BankEntry) {
    if (readOnly || !pickEntry(entry).allowed) return;
    if (credit) {
      // Marcou no banco: o próximo passo é achar o par entre as pendentes do sistema.
      if (!isPicked(entries, entry.id)) setReceiptScope("open");
      const { own, clearOther } = toggleSide("bank", entry, entries, receipts.length);
      setEntries(own); if (clearOther) setReceipts([]);
    } else setEntries(current => toggled(current, entry));
    setRefunds([]); setError(""); setNotice("");
  }
  function toggleReceipt(candidate: ReceiptCandidate) {
    if (readOnly || !pickReceipt(candidate).allowed) return;
    const { own, clearOther } = toggleSide("system", candidate, receipts, entries.length);
    setReceipts(own); if (clearOther) { setEntries([]); setRefunds([]); }
    setError(""); setNotice("");
  }
  /** Escolheu na barra. Com o mesmo valor, vale como par encontrado; com valor diferente, dá para completar com outras. */
  function choosePair(id: string) {
    const entry = offered.entries.find(item => item.id === id), receipt = offered.receipts.find(item => item.id === id);
    const chosen = missing === "bank" ? entry : receipt;
    if (!missing || !chosen) return;
    if (missing === "bank") setEntries([entry!]); else setReceipts([receipt!]);
    setLink({ side: missing === "bank" ? "system" : "bank", optionIds: [], outcome: chosen.amountCents === (plan.bank.cents || plan.system.cents) ? "paired" : "manual" });
    setPairQuery(""); setRefunds([]); setError("");
  }
  function markLoaded() {
    setEntries(current => {
      const next = [...current];
      for (const entry of rows) if (!isPicked(next, entry.id) && entryPickState(direction, entry, next, 0).allowed) next.push(entry);
      return next;
    });
  }

  function succeed(message: string, warning = "") {
    clearSelection(); setDialog(null); setDialogError(""); setError(warning); setNotice(message); setRevision(value => value + 1);
  }
  /** refresh: refaz as listas mesmo sem saber o que houve (o servidor pode ter gravado parte, ou outro acesso mexeu no mesmo item). */
  function fail(result: Posted, fallback: string, inDialog: boolean, refresh = false) {
    const code = result.data?.code ?? "";
    const stale = STALE_CODES.has(code);
    const message = code === "BANK_MATCH_AMOUNT_MISMATCH" ? AMOUNTS_CHANGED
      : `${result.data?.error ?? fallback}${stale ? " A lista foi atualizada: marque de novo." : ""}`;
    if (stale) { clearSelection(); setDialog(null); setDialogError(""); setError(message); setRevision(value => value + 1); return; }
    if (refresh) setRevision(value => value + 1);
    if (inDialog) setDialogError(message); else setError(message);
  }
  async function run(action: () => Promise<void>) {
    if (readOnly || busy) return;
    setBusy(true); setError(""); setNotice(""); setDialogError("");
    try { await action(); } finally { setBusy(false); }
  }
  const match = (allowDifference: boolean) => run(async () => {
    const result = await post(`${EXTRATOS}/conciliar`, { accountId, entryIds: entries.map(entry => entry.id), receiptIds: receipts.map(receipt => receipt.id),
      ...(refunds.length ? { refundIds: refunds.map(refund => refund.id) } : {}), allowDifference });
    if (!result.ok) return fail(result, "Não foi possível conciliar. Nada foi gravado.", allowDifference);
    const difference = Number(result.data?.differenceCents ?? 0);
    succeed(`Conciliado: ${plural(entries.length, "entrada do banco", "entradas do banco")} com ${plural(receipts.length, "entrada do sistema", "entradas do sistema")}.${refunds.length ? ` Devolução descontada: ${money(plan.refunds.cents)}.` : ""}${difference ? ` Diferença anotada: ${signedMoney(difference)}.` : ""}`);
  });
  const classify = (targets: readonly BankEntry[], draft: ClassifyDraft) => run(async () => {
    const result = await post(`${EXTRATOS}/classificar`, classifyBody(accountId, targets.map(entry => entry.id), draft));
    // Sem resposta clara, parte do lote pode ter sido gravada: a lista é refeita para mostrar o que vale de fato.
    if (!result.ok) return fail(result, "Não foi possível classificar. A lista foi atualizada com o que já estava gravado.", true, true);
    const label = categories.find(item => item.code === draft.categoryCode)?.label ?? "categoria escolhida";
    const outcome = { done: Number(result.data?.done ?? 0), total: Number(result.data?.total ?? 0),
      failed: Array.isArray(result.data?.failed) ? result.data.failed as { error: string }[] : [], interrupted: result.data?.interrupted === true };
    succeed(classifyNotice(outcome, label, isPendingCategory(draft.categoryCode)), classifyInterruption(outcome) ?? "");
  });
  const unclassify = (entry: BankEntry) => run(async () => {
    const result = await post(`${EXTRATOS}/classificar`, { accountId, entryIds: [entry.id], categoryCode: null });
    if (!result.ok) return fail(result, "Não foi possível tirar a classificação.", false, true);
    succeed(`Classificação retirada. O movimento está em ${situationFilterLabel(direction, "open")}.`);
  });
  const undo = (entry: BankEntry) => run(async () => {
    const result = await post(`${EXTRATOS}/${entry.id}/match`, { accountId, action: "unmatch" });
    // Dois "Desfazer" do mesmo grupo ao mesmo tempo: um deles falha sem código conhecido. A lista refeita mostra se já foi desfeito.
    if (!result.ok) return fail(result, "Não foi possível desfazer a conciliação. A lista foi atualizada: se o grupo continua conciliado, tente de novo.", true, true);
    succeed("Conciliação desfeita. Os movimentos voltaram para Pendentes.");
  });
  const closeDialog = () => { if (!busy) { setDialog(null); setDialogError(""); } };

  if (!accountId) {
    return <div className={styles.board}>{heading}<div className={styles.empty}>Cadastre uma conta bancária em <Link href={gestaoPath("/financeiro/contas")}>Contas</Link> para importar o extrato e conciliar.</div></div>;
  }

  const searching = debouncedSearch.trim().length > 0;
  const lineOf = (value: BankSituationFilter) => {
    const side = credit ? summary.data?.credits : summary.data?.debits;
    if (!side) return null;
    return value === "all" ? side.total : value === "matched" ? credit ? summary.data!.credits.matched : null : side[value];
  };
  // Buscando, os números são os da busca: mostram em que situação está o que foi procurado.
  const bankTabs = situationFiltersFor(direction).map((value): StatusTab<BankSituationFilter> => ({ value, label: situationFilterLabel(direction, value), tone: SITUATION_TONES[value],
    count: searching ? listingInfo?.counts?.[value] ?? null : lineOf(value)?.count ?? null, cents: searching ? null : lineOf(value)?.cents ?? null }));
  const bankBar = summary.data ? credit ? creditProgress(summary.data.credits) : debitProgress(summary.data.debits) : null;
  const systemTabs = RECEIPT_SCOPES.map((value): StatusTab<ReceiptScope> => ({ value, label: RECEIPT_SCOPE_LABELS[value], tone: SITUATION_TONES[value],
    count: candidates.failed ? null : systemTotals?.totals[value].count ?? null, cents: candidates.failed ? null : systemTotals?.totals[value].cents ?? null }));
  const systemBar = systemTotals && !candidates.failed ? receiptProgress(systemTotals.overall) : null;
  const systemMonths = systemTotals?.months ?? [];
  const elsewhere = searching && situation !== "all" ? listingInfo?.counts?.all ?? 0 : 0;
  const receiptText = debouncedReceiptSearch.trim();
  const systemElsewhere = receiptText && receiptScope !== "all" ? systemTotals?.totals.all.count ?? 0 : 0;
  const when = month ? `em ${monthName(month)}, nesta conta` : "nesta conta";
  const bankEmpty = statementEmpty && !month
    ? <>Esta conta ainda não tem extrato. {readOnly ? null : <button type="button" className={styles.linkButton} onClick={openImport}>Importar extrato</button>}</>
    : searching ? <>Nada em “{situationFilterLabel(direction, situation)}” para “{debouncedSearch.trim()}”{month ? ` em ${monthName(month)}` : ""}{category ? ", nesta categoria" : ""}. {elsewhere
        ? <button type="button" className={styles.linkButton} onClick={() => { pickView(direction, "all"); setCategory(""); }}>Ver {plural(elsewhere, "resultado", "resultados")} em Todas</button>
        : month ? <button type="button" className={styles.linkButton} onClick={() => { setMonth(""); }}>Procurar em todos os meses</button> : "Confira o nome ou o valor."}</>
      : situation === "open" ? <>{category ? "Nada pendente nesta categoria" : "Nada pendente"} {when}. {category ? "Escolha Todas as categorias para ver o resto." : credit ? "O que entrou no banco já está ligado ao sistema ou não precisa." : "Toda saída já foi classificada."}</>
        : <>Nenhum movimento neste filtro.</>;
  const systemEmpty = receiptText
    ? <>Nada em “{RECEIPT_SCOPE_LABELS[receiptScope]}” para “{receiptText}”{receiptMonth ? ` em ${monthName(receiptMonth)}` : ""}. {systemElsewhere
        ? <button type="button" className={styles.linkButton} onClick={() => { setReceiptScope("all"); }}>Ver {plural(systemElsewhere, "resultado", "resultados")} em Todas</button>
        : receiptMonth ? <button type="button" className={styles.linkButton} onClick={() => { setReceiptMonth(""); }}>Procurar em todos os meses</button> : "Confira o nome, a reserva ou o valor."}</>
    : receiptScope === "open" ? <>Nenhuma entrada do sistema pendente{receiptMonth ? ` em ${monthName(receiptMonth)}` : " nesta conta"}. Se o dinheiro entrou e não foi lançado, registre em <Link href={gestaoPath("/financeiro/transacoes")}>Transações</Link>.</>
      : <>Nenhuma entrada do sistema neste filtro.</>;
  const pickableLoaded = !readOnly && !credit && rows.some(entry => !isPicked(entries, entry.id) && entry.situation !== "matched");

  return <div className={styles.board}>
    {heading ? <div className={styles.hero}><div>{heading}</div>
      <Overview bank={summary.data?.credits.open ?? null} system={systemTotals?.overall.open ?? null} statement={statement} percent={summary.data ? creditProgress(summary.data.credits).percentByCount : null}/></div> : null}
    <div className={styles.setup}>
    <div className={styles.toolbar}>
      <label>Conta<select value={accountId} disabled={busy} onChange={event => chooseAccount(event.target.value)}>
        {([["Com extrato do banco", true], ["Sem extrato", false]] as const).map(([label, bank]) => { const group = accounts.filter(account => (account.kind === "bank") === bank);
          return group.length ? <optgroup key={label} label={label}>{group.map(account => <option key={account.id} value={account.id}>{account.name}{account.bankName ? ` · ${account.bankName}` : ""}{account.active ? "" : " (inativa)"}</option>)}</optgroup> : null; })}
      </select></label>
      <span className={styles.toolbarLinks}>
        {readOnly ? <span className={styles.readOnly}>Somente leitura</span> : null}
        <Link href={gestaoPath("/financeiro/contas")}>Gerenciar contas</Link>
      </span>
    </div>

    {statement ? <div ref={importPanel}>
      <BankStatementImport key={accountId} accountId={accountId} accountActive={activeAccount?.active === true} readOnly={readOnly} revision={revision}
        open={importOpen} onOpenChange={setImportOpen}
        onImported={message => { setImportOpen(false); setError(""); setNotice(message); setRevision(value => value + 1); }}/>
    </div> : <p className={styles.accountNote} role="status">{activeAccount?.kind === "card"
      ? "Esta conta não tem extrato do banco. As entradas no cartão ficam pendentes até haver os dados da maquininha."
      : "Esta conta não tem extrato do banco. O que foi lançado nela já conta como conferido."}</p>}
    </div>

    {statement ? <>
      <div className={styles.directionTabs} role="group" aria-label="Sentido do movimento">
        {BANK_DIRECTIONS.map(value => { const open = value === "credit" ? summary.data?.credits.open : summary.data?.debits.open;
          return <button key={value} type="button" data-direction={value} aria-pressed={direction === value} onClick={() => pickView(value, "open")}>
            <FlowArrow flow={value === "credit" ? "in" : "out"}/>
            <span><b>{BANK_DIRECTION_LABELS[value]}</b><small>{open ? <><i>{plural(open.count, "pendente", "pendentes")}</i><i>{money(Math.abs(open.cents))}</i></> : "\u00a0"}</small></span></button>; })}
      </div>
      <p className={styles.helper}>{credit ? "Marque uma entrada de qualquer lado: a do outro lado, com o mesmo valor, vem sozinha. Confira e toque em Conciliar."
        : "Por enquanto as saídas estão só no extrato do banco: marque e dê uma categoria."}</p>
    </> : null}

    {statement ? <div className={styles.paneSwitch} role="group" aria-label="Lado em exibição">
      <button type="button" aria-pressed={pane === "bank"} onClick={() => setPane("bank")}>No banco{entries.length ? <i>{entries.length}</i> : null}</button>
      <button type="button" aria-pressed={pane === "system"} onClick={() => setPane("system")}>No sistema{receipts.length ? <i>{receipts.length}</i> : null}</button>
    </div> : null}

    <div className={styles.workbench} data-columns={statement ? 2 : 1} data-pane={pane}>
      {statement ? <section ref={bankPane} tabIndex={-1} className={styles.pane} data-side="bank" aria-labelledby="bank-pane-title" aria-busy={listing.loading}>
        <header className={styles.paneHeader}>
          <span className={styles.paneIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9.5 12 4l8 5.5M5 20h14M6.5 10v7M10.5 10v7M13.5 10v7M17.5 10v7"/></svg></span>
          <div><h2 id="bank-pane-title">No banco</h2>
            <p>{credit ? "O que entrou, segundo o extrato" : "O que saiu, segundo o extrato"}{month ? ` em ${monthName(month)}` : ""}</p></div>
          {bankBar ? <strong className={styles.paneShare}>{progressHeadline(bankBar, credit ? { one: "entrada", many: "entradas" } : { one: "saída", many: "saídas" })}</strong> : null}
          {bankBar ? <Meter bar={bankBar} label={credit ? "Entradas do banco resolvidas" : "Saídas do banco classificadas"}/> : null}
        </header>
        <div className={styles.paneFilters}>
          {summary.failed ? <p className={styles.inlineError} role="alert">Não foi possível calcular os totais do banco. <button type="button" onClick={() => setRevision(value => value + 1)}>Tentar de novo</button></p> : null}
          <StatusTabs label="Situação no banco" tabs={bankTabs} active={situation} loading={summary.loading || (searching && listing.loading)} onPick={value => pickView(direction, value)}/>
          <label className={styles.search}><span className={styles.srOnly}>Buscar no banco por nome ou valor</span>
            <input type="search" value={search} maxLength={80} placeholder="Buscar nome ou valor"
              onChange={event => { setSearch(event.target.value); }}/></label>
          <div className={styles.filterRow}>
            <label><span className={styles.srOnly}>Mês do extrato</span><select value={month} onChange={event => { setMonth(event.target.value); }}>
              <option value="">Todos os meses</option>
              {month && !months.includes(month) ? <option value={month}>{monthName(month)}</option> : null}
              {months.map(value => <option key={value} value={value}>{monthName(value)}</option>)}
            </select></label>
            {categoryFilterApplies(direction, situation) && categories.length ? <label><span className={styles.srOnly}>Categoria</span>
              <select value={category} onChange={event => { setCategory(event.target.value); }}>
                <option value="">Todas as categorias</option>
                {categories.filter(item => categoryFits(item.code, direction, situation)).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select></label> : null}
          </div>
          {listingInfo && (searching || category || pickableLoaded) ? <p className={styles.resultLine}><span role="status">{plural(listingInfo.count, credit ? "entrada encontrada" : "saída encontrada", credit ? "entradas encontradas" : "saídas encontradas")}</span>
            {pickableLoaded ? <button type="button" className={styles.linkButton} disabled={busy} onClick={markLoaded}>{listing.hasMore ? `Marcar as ${rows.length} já carregadas` : "Marcar todas"}</button> : null}</p> : null}
        </div>
        {bankRule ? <p className={styles.rule} id="bank-rule" role="status">{bankRule}</p> : null}
        <ScrollList key={listingUrl} label={credit ? "Entradas do banco" : "Saídas do banco"} shown={rows.length} count={listingInfo?.count ?? 0}
          noun={credit ? { one: "entrada do banco", many: "entradas do banco" } : { one: "saída do banco", many: "saídas do banco" }}
          hasMore={listing.hasMore} loadingMore={listing.loadingMore} moreFailed={listing.moreFailed} onMore={listing.loadMore} topKey={pulledEntries ? entries[0]?.id : null}>
          <ListStatus loading={listing.loading} failed={listing.failed} empty={!rows.length} loadingText="Carregando o extrato…"
            emptyContent={bankEmpty} onRetry={() => setRevision(value => value + 1)}/>
          {rows.length && !listing.failed ? <ul className={styles.rows} data-refreshing={listing.loading}>
            {rows.map(entry => <BankEntryRow key={entry.id} entry={entry} pick={pickEntry(entry)} flow={flowOf("bank")}
              selectable={!readOnly} readOnly={readOnly} busy={busy} describedBy={bankRule ? "bank-rule" : undefined}
              onToggle={() => toggleEntry(entry)} onUndo={() => { setDialogError(""); setDialog({ kind: "undo", entry }); }}
              onReclassify={() => { setDialogError(""); setDialog({ kind: "classify", entries: [entry] }); }} onUnclassify={() => unclassify(entry)}/>)}
          </ul> : null}
        </ScrollList>
      </section> : null}

      {credit ? <section ref={systemPane} tabIndex={-1} className={styles.pane} data-side="system" aria-labelledby="system-pane-title" aria-busy={candidates.loading}>
        <header className={styles.paneHeader}>
          <span className={styles.paneIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12.5h5"/></svg></span>
          <div><h2 id="system-pane-title">No sistema</h2>
            <p>Transações de entrada registradas{receiptMonth ? ` em ${monthName(receiptMonth)}` : ""} · <Link className={styles.paneLink} href={gestaoPath("/financeiro/transacoes")}>abrir Transações</Link></p></div>
          {systemBar ? <strong className={styles.paneShare}>{progressHeadline(systemBar, { one: "entrada", many: "entradas" }).replace("no extrato", "registrada")}</strong> : null}
          {systemBar ? <Meter bar={systemBar} label="Entradas do sistema conciliadas"/> : null}
        </header>
        <div className={styles.paneFilters}>
          <StatusTabs label="Situação no sistema" tabs={systemTabs} active={receiptScope} loading={candidates.loading} onPick={value => { setReceiptScope(value); }}/>
          <label className={styles.search}><span className={styles.srOnly}>Buscar no sistema por hóspede, reserva, código ou valor</span>
            <input type="search" value={receiptSearch} maxLength={80} placeholder="Buscar hóspede, reserva ou valor"
              onChange={event => { setReceiptSearch(event.target.value); }}/></label>
          <div className={styles.filterRow}>
            <label><span className={styles.srOnly}>Mês do lançamento</span><select value={receiptMonth} onChange={event => { setReceiptMonth(event.target.value); }}>
              <option value="">Todos os meses</option>
              {receiptMonth && !systemMonths.includes(receiptMonth) ? <option value={receiptMonth}>{monthName(receiptMonth)}</option> : null}
              {systemMonths.map(value => <option key={value} value={value}>{monthName(value)}</option>)}
            </select></label>
          </div>
          {reference || (statement && systemTotals?.totals.cash.count) ? <p className={styles.resultLine}>{reference ? <span>Da mais parecida com {money(reference.amountCents)} para a menos parecida.</span>
            : <span>Em Conciliadas {systemTotals!.totals.cash.count === 1 ? "está" : "estão"} também {plural(systemTotals!.totals.cash.count, "recebida", "recebidas")} em dinheiro ({money(systemTotals!.totals.cash.cents)}), sem passar pelo banco.</span>}</p> : null}
        </div>
        {systemRule ? <p className={styles.rule} id="system-rule" role="status">{systemRule}</p> : null}
        <ScrollList key={candidatesUrl} label="Entradas do sistema" shown={candidateRows.length} count={candidatesInfo?.count ?? 0}
          noun={{ one: "entrada do sistema", many: "entradas do sistema" }}
          hasMore={candidates.hasMore} loadingMore={candidates.loadingMore} moreFailed={candidates.moreFailed} onMore={candidates.loadMore} topKey={pulledReceipts ? receipts[0]?.id : null}>
          <ListStatus loading={candidates.loading} failed={candidates.failed} empty={!candidateRows.length} loadingText="Carregando as entradas do sistema…"
            emptyContent={systemEmpty}
            onRetry={() => setRevision(value => value + 1)}/>
          {candidateRows.length && !candidates.failed ? <ul className={styles.rows} data-refreshing={candidates.loading}>
            {candidateRows.map(candidate => <ReceiptRow key={candidate.id} candidate={candidate} pick={pickReceipt(candidate)} flow={flowOf("system")}
              readOnly={readOnly || !statement} busy={busy} describedBy={systemRule ? "system-rule" : undefined} onToggle={() => toggleReceipt(candidate)}/>)}
          </ul> : null}
        </ScrollList>
      </section> : <section className={styles.pane} data-side="system" aria-labelledby="system-pane-title">
        {/* O lançamento de saídas ainda não existe: o lado do sistema fica reservado, sem números nem botões que não fazem nada. */}
        <header className={styles.paneHeader}>
          <span className={styles.paneIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12.5h5"/></svg></span>
          <div><h2 id="system-pane-title">No sistema</h2>
            <p>Transações de saída registradas · <Link className={styles.paneLink} href={gestaoPath(`/financeiro/transacoes?flow=out`)}>abrir Transações</Link></p></div>
        </header>
        <div className={styles.paneReserved}><p className={styles.empty}><b>Nenhuma saída lançada no sistema.</b> O lançamento de saídas ainda não está disponível. Quando estiver, elas aparecem aqui para conciliar com o que saiu do banco.</p></div>
      </section>}
      {credit && plan.canMatch ? <PairCable key={`${entries[0].id}-${receipts[0].id}`} state={plan.kind === "exact" ? "linked" : "warn"}/> : null}
    </div>

    {notice || error || (hasSelection && !readOnly) ? <div className={styles.dock}>
      {error ? <p className={styles.error} role="alert"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Fechar aviso">Fechar</button></p> : null}
      {notice ? <p className={styles.success} role="status"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Fechar aviso">Fechar</button></p> : null}
      {hasSelection && !readOnly ? <SelectionBar direction={direction} plan={plan} entries={entries} receipts={receipts} refunds={refunds} busy={busy} pane={pane} onShowPane={showPane}
        link={link} onChoose={choosePair} finder={missing ? { side: missing, query: pairQuery, onQuery: setPairQuery, failed: findResult.failed, loading: pairQuery.trim() !== debouncedPairQuery || findResult.loading,
          options: (missing === "bank" ? offered.entries.map(entryOption) : offered.receipts.map(receiptOption)).slice(0, 4) } : null}
        onMatch={() => { if (plan.needsConfirmation) { setDialogError(""); setDialog({ kind: "difference" }); } else void match(false); }}
        onDeduct={() => { setDialogError(""); setDialog({ kind: "refund" }); }}
        onDropRefund={refund => setRefunds(current => current.filter(item => item.id !== refund.id))}
        onClassify={() => { setDialogError(""); setDialog({ kind: "classify", entries }); }} onClear={clearSelection}
        onDropEntry={toggleEntry}
        onDropReceipt={toggleReceipt}/> : null}
    </div> : null}

    {dialog?.kind === "classify" ? <ClassifyDialog direction={direction} entries={dialog.entries} categories={categories} categoriesFailed={categoryList.failed}
      categoriesLoading={categoryList.loading}
      busy={busy} error={dialogError} onSubmit={draft => void classify(dialog.entries, draft)} onClose={closeDialog}/> : null}
    {dialog?.kind === "refund" ? <RefundDialog candidates={refundOptions.data?.refunds ?? []} loading={refundOptions.loading} failed={refundOptions.failed}
      picked={refunds} onToggle={refund => setRefunds(current => toggled(current, refund))} onRetry={() => setRevision(value => value + 1)} onClose={closeDialog}/> : null}
    {dialog?.kind === "difference" && plan.difference ? <ConfirmDialog title="Conciliar com diferença" confirmLabel={plan.matchLabel ?? "Conciliar"}
      busy={busy} error={dialogError} onConfirm={() => void match(true)} onClose={closeDialog}>
      <dl className={styles.dialogSums}>
        <div><dt>Banco ({plan.bank.count})</dt><dd>{money(plan.bank.cents)}</dd></div>
        {plan.refunds.count ? <div><dt>Devolvido ({plan.refunds.count})</dt><dd>{signedMoney(-plan.refunds.cents)}</dd></div> : null}
        <div><dt>Sistema ({plan.system.count})</dt><dd>{money(plan.system.cents)}</dd></div>
        <div data-total="true"><dt>Diferença</dt><dd>{signedMoney(plan.difference.differenceCents)}</dd></div>
      </dl>
      <p className={styles.dialogText}>{differenceExplanation(plan.difference)}</p>
      <p className={styles.helper}>Confirme só se a diferença tem explicação. Dá para desfazer depois, na linha conciliada.</p>
    </ConfirmDialog> : null}
    {dialog?.kind === "undo" ? <ConfirmDialog title="Desfazer conciliação" confirmLabel="Desfazer" busy={busy} error={dialogError}
      onConfirm={() => void undo(dialog.entry)} onClose={closeDialog}>
      <p className={styles.dialogText}>{dialog.entry.groupSize > 1
        ? `Esta entrada do banco foi conciliada junto com ${dialog.entry.groupSize === 2 ? "outra entrada do banco" : `outras ${dialog.entry.groupSize - 1} entradas do banco`}. Desfazer solta o grupo inteiro: as ${dialog.entry.groupSize} entradas do banco e ${linkedText(dialog.entry.receipts.length)} voltam para Pendentes.`
        : `A entrada do banco de ${money(dialog.entry.amountCents)} e ${linkedText(dialog.entry.receipts.length)} voltam para Pendentes.`}{dialog.entry.refunds.length ? " A devolução descontada fica livre e continua classificada." : ""}</p>
      <p className={styles.helper}>Nenhum lançamento é apagado: só a ligação entre banco e sistema é desfeita.</p>
    </ConfirmDialog> : null}
  </div>;
}
