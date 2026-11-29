import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import type { DfeDocumentSummary, DfeSource } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { getDfeSourceStatuses, listDfeDocuments } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { filterPurchaseCoupons, purchaseCouponTotals } from "@/gestao/lib/integrations/fiscal/purchase-coupons";
import { listPurchaseCoupons, type PurchaseCouponRead } from "@/gestao/lib/integrations/fiscal/purchase-coupons.server";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import {
  listHistoricalArchive, listReceivedServiceNotes, type ArchiveModel, type ArchiveRole, type ReceivedServiceNoteList,
} from "../fiscal-data.server";
import { dateTime, elapsed, monthKey, pageParam, paginate } from "../fiscal-format";
import { latestCollection } from "../situacao/health-view";
import type { CouponListData, DfeListData } from "./received-lists";
import { ReceivedNotesView, type ReceivedListData, type TypeSummary } from "./received-page-view";
import {
  dfeFilterCounts, dfeFilterQuery, dfeMatchesFilter, dfeTotals, parseReceivedFilter, parseReceivedPeriod, parseReceivedTab,
  type ReceivedFilter, type ReceivedTab,
} from "./received-view";
import { RefreshNow } from "./refresh-now";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Notas recebidas · Vila Corada" };

type Param = string | string[] | undefined;
type Search = { aba?: Param; mes?: Param; q?: Param; pagina?: Param; situacao?: Param; modelo?: Param; papel?: Param; meses?: Param };
const PAGE_SIZE = 50;
const MONTH_BATCH = 200;
const MONTH_MAX_BATCHES = 10;

const one = (value: Param): string | undefined => (Array.isArray(value) ? value[0] : value);

type MonthScan = { documents: DfeDocumentSummary[]; total: number; truncated: boolean };

/** Todas as notas de um mês (até 2.000), para somar o mês e filtrar a lista sem voltar ao banco a cada chip. */
async function loadDfeMonth(source: DfeSource, month: string, search?: string): Promise<MonthScan | null> {
  const documents: DfeDocumentSummary[] = [];
  let total = 0;
  for (let page = 1; page <= MONTH_MAX_BATCHES; page += 1) {
    const result = await listDfeDocuments({ source, month, search }, { page, pageSize: MONTH_BATCH });
    if (!result.available) return null;
    documents.push(...result.documents);
    total = result.total;
    if (documents.length >= total || result.documents.length === 0) break;
  }
  return { documents, total, truncated: documents.length < total };
}

function dfeSummary(scan: MonthScan | null): TypeSummary {
  if (!scan) return null;
  const totals = dfeTotals(scan.documents);
  return { count: totals.count, amountCents: totals.amountCents, cancelled: totals.cancelled, summaries: totals.summaries, partial: scan.truncated };
}

function serviceSummary(result: ReceivedServiceNoteList): TypeSummary {
  return result.state === "ready" && result.totals ? { ...result.totals, partial: result.truncated } : null;
}

function couponSummary(read: PurchaseCouponRead): TypeSummary {
  return read.state === "ready" ? { ...purchaseCouponTotals(read.coupons), partial: !read.complete || read.truncated } : null;
}

/** Lista de compras ou fretes de um mês: os chips e as páginas são feitos em memória, sobre o mês já lido. */
function dfeMonthList(tab: DfeSource, scan: MonthScan | null, filter: ReceivedFilter, page: number): DfeListData {
  if (!scan) return { tab, available: false, documents: [], total: 0, page: 1, pageCount: 1, amountCents: null, truncatedAt: null, filterCounts: null };
  const selected = scan.documents.filter(document => dfeMatchesFilter(document, filter));
  const window = paginate(selected, page, PAGE_SIZE);
  return {
    tab, available: true, documents: window.items, total: window.total, page: window.page, pageCount: window.pageCount,
    amountCents: dfeTotals(selected).amountCents, truncatedAt: scan.truncated ? scan.documents.length : null, filterCounts: dfeFilterCounts(scan.documents),
  };
}

/** Lista de compras ou fretes de todos os meses: o banco filtra e pagina. Página além do fim volta para a última. */
async function dfeAllList(tab: DfeSource, search: string, filter: ReceivedFilter, page: number): Promise<DfeListData> {
  const read = (target: number) => listDfeDocuments({ source: tab, search: search || undefined, ...dfeFilterQuery(filter) }, { page: target, pageSize: PAGE_SIZE });
  let listing = await read(page);
  const pageCount = Math.max(1, Math.ceil(listing.total / PAGE_SIZE));
  if (listing.available && page > pageCount) listing = await read(pageCount);
  return {
    tab, available: listing.available, documents: listing.documents, total: listing.total, page: Math.min(page, pageCount), pageCount,
    amountCents: null, truncatedAt: null, filterCounts: null,
  };
}

function couponList(read: PurchaseCouponRead, search: string, page: number): CouponListData {
  if (read.state === "unavailable") return read;
  const selected = filterPurchaseCoupons(read.coupons, search);
  const window = paginate(selected, page, PAGE_SIZE);
  return {
    state: "ready", coupons: window.items, total: window.total, page: window.page, pageCount: window.pageCount,
    amountCents: purchaseCouponTotals(selected).amountCents, complete: read.complete, truncated: read.truncated,
  };
}

