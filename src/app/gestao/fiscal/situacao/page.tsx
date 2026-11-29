import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getNfceNumberReview } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { storedDocumentCounts } from "../fiscal-data.server";
import { getFiscalHealth } from "./fiscal-health.server";
import { getNfceNumbering } from "./numbering.server";
import { SituacaoView } from "./situacao-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Situação fiscal · Vila Corada" };

/** Busca a saúde da área fiscal e entrega para o desenho (situacao-view.tsx). */
export default async function FiscalHealthPage({ searchParams }: { searchParams: Promise<{ resultado?: string }> }) {
  const search = await searchParams;
  triggerFiscalCollection();
  const [health, stored, canWrite, review, numbering] = await Promise.all([
    getFiscalHealth(), storedDocumentCounts(),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))),
    // Número de nota de consumo recusado 3 vezes: a série fica parada até uma pessoa decidir aqui.
    getNfceNumberReview().catch(() => ({ available: false, review: null })),
    getNfceNumbering(),
  ]);
  return <SituacaoView canWrite={canWrite} health={health} stored={stored} numbering={numbering} legacyResult={search.resultado}
    review={{ available: review.available, review: review.review ? { number: review.review.number, series: review.review.series,
      test: review.review.environment === "homologation", attempts: review.review.attempts, rejections: review.review.rejections } : null }} />;
}
