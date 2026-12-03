// Sincronização do índice de carga de trabalho das camareiras. Fica FORA de um arquivo "use server" de propósito: assim
// não vira uma ação que qualquer usuário logado possa chamar; só é chamada por syncStaysAll (que confere o papel) e pelo
// cron diário (protegido pelo segredo).
import { createAdminClient } from "@/lib/supabase/admin";
import { todayKey, addDaysKey } from "@/lib/date";
import { getStaysReservationsForStats, type StaysStatsReservationRaw } from "@/lib/stays/client";
import { countWorkload, shiftMonthKey } from "@/lib/workload-index";
// Índice de carga de trabalho das camareiras (Resumo executivo): grava, para cada dia, quantos serviços de cada tipo
// as suítes tiveram (mesma regra do Planejamento Diário) e quantos hóspedes tomaram café, de 12 meses antes do início
// do mês corrente até o fim do mês corrente (os dias à frente usam as reservas já feitas). Na primeira vez refaz o
// período inteiro; nas seguintes, só do começo do mês anterior em diante (os dias mais antigos não mudam). Roda no cron
// diário e nas duas sincronizações.
export async function syncWorkloadIndex(): Promise<{ success: true; days: number } | { error: string }> {
  try {
    const supabase = createAdminClient();
    const month = todayKey().slice(0, 7);
    const start = `${shiftMonthKey(month, -12)}-01`;
    const [y, m] = month.split("-").map(Number);
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const { data: first } = await supabase.from("workload_index_daily").select("date").gte("date", start).order("date").limit(1);
    const from = first?.[0]?.date === start ? `${shiftMonthKey(month, -1)}-01` : start;

    const reservations = new Map<string, StaysStatsReservationRaw>();
    for (let w = addDaysKey(from, -1); w <= end; ) {
      const wEnd = addDaysKey(w, 180) < end ? addDaysKey(w, 180) : end;
      (await getStaysReservationsForStats(w, wEnd)).forEach((r) => {
        if (r.type === "booked" || r.type === "contract") reservations.set(r._id, r);
      });
      w = addDaysKey(wEnd, 1);
      await new Promise((r) => setTimeout(r, 300)); // a Stays limita chamadas seguidas
    }

    const dates: string[] = [];
    for (let d = from; d <= end; d = addDaysKey(d, 1)) dates.push(d);
    const counts = countWorkload([...reservations.values()], dates);
    const rows = dates.map((date) => ({ date, ...counts.get(date)!, updated_at: new Date().toISOString() }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase.from("workload_index_daily").upsert(rows.slice(i, i + 200), { onConflict: "date" });
      if (error) return { error: error.message };
    }
    return { success: true, days: rows.length };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Erro ao calcular o índice de carga de trabalho." };
  }
}
