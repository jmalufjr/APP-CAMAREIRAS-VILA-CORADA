import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import type { DfeSource } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { getDfeSourceStatuses, listDfeDocuments } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { filterPurchaseCoupons, purchaseCouponTotals } from "@/gestao/lib/integrations/fiscal/purchase-coupons";
import { listPurchaseCoupons, type PurchaseCouponRead } from "@/gestao/lib/integrations/fiscal/purchase-coupons.server";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import {
  couponSummary, dfeSummary, issuedConsumptionSummary, listHistoricalArchive, listIssuedConsumptionNotes, listReceivedServiceNotes, loadDfeMonth, serviceSummary,
  type ArchiveModel, type ArchiveRole, type DfeMonthScan, type IssuedConsumptionRead, type ReceivedServiceNoteList,
} from "../fiscal-data.server";
import { dateTime, elapsed, monthKey, pageParam, paginate } from "../fiscal-format";
import { latestCollection } from "../situacao/health-view";
import type { CouponListData, DfeListData } from "./received-lists";
import { ReceivedNotesView, type ReceivedListData } from "./received-page-view";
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

const one = (value: Param): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Lista de compras ou fretes de um mês: os chips e as páginas são feitos em memória, sobre o mês já lido. */
function dfeMonthList(tab: DfeSource, scan: DfeMonthScan | null, filter: ReceivedFilter, page: number): DfeListData {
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
  // Notas de consumo que a própria pousada emitiu: entram na aba de cupons e numa linha do cartão de cupons.
  const issuedMonth = listIssuedConsumptionNotes({ month: summaryMonth });

  // Em todos os meses, os contadores das abas contam tudo o que está guardado (no mês, eles saem do próprio resumo).
  const stored = (source: DfeSource) => listDfeDocuments({ source }, { pageSize: 1 }).then(result => (result.available ? result.total : null));
  const everywhere = everything ? {
    nfe: stored("nfe"), cte: stored("cte"), service: listReceivedServiceNotes({}), coupons: listPurchaseCoupons(),
    // Fora da aba de cupons, basta contar.
    issued: listIssuedConsumptionNotes({ month: null, pageSize: tab === "nfce" ? undefined : 1 }),
  } : null;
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
    if (tab === "nfce") {
      const [coupons, issued] = await Promise.all([everywhere ? everywhere.coupons : couponMonth, everywhere ? everywhere.issued : issuedMonth]);
      return { tab, data: couponList(coupons, search, page), issued };
    }
    const requestedModel = one(params.modelo);
    const requestedRole = one(params.papel);
    const model: ArchiveModel = requestedModel === "NFE" || requestedModel === "CTE" ? requestedModel : "all";
    const role: ArchiveRole = requestedRole === "issuer" || requestedRole === "recipient" || requestedRole === "other" ? requestedRole : "all";
    return { tab, model, role, monthsOpen: one(params.meses) === "abertos", result: await listHistoricalArchive({ model, role, period: listMonth, search, page }) };
  })();

  const [nfe, cte, service, coupons, issued, list, nfeStored, cteStored, serviceStored, couponsStored, issuedStored, archived, statuses, canWrite] = await Promise.all([
    nfeMonth, cteMonth, serviceMonth, couponMonth, issuedMonth, listing,
    everywhere?.nfe, everywhere?.cte, everywhere?.service, everywhere?.coupons, everywhere?.issued, archiveTotal,
    getDfeSourceStatuses(now).catch(() => []),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))).catch(() => false),
  ]);

  const serviceCount = (result: ReceivedServiceNoteList) => (result.state === "ready" ? result.total : null);
  // A aba de cupons conta os dois blocos: cupons de compra e notas de consumo emitidas. Sem uma das leituras, sem número.
  const couponCount = (read: PurchaseCouponRead, emitted: IssuedConsumptionRead) =>
    (read.state === "ready" && emitted.state === "ready" ? read.coupons.length + emitted.total : null);
  const counts: Record<ReceivedTab, number | null> = everything ? {
    nfe: nfeStored ?? null, cte: cteStored ?? null, nfse: serviceStored ? serviceCount(serviceStored) : null,
    nfce: couponsStored && issuedStored ? couponCount(couponsStored, issuedStored) : null, arquivo: archived ?? null,
  } : {
    nfe: nfe?.total ?? null, cte: cte?.total ?? null, nfse: serviceCount(service), nfce: couponCount(coupons, issued),
    arquivo: list.tab === "arquivo" ? (list.result.state === "ready" ? list.result.total : null) : archived ?? null,
  };

  const latest = latestCollection(statuses);
  return <ReceivedNotesView
    tab={tab} period={period} search={search} filter={filter} now={now}
    summary={{ month: summaryMonth, nfe: dfeSummary(nfe), cte: dfeSummary(cte), nfse: serviceSummary(service), nfce: couponSummary(coupons), nfceIssued: issuedConsumptionSummary(issued) }}
    counts={counts}
    sync={{ latest: latest ? `${dateTime(latest)} (${elapsed(latest, now)})` : null, action: canWrite ? <RefreshNow /> : null }}
    list={list}
  />;
}
