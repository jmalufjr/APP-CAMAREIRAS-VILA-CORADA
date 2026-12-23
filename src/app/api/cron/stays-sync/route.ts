import { NextRequest, NextResponse } from "next/server";
import {
  syncStaysPlanning,
  syncStaysArrivalsDepartures,
  syncStaysBreakfastTables,
  syncStaysChannelStats,
  syncStaysGuestReviews,
  syncStaysIndicators,
} from "@/lib/actions/stays-sync";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensurePayableBills } from "@/lib/payables-generate";
import { regenerateWorkSchedule } from "@/lib/work-schedule/generate";
import { regenerateMaintSchedule } from "@/lib/maint-schedule/generate";
import { syncWorkloadIndex } from "@/lib/workload-sync";

// Sincronização automática (Vercel Cron, ver vercel.json) do Planejamento
// Diário, Chegadas & Saídas e Mesas do Café — as três, hoje+amanhã, na
// mesma execução. Roda sem `force`: respeita a regra de preferência do
// admin (`stays_locked`) como qualquer sincronização normal — só o botão
// manual de cada tela força a sobrescrita (ver CLAUDE.md Parte 14).
// Protegido por CRON_SECRET (padrão recomendado pela própria Vercel:
// https://vercel.com/docs/cron-jobs/manage-cron-jobs) — sem essa variável
// configurada, o endpoint sempre responde 401, nunca roda "aberto".
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const planning = await syncStaysPlanning();
  const arrivalsDepartures = await syncStaysArrivalsDepartures();
  const breakfastTables = await syncStaysBreakfastTables();
  const channelStats = await syncStaysChannelStats();
  const guestReviews = await syncStaysGuestReviews();
  const indicators = await syncStaysIndicators();

  // Retenção de 90 dias do histórico de mudanças da API de consumos
  // (PRD_consumos-api-joao-v1.md item 4) — soma de graça na mesma execução
  // diária que já existia, sem precisar de um cron próprio só pra isso.
  const supabase = createAdminClient();
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  await supabase.from("room_bill_change_events").delete().lt("occurred_at", cutoff);

  // Contas recorrentes a pagar: gera as contas do mês corrente e do seguinte (a partir de jan/2027).
  const payables = await ensurePayableBills(supabase).catch((e: Error) => ({ error: e.message }));

  // Escala de Trabalho: mantém sempre as próximas 4 semanas (sem mexer nas edições do admin/gerente).
  const workSchedule = await regenerateWorkSchedule();
  // Escala dos funcionários de manutenção: idem.
  const maintSchedule = await regenerateMaintSchedule();

  // Índice de carga de trabalho das camareiras (Resumo executivo).
  const workload = await syncWorkloadIndex();

  return NextResponse.json({ planning, arrivalsDepartures, breakfastTables, channelStats, guestReviews, indicators, payables, workSchedule, maintSchedule, workload });
}
