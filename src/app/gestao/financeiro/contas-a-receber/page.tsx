import { permanentRedirect } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";

type Search = Record<string, string | string[] | undefined>;
const allowed = ["dateFrom", "dateTo", "method", "status", "receiptId", "page"] as const;

export default async function LegacyFinancialReceiptsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const params = new URLSearchParams();
  for (const key of allowed) {
    const value = search[key];
    if (typeof value === "string" && value) params.set(key, value);
  }
  permanentRedirect(gestaoPath(`/financeiro/transacoes${params.size ? `?${params}` : ""}`));
}
