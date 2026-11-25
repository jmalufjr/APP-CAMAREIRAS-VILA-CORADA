import type { Metadata } from "next";
import { OtaBatchesManager } from "@/gestao/components/finance/ota-batches-manager";
import { listFinancialAccountChoices } from "@/gestao/lib/finance/financial-accounts.server";

export const metadata: Metadata = { title: "Lotes · Vila Corada" };

export default async function BatchesPage({ searchParams }: { searchParams?: Promise<{ status?: string; reservation?: string }> }) {
  const search = await searchParams ?? {};
  const reference = typeof search.reservation === "string" && /^[\w-]{1,120}$/.test(search.reservation) ? search.reservation : "";
  const accountStore = await listFinancialAccountChoices();
  return <OtaBatchesManager initialStatus={["open", "received", "cancelled"].includes(search.status ?? "") ? search.status : "open"} initialReference={reference} accounts={accountStore.accounts}/>;
}
