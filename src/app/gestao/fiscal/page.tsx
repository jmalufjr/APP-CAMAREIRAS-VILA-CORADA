import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getInvoiceArchive } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { listNfceDocuments } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { EMISSION_PERIODS, DEFAULT_EMISSION_PERIOD, summarizeEmission } from "./emissao/emission-board";
import { consumptionRows, filterIssuedNotes, issuedPeriod, issuedTotals, lodgingRows, parseIssuedFilters } from "./emitidas/issued-notes";
import { triggerFiscalCollection } from "./fiscal-collection-trigger.server";
import { loadEmissionBoard, receivedMonthCounts } from "./fiscal-data.server";
import { dateTime, daysAgoKey, elapsed, monthKey } from "./fiscal-format";
import { FiscalOverview } from "./overview-view";
import { getFiscalHealth } from "./situacao/fiscal-health.server";
import { CollectNow } from "./situacao/health-actions";
import { describeSource, latestCollection } from "./situacao/health-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Fiscal · Vila Corada" };

/**
 * Notas emitidas no mês corrente, pelos mesmos critérios da seção "Notas emitidas": só conta nota de consumo
 * gravada como produção. As de teste são contadas à parte e nunca entram no total.
 */
async function issuedThisMonth(month: string) {
  const period = issuedPeriod(month);
  const range = { from: period.from ?? undefined, to: period.to ?? undefined };
  const [archive, consumption, tests] = await Promise.all([
    getInvoiceArchive(),
    listNfceDocuments({ environment: "production", ...range, pageSize: 200 }),
    listNfceDocuments({ environment: "homologation", statuses: ["issued"], ...range, pageSize: 1 }),
  ]);
  const rows = [
    ...(archive.state === "ready" ? lodgingRows(archive.entries, [], new Map()) : []),
    ...consumptionRows(consumption.documents),
  ];
  return {
    totals: issuedTotals(filterIssuedNotes(rows, parseIssuedFilters({}, period))),
    lodgingAvailable: archive.state === "ready",
    consumptionAvailable: consumption.available,
    consumptionComplete: consumption.total <= consumption.documents.length,
    testNotes: tests.available ? tests.total : 0,
  };
}

/** Visão geral: busca os números e entrega para o desenho (overview-view.tsx), que é montado com o kit visual. */
export default async function FiscalOverviewPage() {
  triggerFiscalCollection();
  const month = monthKey();
  const emissionWindow = EMISSION_PERIODS.find(item => item.key === DEFAULT_EMISSION_PERIOD)!;
  const [board, health, received, issued, canWrite] = await Promise.all([
    loadEmissionBoard(daysAgoKey(emissionWindow.days ?? 60)), getFiscalHealth(), receivedMonthCounts(month), issuedThisMonth(month),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))),
  ]);
  const enabled = { nfse: health.switches.nfseCollection, nfe: health.switches.dfeCollection, cte: health.switches.dfeCollection };
  const latest = latestCollection(health.sources);
  const certificateAlert = health.certificate.state !== "ok";

  return <FiscalOverview
    month={month}
    summary={board.state === "ready" ? summarizeEmission(board.rows.map(row => row.need)) : null}
    windowLabel={emissionWindow.label.toLowerCase()}
    testEnvironment={board.state === "ready" && board.environment === "homologation"}
    certificate={certificateAlert ? { tone: health.certificate.state === "expiring" ? "warn" : "bad", message: health.problems[0] ?? "Confira o certificado digital." } : null}
    otherProblems={health.problems.length - (certificateAlert ? 1 : 0)}
    issued={issued}
    received={received}
    sefaz={{
      latest: latest ? `${dateTime(latest)} (${elapsed(latest)})` : null,
      sources: health.sources.map(status => {
        const view = describeSource(status, enabled[status.source]);
        return { key: status.source, label: view.label, status: view.status, when: status.lastCheckedAt ? elapsed(status.lastCheckedAt) : null };
      }),
      // O botão busca de verdade, aqui mesmo; quem só consulta vê o caminho para a Situação, no título do bloco.
      action: canWrite ? <CollectNow /> : null,
    }}
  />;
}
