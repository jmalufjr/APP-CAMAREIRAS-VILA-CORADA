import type { Metadata } from "next";
import { OtaBatchesManager } from "@/gestao/components/finance/ota-batches-manager";
import { otaChannels } from "@/gestao/lib/finance/ota-batches";
import { getOtaBatch } from "@/gestao/lib/finance/ota-batches.server";
import { isUuid } from "@/gestao/lib/finance/receipt-distributions";
import { listFinancialAccountChoices } from "@/gestao/lib/finance/financial-accounts.server";

export const metadata: Metadata = { title: "Lotes · Vila Corada" };

export default async function BatchesPage({ searchParams }: { searchParams?: Promise<{ status?: string; reservation?: string; ota?: string; lote?: string }> }) {
  const search = await searchParams ?? {};
  const reference = typeof search.reservation === "string" && /^[\w-]{1,120}$/.test(search.reservation) ? search.reservation : "";
  const tab = typeof search.ota === "string" && Object.hasOwn(otaChannels, search.ota) ? search.ota as keyof typeof otaChannels : "all";
  // Vindo de um repasse ou de uma reserva: abre direto o lote. undefined = a leitura falhou; null = não existe.
  const wanted = search.lote === undefined ? "" : String(search.lote);
  const [accountStore, batch] = await Promise.all([listFinancialAccountChoices(),
    isUuid(wanted) ? getOtaBatch(wanted).catch(() => undefined) : null]);
  const batchNotice = !wanted || batch ? "" : batch === null ? "Este lote não foi encontrado. Procure na lista abaixo."
    : "Não foi possível abrir este lote agora. Atualize a página ou procure na lista abaixo.";
  return <OtaBatchesManager key={wanted} initialBatch={batch ?? null} initialNotice={batchNotice} initialStatus={batch ? batch.status : ["open", "received", "cancelled"].includes(search.status ?? "") ? search.status : "open"} initialReference={reference} initialTab={tab} accounts={accountStore.accounts}/>;
}
