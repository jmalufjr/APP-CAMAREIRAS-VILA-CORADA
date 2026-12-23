import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { BackLink } from "@/components/shared/back-link";
import { Button } from "@/components/ui/button";
import { getMonthlyResult } from "@/lib/actions/monthly-result";
import { getCurrentProfile } from "@/lib/actions/session";
import { todayKey } from "@/lib/date";
import { CENTER_LABELS } from "@/lib/expense-model-types";
import { PendingRevenuePanel } from "./pending-revenue-panel";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dmy = (d: string) => d.split("-").reverse().join("/");

function Row({ label, value, bold, indent }: { label: string; value: number; bold?: boolean; indent?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-0.5 text-sm ${bold ? "font-semibold" : ""} ${indent ? "pl-4 text-muted-foreground" : ""}`}>
      <span>{label}</span>
      <span className={value < 0 ? "text-red-600 dark:text-red-400" : ""}>{brl(value)}</span>
    </div>
  );
}

// Cabeçalho de bloco (mesmo formato e tamanho das linhas, como "Receita"), sem valor.
function Head({ label }: { label: string }) {
  return (
    <div className="flex justify-between gap-3 py-0.5 text-sm">
      <span>{label}</span>
    </div>
  );
}

function RowOrDash({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex justify-between gap-3 py-0.5 text-sm">
      <span>{label}</span>
      <span>{value === null ? "—" : brl(value)}</span>
    </div>
  );
}

export default async function ResultadoMensalPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await searchParams;
  const month = sp.mes && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : todayKey().slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);

  const r = await getMonthlyResult(month);
  const canDecide = (await getCurrentProfile()).role === "admin";

  return (
    <div className="space-y-6 max-w-3xl">
      <BackLink href="/contabil" />
      <PageHeader
        title="Resultado mensal"
        subtitle="Receitas e despesas do mês por centro de custo, pelo regime de competência: cada despesa entra no mês a que pertence (o salário de dezembro pago em janeiro é despesa de dezembro). Receita de bar e frigobar vale no mês em que o pedido foi lançado (só de contas já fechadas); hospedagem vem da Stays."
      />
      <div className="flex items-center gap-2">
        <Link href={`/contabil/resultado-mensal?mes=${prev}`}>
          <Button variant="outline" size="sm">← {prev.split("-").reverse().join("/")}</Button>
        </Link>
        <span className="text-sm font-medium px-2">{month.split("-").reverse().join("/")}</span>
        <Link href={`/contabil/resultado-mensal?mes=${next}`}>
          <Button variant="outline" size="sm">{next.split("-").reverse().join("/")} →</Button>
        </Link>
      </div>

      {"error" in r ? (
        <p className="text-sm text-red-600">{r.error}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {r.windowClosed
              ? `Mês consolidado (a janela de lançamentos tardios terminou em ${dmy(r.windowEnd)}).`
              : r.monthClosed
                ? `Mês fechado. Lançamentos tardios entram automaticamente até ${dmy(r.windowEnd)}.`
                : "Mês em andamento — resultado parcial."}
            {r.lateExpensesCount > 0 && ` · ${r.lateExpensesCount} despesa(s) lançada(s) após o fechamento.`}
          </p>

          {(r.forecast.total > 0 || !r.monthClosed) && (
            <section className="rounded-lg border border-amber-400/60 bg-amber-50 p-4 space-y-1 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
              <h3 className="font-heading text-lg mb-1">Resultado provisório</h3>
              <ul className="list-disc pl-5 text-sm space-y-0.5">
                {!r.monthClosed && <li>Ainda podem entrar compras até o último dia do mês.</li>}
                {r.forecast.total > 0 && (
                  <li>
                    {r.forecast.items.length} conta(s) recorrente(s) deste mês ainda não foram pagas: o resultado usa o valor previsto
                    ({brl(r.forecast.total)}). Quando o pagamento for registrado em &quot;Contas recorrentes a pagar&quot;, o valor real substitui a previsão.
                  </li>
                )}
              </ul>
              {r.forecast.items.length > 0 && (
                <div className="pt-1">
                  {r.forecast.items.map((i) => (
                    <div key={i.name} className="flex justify-between gap-3 py-0.5 text-sm pl-4">
                      <span>
                        {i.name}
                        {i.kind === "distribuicao" ? " (distribuição de lucros)" : ""}
                      </span>
                      <span>{brl(i.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {(r.pendingRevenue.length > 0 || r.lodging.pendingDiff) && <PendingRevenuePanel result={r} canDecide={canDecide} />}

          <section className="rounded-lg border border-border bg-card p-4 space-y-1">
            <h3 className="font-heading text-lg mb-1">Receitas</h3>
            <Row label="Hospedagem bruta" value={r.lodging.gross} />
            <Row label="(−) Comissão dos canais de venda" value={-r.lodging.commission} indent />
            <Row label="Hospedagem líquida" value={r.lodging.net} bold />
            <Row label="Bar — consumo" value={r.bar.items} />
            <Row label="Bar — taxa de serviço" value={r.bar.service} indent />
            <Row label="Frigobar" value={r.frigobar.total} />
            <Row label="Total das receitas" value={r.totalRevenue} bold />
            {(r.bar.toClose > 0 || r.frigobar.toClose > 0) && (
              <p className="text-xs text-muted-foreground pt-1">
                Contas ainda abertas, a fechar (não contam enquanto não fecharem): bar {brl(r.bar.toClose)} · frigobar {brl(r.frigobar.toClose)}.
              </p>
            )}
          </section>

          {r.byCenter
            .filter((c) => c.center !== "cafe")
            .map((c) => {
              // O café da manhã vem dentro da diária: é despesa do centro Hospedagem, não um centro à parte.
              const cafe = r.byCenter.find((x) => x.center === "cafe");
              const isLodging = c.center === "hospedagem" && cafe;
              const totalExp = isLodging ? c.expenses + cafe.expenses : c.expenses;
              const totalRes = isLodging ? c.revenue + cafe.revenue - totalExp : c.result;
              const perNight = isLodging && r.breakfast.paidNights > 0 ? Math.round((cafe.expenses / r.breakfast.paidNights) * 100) / 100 : null;
              const perGuest = isLodging && r.breakfast.guestNights > 0 ? Math.round((cafe.expenses / r.breakfast.guestNights) * 100) / 100 : null;
              return (
                <section key={c.center} className="rounded-lg border border-border bg-card p-4 space-y-1">
                  <h3 className="font-heading text-lg mb-1">{isLodging ? "Hospedagem com café da manhã" : CENTER_LABELS[c.center]}</h3>
                  <Row label="Receita" value={c.revenue} />
                  <Head label="Despesas" />
                  {c.categories.map((cat) => (
                    <Row key={cat.name} label={`(−) ${cat.name}`} value={-cat.amount} indent />
                  ))}
                  <Row label="Total das despesas" value={-c.expenses} />
                  {isLodging && (
                    <>
                      <div className="pt-2">
                        <Head label="Despesas de café da manhã" />
                      </div>
                      {cafe.categories.map((cat) => (
                        <Row key={cat.name} label={`(−) ${cat.name}`} value={-cat.amount} indent />
                      ))}
                      <Row label="Total das despesas de café da manhã" value={-cafe.expenses} />
                      <RowOrDash label="Custo de café da manhã por diária" value={perNight} />
                      <RowOrDash label="Custo de café da manhã por hóspede" value={perGuest} />
                      <p className="text-xs text-muted-foreground">
                        Por diária: despesas de café ÷ {r.breakfast.paidNights} diárias vendidas no mês. Por hóspede: ÷ {r.breakfast.guestNights} hóspedes-diária (soma, em cada diária vendida, do número de hóspedes da reserva).
                        {r.breakfast.paidNights > 0 && r.breakfast.guestNights === 0 && " Os hóspedes ainda não foram trazidos da Stays: rode a sincronização (Parcial) e abra a tela de novo."}
                      </p>
                      <div className="pt-2">
                        <Row label="Total das despesas (hospedagem + café da manhã)" value={-totalExp} bold />
                      </div>
                    </>
                  )}
                  <Row label={isLodging ? "Resultado do centro de Hospedagem com café da manhã" : "Resultado do centro"} value={totalRes} bold />
                </section>
              );
            })}

          <section className="rounded-lg border border-border bg-card p-4 space-y-1">
            <h3 className="font-heading text-lg mb-1">Resultado total</h3>
            <Row label="Receitas" value={r.totalRevenue} />
            <Row label="(−) Despesas dos centros" value={-r.totalExpenses} />
            <Row label="Resultado antes dos impostos" value={r.totalBeforeTaxes} bold />
            <Row label="(−) Impostos" value={-r.taxes} indent />
            {r.taxLines.map((t) => (
              <Row key={t.name} label={`   dos quais ${t.name}`} value={-t.amount} indent />
            ))}
            <Row label="Lucro operacional gerencial do mês" value={r.operatingResult} bold />
            <Row label={`(−) Distribuição de lucros${r.distributions.forecast > 0 ? " (inclui previsto)" : ""}`} value={-r.distributions.total} indent />
            <Row label="Lucro depois da distribuição" value={r.resultAfterDistributions} bold />
            <p className="text-xs text-muted-foreground pt-2">
              Demais bebidas foram divididas entre Bar e Frigobar na proporção das quantidades do mês (Bar {Math.round(r.barShare * 100)}%). Despesas de consumo mensal e as demais seguem o rateio cadastrado nas categorias. Sem depreciação.
              {(r.provisions.thirteenth > 0 || r.provisions.vacation > 0) &&
                ` As despesas de pessoal incluem a provisão mensal${r.provisions.thirteenth > 0 ? ` de 13º salário (${brl(r.provisions.thirteenth)})` : ""}${r.provisions.vacation > 0 ? ` e de férias (${brl(r.provisions.vacation)})` : ""}, com FGTS, calculada pelos salários cadastrados em "Contas recorrentes a pagar"; o pagamento do 13º e das férias não entra de novo.`}
              {" "}Distribuição de lucros não é despesa: aparece depois do lucro.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
