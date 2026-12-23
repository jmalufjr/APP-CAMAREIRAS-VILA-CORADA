// Gera as "contas do mês" a partir dos moldes de Contas recorrentes a pagar (mês corrente e o seguinte).
// Só cria a conta cuja competência já está dentro da previsão do molde (forecast_from): assim, antes de
// janeiro/2027, aparecem apenas as contas que já entram previstas no resultado (ex.: Simples de novembro/2026,
// que vence em dezembro). Não é Server Action: recebe o cliente do banco (chamada pela tela,
// pelas ações do admin e pela rotina diária).

import type { SupabaseClient } from "@supabase/supabase-js";
import { todayKey } from "@/lib/date";
import { PAYABLES_START_MONTH, competenceFor, dueDateFor, shiftMonth, type CompetenceRule } from "@/lib/payables";

export function billCompetenceMonth(dueMonth: string, rule: CompetenceRule): string {
  // Conta rateada (IPTU): a conta do mês é guardada pelo mês do vencimento; o rateio é feito no pagamento.
  return `${rule === "rateio_12" ? dueMonth : competenceFor(dueMonth, rule).start}-01`;
}

export async function ensurePayableBills(db: SupabaseClient): Promise<{ created: number }> {
  const current = todayKey().slice(0, 7);
  const months = [current, shiftMonth(current, 1)];

  const { data: templates } = await db
    .from("payable_templates")
    .select("id, expected_amount, due_day, due_month, competence_rule, forecast_from")
    .eq("active", true);

  // Pagamento já lançado por outro caminho (ex.: nota do WhatsApp ligada ao molde): não cria a conta em aberto.
  const { data: linked } = await db
    .from("purchase_lines")
    .select("payable_template_id, competence_date, purchases!inner(status)")
    .not("payable_template_id", "is", null)
    .gte("competence_date", `${shiftMonth(current, -2)}-01`)
    .neq("purchases.status", "cancelada");
  const paid = new Set((linked ?? []).map((l) => `${l.payable_template_id}|${l.competence_date}`));

  const rows: Record<string, unknown>[] = [];
  for (const t of templates ?? []) {
    for (const m of months) {
      if (t.due_month && Number(m.slice(5, 7)) !== Number(t.due_month)) continue;
      const competence = billCompetenceMonth(m, t.competence_rule as CompetenceRule);
      if (m < PAYABLES_START_MONTH && competence < String(t.forecast_from ?? "9999")) continue;
      if (paid.has(`${t.id}|${competence}`)) continue;
      rows.push({
        template_id: t.id,
        competence_month: competence,
        due_date: dueDateFor(m, Number(t.due_day)),
        expected_amount: t.expected_amount,
      });
    }
  }
  if (rows.length === 0) return { created: 0 };
  const { data, error } = await db
    .from("payable_bills")
    .upsert(rows, { onConflict: "template_id,competence_month", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(error.message);
  return { created: data?.length ?? 0 };
}
