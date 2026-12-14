import type { Metadata } from "next";
import { accountingPreview } from "@/gestao/lib/integrations/fiscal/accounting/accounting-export.server";
import { isAccountingMonth, previousAccountingMonth } from "@/gestao/lib/integrations/fiscal/accounting/accounting-report";
import { readConsumptionConference } from "@/gestao/lib/integrations/fiscal/consumption-conference.server";
import { AccountingView } from "./accounting-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Contabilidade · Vila Corada" };

type Params = Promise<Record<string, string | string[] | undefined>>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function FiscalAccountingPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const requested = first(params.mes);
  const month = isAccountingMonth(requested) ? requested : previousAccountingMonth();
  const basis = first(params.base) === "competencia" ? "competencia" : "emissao";
  // A conferência do consumo é do dia (não do mês escolhido) e só lê: falha dela não derruba a página.
  const [preview, conference] = await Promise.all([accountingPreview(month), readConsumptionConference()]);
  return <AccountingView month={month} basis={basis} preview={preview} conference={conference} />;
}
