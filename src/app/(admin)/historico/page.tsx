import { BackLink } from "@/components/shared/back-link";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/page-header";
import { HistoryFilters } from "./history-filters";
import { HistoryTables } from "./history-tables";
import { TopCategoriesTable, type CategoryCount } from "@/components/shared/top-categories-table";
import { MinibarSummaryTable } from "@/components/shared/minibar-summary-table";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { getMinibarConsumptionForPeriod } from "@/lib/actions/minibar";
import { getPoolbarConsumptionForPeriod } from "@/lib/actions/poolbar";
import { getBarCommissionByCamareiraForPeriod, getInactiveComandasForPeriod } from "@/lib/actions/comandas";
import { getPaidRoomBillsForPeriod, getCancelledRoomBillsForPeriod } from "@/lib/actions/room-bills";
import { PaidBillsCard, CancelledBillsCard } from "@/app/(admin)/frigobar/frigobar-rooms-panel";
import { InactiveComandasList } from "@/app/(admin)/frigobar/comandas-list-panel";
import { getSuitesCafeCommissionForPeriod } from "@/lib/actions/commission";
import { getExpenses, getExpenseSummaryBySupplier } from "@/lib/actions/expenses";
import { getExpenseDemonstrativoForPeriod } from "@/lib/actions/cost-accounting";
import { ComprasHistoryTable } from "@/components/shared/compras-history-table";
import { ExpenseSummaryCards } from "@/components/shared/expense-summary-cards";
import { InventoryShrinkageTable } from "@/components/shared/inventory-shrinkage-table";
import { getInventoryCountHistoryForPeriod } from "@/lib/actions/inventory-counts";
import { getServiceLogRows } from "@/lib/service-log";
import { ServiceLogTable } from "@/app/(admin)/dashboard/service-log-table";
import { ServiceLogExportButton } from "./service-log-export-button";
import { WorkScheduleHistoryCard } from "./work-schedule-history";
import { toDateKey, nowInBrazil } from "@/lib/date";
import type { ChecklistType } from "@/lib/types";

function defaultRange() {
  const now = nowInBrazil();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { from: toDateKey(start), to: toDateKey(now) };
}

interface TaskWithOccurrences {
  date: string;
  task_type: ChecklistType;
  status: string;
  claimed_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  profiles: { name: string } | null;
  second: { name: string } | null;
  daily_room_task_occurrences: {
    id: string;
    status: string;
    occurrence_categories: { name: string } | null;
  }[];
}

