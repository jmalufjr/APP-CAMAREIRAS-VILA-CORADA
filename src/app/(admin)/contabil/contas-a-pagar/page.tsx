import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { BackLink } from "@/components/shared/back-link";
import { Button } from "@/components/ui/button";
import { getPayablesScreen } from "@/lib/actions/payables";
import { getCurrentProfile } from "@/lib/actions/session";
import { todayKey } from "@/lib/date";
import { PAYABLES_START_MONTH, shiftMonth } from "@/lib/payables";
import { PayablesPanel } from "./payables-panel";

export default async function ContasAPagarPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await searchParams;
  const today = todayKey();
  const current = today.slice(0, 7);
  const fallback = current < PAYABLES_START_MONTH ? PAYABLES_START_MONTH : current;
  const month = sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : fallback;
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const [screen, profile] = await Promise.all([getPayablesScreen(month), getCurrentProfile()]);
  const canEdit = profile.role === "admin";

  return (
    <div className="space-y-6">
      <BackLink href="/contabil" />
      <PageHeader
        title="Contas recorrentes a pagar"
        subtitle="Agenda das contas que se repetem todo mês (consumo, pessoal, administrativas, impostos e distribuição de lucros), em ordem de vencimento. Aqui o controle é do pagamento em dia (regime de caixa); ao registrar o pagamento, a despesa entra sozinha no Resultado mensal, no mês de competência."
      />
      <div className="flex items-center gap-2">
        <Link href={`/contabil/contas-a-pagar?mes=${prev}`}>
          <Button variant="outline" size="sm">← {prev.split("-").reverse().join("/")}</Button>
        </Link>
        <span className="text-sm font-medium px-2">Vencimentos de {month.split("-").reverse().join("/")}</span>
        <Link href={`/contabil/contas-a-pagar?mes=${next}`}>
          <Button variant="outline" size="sm">{next.split("-").reverse().join("/")} →</Button>
        </Link>
      </div>
      {month < PAYABLES_START_MONTH && (
        <p className="text-sm text-muted-foreground">
          O controle de contas recorrentes a pagar começa com os vencimentos de janeiro/2027. Antes disso aparecem só as contas que já estavam previstas no resultado (por exemplo, o Simples Nacional de novembro/2026, que vence em dezembro); as demais contas pagas antes de janeiro já estão no Relatório de despesas.
        </p>
      )}
      {"error" in screen ? (
        <p className="text-sm text-red-600">{screen.error}</p>
      ) : (
        <PayablesPanel screen={screen} today={today} canEdit={canEdit} />
      )}
    </div>
  );
}