/**
 * Notas recebidas: busca os números e a lista e entrega para o desenho (received-page-view.tsx).
 * O resumo do topo é sempre de um mês (o escolhido ou o atual); os contadores das abas acompanham o período da
 * lista. As leituras do resumo são reaproveitadas pela lista sempre que o pedido é o mesmo.
 */
export default async function ReceivedNotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  triggerFiscalCollection();
  const now = new Date();
  const tab = parseReceivedTab(one(params.aba));
  const period = parseReceivedPeriod(tab, one(params.mes), now);
  const search = (one(params.q) ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const filter: ReceivedFilter = tab === "nfe" || tab === "cte" ? parseReceivedFilter(one(params.situacao)) : "todas";
  const page = pageParam(one(params.pagina));
  const listMonth = period.mode === "month" ? period.month : null;
  const summaryMonth = tab !== "arquivo" && listMonth ? listMonth : monthKey(now);
  /** true nas abas do dia a dia quando a lista mostra todos os meses: aí os contadores contam tudo o que está guardado. */
  const everything = tab !== "arquivo" && period.mode === "all";

  // Resumo do mês, por tipo.
  const nfeMonth = loadDfeMonth("nfe", summaryMonth);
  const cteMonth = loadDfeMonth("cte", summaryMonth);
  const serviceMonth = listReceivedServiceNotes({ month: summaryMonth });
  const couponMonth = listPurchaseCoupons({ month: summaryMonth });

  // Em todos os meses, os contadores das abas contam tudo o que está guardado (no mês, eles saem do próprio resumo).
  const stored = (source: DfeSource) => listDfeDocuments({ source }, { pageSize: 1 }).then(result => (result.available ? result.total : null));
  const everywhere = everything ? { nfe: stored("nfe"), cte: stored("cte"), service: listReceivedServiceNotes({}), coupons: listPurchaseCoupons() } : null;
  const archiveTotal = tab === "arquivo" ? null
    : listHistoricalArchive({ model: "all", role: "all", period: null }).then(result => (result.state === "ready" ? result.total : null));

  // Lista da aba escolhida.
  const listing: Promise<ReceivedListData> = (async () => {
    if (tab === "nfe" || tab === "cte") {
      if (!listMonth) return dfeAllList(tab, search, filter, page);
      const scan = search ? loadDfeMonth(tab, listMonth, search) : tab === "nfe" ? nfeMonth : cteMonth;
      return dfeMonthList(tab, await scan, filter, page);
    }
    if (tab === "nfse") {
      const same = !search && page === 1 ? (everywhere ? everywhere.service : serviceMonth) : null;
      return { tab, result: await (same ?? listReceivedServiceNotes({ month: listMonth, search, page })) };
    }
    if (tab === "nfce") return { tab, data: couponList(await (everywhere ? everywhere.coupons : couponMonth), search, page) };
    const requestedModel = one(params.modelo);
    const requestedRole = one(params.papel);
    const model: ArchiveModel = requestedModel === "NFE" || requestedModel === "CTE" ? requestedModel : "all";
    const role: ArchiveRole = requestedRole === "issuer" || requestedRole === "recipient" || requestedRole === "other" ? requestedRole : "all";
    return { tab, model, role, monthsOpen: one(params.meses) === "abertos", result: await listHistoricalArchive({ model, role, period: listMonth, search, page }) };
  })();

  const [nfe, cte, service, coupons, list, nfeStored, cteStored, serviceStored, couponsStored, archived, statuses, canWrite] = await Promise.all([
    nfeMonth, cteMonth, serviceMonth, couponMonth, listing,
    everywhere?.nfe, everywhere?.cte, everywhere?.service, everywhere?.coupons, archiveTotal,
    getDfeSourceStatuses(now).catch(() => []),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))).catch(() => false),
  ]);

  const serviceCount = (result: ReceivedServiceNoteList) => (result.state === "ready" ? result.total : null);
  const couponCount = (read: PurchaseCouponRead) => (read.state === "ready" ? read.coupons.length : null);
  const counts: Record<ReceivedTab, number | null> = everything ? {
    nfe: nfeStored ?? null, cte: cteStored ?? null, nfse: serviceStored ? serviceCount(serviceStored) : null,
    nfce: couponsStored ? couponCount(couponsStored) : null, arquivo: archived ?? null,
  } : {
    nfe: nfe?.total ?? null, cte: cte?.total ?? null, nfse: serviceCount(service), nfce: couponCount(coupons),
    arquivo: list.tab === "arquivo" ? (list.result.state === "ready" ? list.result.total : null) : archived ?? null,
  };

  const latest = latestCollection(statuses);
  return <ReceivedNotesView
    tab={tab} period={period} search={search} filter={filter} now={now}
    summary={{ month: summaryMonth, nfe: dfeSummary(nfe), cte: dfeSummary(cte), nfse: serviceSummary(service), nfce: couponSummary(coupons) }}
    counts={counts}
    sync={{ latest: latest ? `${dateTime(latest)} (${elapsed(latest, now)})` : null, action: canWrite ? <RefreshNow /> : null }}
    list={list}
  />;
}