export default async function HistoricoPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const range = defaultRange();
  const from = sp.from || range.from;
  const to = sp.to || range.to;

  const supabase = await createClient();

  const [
    { data: eligibility },
    { data: roomAssignments },
    { data: commissionSettings },
    { data: tasks },
    minibarSummary,
    poolbarSummary,
    barCommission,
    suitesCafeCommission,
    expenseRows,
    demonstrativoRows,
    expenseBySupplier,
    inventoryShrinkageHistory,
    serviceLogRows,
    paidBills,
    inactiveComandas,
    cancelledBills,
  ] = await Promise.all([
    // Comissão = quantidade de suítes elegíveis pro café da manhã por dia
    // (independente de terem sido de fato alocadas a uma mesa) × valor por
    // café servido, gravada a cada sincronização com a Stays.
    supabase
      .from("daily_breakfast_settings")
      .select("date, eligible_suites_count, commission_value_snapshot")
      .gte("date", from)
      .lte("date", to),
    // "Hóspedes café": soma dos hóspedes reais por suíte alocada (estatística
    // separada da comissão, não usada pra calculá-la).
    supabase.from("daily_breakfast_room_assignments").select("date, guest_count").gte("date", from).lte("date", to),
    supabase.from("commission_settings").select("value_per_table").single(),
    supabase
      .from("daily_room_tasks")
      .select(
        "date, task_type, status, assigned_to, claimed_at, started_at, finished_at, profiles!daily_room_tasks_assigned_to_fkey(name), second:profiles!daily_room_tasks_second_assigned_to_fkey(name), daily_room_task_occurrences(id, status, occurrence_categories(name))"
      )
      .gte("date", from)
      .lte("date", to)
      .eq("status", "concluido"),
    getMinibarConsumptionForPeriod(from, to),
    getPoolbarConsumptionForPeriod(from, to),
    getBarCommissionByCamareiraForPeriod(from, to),
    getSuitesCafeCommissionForPeriod(from, to),
    getExpenses(from, to),
    getExpenseDemonstrativoForPeriod(from, to),
    getExpenseSummaryBySupplier(from, to),
    getInventoryCountHistoryForPeriod(from, to),
    getServiceLogRows(supabase, from, to),
    getPaidRoomBillsForPeriod(from, to),
    getInactiveComandasForPeriod(from, to),
    getCancelledRoomBillsForPeriod(from, to),
  ]);

  const commissionRate = Number(commissionSettings?.value_per_table ?? 0);

  const taskRows = (tasks ?? []) as unknown as TaskWithOccurrences[];

  const expenseByCenterMap = new Map<string, number>();
  demonstrativoRows.forEach((r) => expenseByCenterMap.set(r.center_name, (expenseByCenterMap.get(r.center_name) ?? 0) + r.total));
  const expenseByCenter = Array.from(expenseByCenterMap.entries())
    .map(([center_name, total]) => ({ center_name, total }))
    .sort((a, b) => b.total - a.total);

  const categoryTally = new Map<string, number>();
  taskRows.forEach((t) => {
    t.daily_room_task_occurrences.forEach((o) => {
      const name = o.occurrence_categories?.name;
      if (!name) return;
      categoryTally.set(name, (categoryTally.get(name) ?? 0) + 1);
    });
  });
  const topCategories: CategoryCount[] = Array.from(categoryTally.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  return (
    <div className="space-y-6">
      <BackLink href="/operacional" />
      <PageHeader title="Histórico" subtitle="Dados diários, mensais e anuais consolidados." />
      <HistoryFilters from={from} to={to} />
      <HistoryTables
        eligibility={eligibility ?? []}
        roomAssignments={roomAssignments ?? []}
        commissionRate={commissionRate}
        barCommission={barCommission}
        suitesCafeCommission={suitesCafeCommission}
        tasks={taskRows.flatMap((t) => [t.profiles?.name ?? "—", ...(t.second?.name ? [t.second.name] : [])].map((camareira) => ({
          date: t.date,
          task_type: t.task_type,
          camareira,
          claimed_at: t.claimed_at,
          started_at: t.started_at,
          finished_at: t.finished_at,
          occurrences: t.daily_room_task_occurrences.length,
          occurrencesResolved: t.daily_room_task_occurrences.filter((o) => o.status === "resolvida").length,
        })))}
      />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="font-heading text-lg">Serviços no período (execução, revisão e correção)</CardTitle>
          <ServiceLogExportButton rows={serviceLogRows} />
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <ServiceLogTable rows={serviceLogRows} emptyText="Nenhum serviço concluído no período." />
        </CardContent>
      </Card>
      <WorkScheduleHistoryCard from={from} to={to} />
      <TopCategoriesTable
        title="10 categorias de ocorrências manutenção mais frequentes no período"
        categories={topCategories}
        csvFilename="historico-categorias-ocorrencias.csv"
      />
      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-lg">
            Consumo de frigobar no período · R$ {minibarSummary.total.toFixed(2)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <MinibarSummaryTable items={minibarSummary.items} total={minibarSummary.total} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-lg">
            Consumo de bar da piscina no período · R$ {poolbarSummary.total.toFixed(2)}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <MinibarSummaryTable items={poolbarSummary.items} total={poolbarSummary.total} />
        </CardContent>
      </Card>

      <PaidBillsCard
        bills={paidBills}
        title={`Contas pagas no período · ${paidBills.length}`}
        emptyText="Nenhuma conta paga no período."
      />

      <CancelledBillsCard
        bills={cancelledBills}
        title={`Contas canceladas no período · ${cancelledBills.length}`}
        emptyText="Nenhuma conta cancelada no período."
      />

      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-lg">Comandas inativas de bar no período · {inactiveComandas.length}</CardTitle>
          <p className="text-xs text-muted-foreground">Canceladas ou de contas pagas dentro do período consultado.</p>
        </CardHeader>
        <CardContent>
          <InactiveComandasList comandas={inactiveComandas} emptyText="Nenhuma comanda inativa no período." />
        </CardContent>
      </Card>

      <div className="space-y-3 pt-2">
        <p className="font-heading text-xl text-primary">Compras e despesas no período</p>
        <ExpenseSummaryCards byCenter={expenseByCenter} bySupplier={expenseBySupplier} />
        <ComprasHistoryTable rows={expenseRows} canManage editBasePath="/historico/compras" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-lg">Histórico de inventário</CardTitle>
        </CardHeader>
        <CardContent>
          <InventoryShrinkageTable rows={inventoryShrinkageHistory} />
        </CardContent>
      </Card>
    </div>
  );
}
